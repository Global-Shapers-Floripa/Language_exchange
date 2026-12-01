-- Migração: convites de call ("Primeira call", parte C)
--
-- Quem tem uma conexão aceita pode propor de 1 a 3 horários para uma call;
-- a outra pessoa escolhe um (confirma) ou recusa. Os e-mails de aviso saem
-- pela Edge Function notify-call-invite, que lê tudo desta tabela.
--
-- Resumo da segurança:
-- - SELECT: só as duas pessoas do convite.
-- - INSERT: só em nome próprio, com conexão aceita, os dois aprovados e
--   horários no futuro.
-- - UPDATE/DELETE: nenhuma policy — ninguém altera a linha direto. Toda
--   mudança de estado passa por respond_call_invite / cancel_call_invite
--   (SECURITY DEFINER, mesmo padrão de approve_public_session), que conferem
--   quem está chamando antes de mexer em qualquer coisa.
--
-- Peso no banco: cada linha é só texto/datas (~300-500 bytes). Mil convites
-- dão ~0,5 MB. Sem fotos, sem impacto relevante em egress.


-- =========================================================
-- PASSO 1: Tabela
-- =========================================================
CREATE TABLE IF NOT EXISTS public.call_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- ON DELETE CASCADE: admin-delete-user apaga o profile antes do
  -- auth.users — os convites da pessoa somem junto, sem travar a exclusão.
  sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  receiver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  proposed_times TIMESTAMPTZ[] NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 30,
  -- Códigos de idioma separados por vírgula ("en, pt"), mesmo formato de
  -- sessions.languages — a parte D usa isso pra pré-preencher a sessão.
  languages TEXT,
  meeting_link TEXT,
  chosen_time TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pendente',
  -- Quem cancelou (as duas pessoas podem cancelar uma call confirmada) —
  -- decide para quem vai o e-mail de cancelamento.
  cancelled_by UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- Fusos IANA (ex: 'America/Sao_Paulo') do navegador de cada pessoa, só
  -- para formatar as datas nos e-mails. O de quem recebe só é conhecido
  -- quando ela responde.
  sender_timezone TEXT,
  receiver_timezone TEXT,
  -- Último status já notificado por e-mail. Escrito só pela Edge Function
  -- (service role) — impede reenviar o mesmo aviso se alguém chamar a
  -- função várias vezes.
  notified_status TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT call_invites_status_check
    CHECK (status IN ('pendente', 'confirmado', 'recusado', 'cancelado')),
  CONSTRAINT call_invites_notified_status_check
    CHECK (notified_status IS NULL OR notified_status IN ('pendente', 'confirmado', 'recusado', 'cancelado')),
  CONSTRAINT call_invites_duration_check
    CHECK (duration_minutes IN (30, 45, 60)),
  -- cardinality (e não array_length): array_length de um array vazio é
  -- NULL, e CHECK com NULL passa — cardinality devolve 0.
  CONSTRAINT call_invites_proposed_times_count_check
    CHECK (cardinality(proposed_times) BETWEEN 1 AND 3
      AND array_position(proposed_times, NULL) IS NULL),
  CONSTRAINT call_invites_meeting_link_check
    CHECK (meeting_link IS NULL
      OR (meeting_link LIKE 'https://%' AND char_length(meeting_link) <= 500)),
  CONSTRAINT call_invites_languages_length_check
    CHECK (languages IS NULL OR char_length(languages) <= 200),
  CONSTRAINT call_invites_timezone_length_check
    CHECK (char_length(coalesce(sender_timezone, '')) <= 64
      AND char_length(coalesce(receiver_timezone, '')) <= 64),
  CONSTRAINT call_invites_not_self_check
    CHECK (sender_id <> receiver_id),
  CONSTRAINT call_invites_confirmed_has_time_check
    CHECK (status <> 'confirmado' OR chosen_time IS NOT NULL),
  CONSTRAINT call_invites_chosen_time_in_options_check
    CHECK (chosen_time IS NULL OR chosen_time = ANY (proposed_times)),
  CONSTRAINT call_invites_cancelled_by_check
    CHECK (cancelled_by IS NULL OR cancelled_by IN (sender_id, receiver_id))
);

-- "Horários no futuro" NÃO é CHECK de propósito: um CHECK com now() seria
-- reavaliado em todo UPDATE, e cancelar uma call antiga passaria a falhar.
-- A regra fica na policy de INSERT (Passo 3), que só vale na criação.

CREATE INDEX IF NOT EXISTS idx_call_invites_sender_id ON public.call_invites(sender_id);
CREATE INDEX IF NOT EXISTS idx_call_invites_receiver_id ON public.call_invites(receiver_id);

-- No máximo UM convite pendente por par de pessoas, valendo nas duas
-- direções (LEAST/GREATEST ordena o par). Evita spam de convites; o front
-- reconhece a violação (código 23505) e mostra "já existe um convite
-- pendente".
CREATE UNIQUE INDEX IF NOT EXISTS call_invites_one_pending_per_pair
  ON public.call_invites (LEAST(sender_id, receiver_id), GREATEST(sender_id, receiver_id))
  WHERE status = 'pendente';


-- =========================================================
-- PASSO 2: RLS + SELECT
-- =========================================================
ALTER TABLE public.call_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Participantes veem seus convites de call" ON public.call_invites;

CREATE POLICY "Participantes veem seus convites de call"
ON public.call_invites FOR SELECT
USING (auth.uid() = sender_id OR auth.uid() = receiver_id);


-- =========================================================
-- PASSO 3: INSERT — só em nome próprio, com conexão aceita
-- =========================================================
-- As subqueries rodam como o próprio usuário (não são SECURITY DEFINER),
-- mas as policies existentes já liberam o que elas precisam ler: perfis
-- aprovados (profiles) e as linhas de connection_requests em que ele é
-- sender ou receiver.
DROP POLICY IF EXISTS "Criar convite de call para conexao aceita" ON public.call_invites;

CREATE POLICY "Criar convite de call para conexao aceita"
ON public.call_invites FOR INSERT
WITH CHECK (
  auth.uid() = sender_id
  AND status = 'pendente'
  AND chosen_time IS NULL
  AND cancelled_by IS NULL
  AND receiver_timezone IS NULL
  AND notified_status IS NULL
  AND now() < ALL (proposed_times)
  AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = sender_id AND is_approved = true
  )
  AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = receiver_id AND is_approved = true
  )
  AND EXISTS (
    SELECT 1 FROM public.connection_requests cr
    WHERE cr.status = 'aceito'
      AND (
        (cr.sender_id = call_invites.sender_id AND cr.receiver_id = call_invites.receiver_id)
        OR (cr.sender_id = call_invites.receiver_id AND cr.receiver_id = call_invites.sender_id)
      )
  )
);


-- =========================================================
-- PASSO 4: respond_call_invite — quem recebeu escolhe ou recusa
-- =========================================================
-- p_chosen_time = um dos proposed_times → 'confirmado'
-- p_chosen_time = NULL                  → 'recusado' ("Nenhum horário serve")
-- Diferente de um .update() barrado pela RLS (que volta vazio, sem erro),
-- aqui qualquer recusa vira EXCEPTION explícita, e a linha atualizada é
-- devolvida para o front.
CREATE OR REPLACE FUNCTION public.respond_call_invite(
  p_invite_id UUID,
  p_chosen_time TIMESTAMPTZ,
  p_timezone TEXT DEFAULT NULL
)
RETURNS public.call_invites
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invite public.call_invites;
BEGIN
  SELECT * INTO v_invite
  FROM public.call_invites
  WHERE id = p_invite_id
  FOR UPDATE;

  IF NOT FOUND OR v_invite.receiver_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Convite não encontrado ou você não tem permissão para respondê-lo';
  END IF;

  IF v_invite.status <> 'pendente' THEN
    RAISE EXCEPTION 'Este convite não está mais pendente';
  END IF;

  IF p_chosen_time IS NOT NULL THEN
    IF NOT (p_chosen_time = ANY (v_invite.proposed_times)) THEN
      RAISE EXCEPTION 'O horário escolhido não está entre as opções do convite';
    END IF;

    IF p_chosen_time <= now() THEN
      RAISE EXCEPTION 'Esse horário já passou';
    END IF;

    -- A conexão pode ter sido desfeita depois que o convite foi enviado
    IF NOT EXISTS (
      SELECT 1 FROM public.connection_requests cr
      WHERE cr.status = 'aceito'
        AND (
          (cr.sender_id = v_invite.sender_id AND cr.receiver_id = v_invite.receiver_id)
          OR (cr.sender_id = v_invite.receiver_id AND cr.receiver_id = v_invite.sender_id)
        )
    ) THEN
      RAISE EXCEPTION 'Vocês não estão mais conectados';
    END IF;
  END IF;

  UPDATE public.call_invites
  SET status = CASE WHEN p_chosen_time IS NULL THEN 'recusado' ELSE 'confirmado' END,
      chosen_time = p_chosen_time,
      receiver_timezone = left(p_timezone, 64),
      updated_at = now()
  WHERE id = p_invite_id
  RETURNING * INTO v_invite;

  RETURN v_invite;
END;
$$;


-- =========================================================
-- PASSO 5: cancel_call_invite
-- =========================================================
-- - 'pendente': só quem propôs cancela (quem recebeu usa "Nenhum horário
--   serve", que é respond_call_invite com NULL).
-- - 'confirmado': qualquer uma das duas pessoas cancela, enquanto a call
--   ainda não terminou.
CREATE OR REPLACE FUNCTION public.cancel_call_invite(p_invite_id UUID)
RETURNS public.call_invites
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invite public.call_invites;
BEGIN
  SELECT * INTO v_invite
  FROM public.call_invites
  WHERE id = p_invite_id
  FOR UPDATE;

  IF NOT FOUND
     OR auth.uid() IS NULL
     OR auth.uid() NOT IN (v_invite.sender_id, v_invite.receiver_id) THEN
    RAISE EXCEPTION 'Convite não encontrado ou você não tem permissão para cancelá-lo';
  END IF;

  IF v_invite.status = 'pendente' THEN
    IF v_invite.sender_id <> auth.uid() THEN
      RAISE EXCEPTION 'Só quem propôs pode cancelar um convite pendente';
    END IF;
  ELSIF v_invite.status = 'confirmado' THEN
    IF v_invite.chosen_time + make_interval(mins => v_invite.duration_minutes) <= now() THEN
      RAISE EXCEPTION 'Esta call já aconteceu';
    END IF;
  ELSE
    RAISE EXCEPTION 'Este convite não pode mais ser cancelado';
  END IF;

  UPDATE public.call_invites
  SET status = 'cancelado',
      cancelled_by = auth.uid(),
      updated_at = now()
  WHERE id = p_invite_id
  RETURNING * INTO v_invite;

  RETURN v_invite;
END;
$$;

-- Só usuários logados executam as funções (auth.uid() já barra anônimos lá
-- dentro, mas não há motivo para deixá-las abertas).
REVOKE ALL ON FUNCTION public.respond_call_invite(UUID, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_call_invite(UUID, TIMESTAMPTZ, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.cancel_call_invite(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_call_invite(UUID) TO authenticated;


-- =========================================================
-- PASSO 6 (opcional) — Validação manual pós-aplicação
-- =========================================================
-- Deve listar exatamente 2 policies (SELECT e INSERT):
--   SELECT policyname, cmd FROM pg_policies WHERE tablename = 'call_invites';
-- Deve retornar 2 linhas:
--   SELECT proname FROM pg_proc
--   WHERE proname IN ('respond_call_invite', 'cancel_call_invite');
