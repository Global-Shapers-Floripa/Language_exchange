-- Migração: central de notificações (sininho)
--
-- O sininho monta a lista a partir das tabelas que já existem
-- (connection_requests, call_invites, chat_messages/chat_reads, sessions,
-- call_outcomes) — NÃO há tabela de notificações. Esta migration só cria o
-- que faltava para isso funcionar:
--
-- 1. notification_reads: UMA linha por pessoa com seen_at = "quando abri o
--    sininho pela última vez" (vale em todos os aparelhos). Fica numa tabela
--    à parte, e não numa coluna de profiles, porque profiles é legível por
--    todos os membros aprovados (grade de parceiros) — a data em que cada um
--    abriu o sininho ficaria visível para os outros. Aqui a RLS deixa ler só
--    a própria linha, e ninguém escreve direto: só pela função
--    mark_notifications_seen() (relógio do servidor, sempre auth.uid()).
--    Contas que já existem ganham seen_at = agora (senão, na primeira vez,
--    calls aceitas/recusadas dos últimos 14 dias apareceriam como novas).
--
-- 2. connection_requests.accepted_at: quando o pedido virou 'aceito'.
--    Preenchida só pelo trigger connection_requests_set_accepted_at (fica
--    fora dos GRANTs de coluna, então o site não consegue escrever). Pedidos
--    aceitos antes desta migration ficam com NULL → não viram novidade.
--
-- 3. sessions.public_decision / public_decided_at: a decisão do parceiro
--    ('publica' = aprovada, 'privada' = recusada) e quando foi. Gravadas só
--    pela RPC approve_public_session (recriada aqui, mesma lógica de antes +
--    essas duas colunas). Precisam de coluna própria: o status sozinho não
--    diz se uma sessão 'privada' foi recusada ou só nunca pediu, e o dono
--    pode tirar uma sessão aprovada da Comunidade depois. O trigger
--    sessions_guard_client_write já recusa UPDATE do site nessas colunas
--    (não estão na lista de editáveis); o novo trigger
--    sessions_clear_public_decision zera as duas num INSERT do site.
--    Sessões decididas antes desta migration ficam com NULL.
--
-- Realtime: nada novo. O site reaproveita o canal do chat (mensagens e
-- mudanças em call_invites) e, para o resto, atualiza ao abrir o site, ao
-- voltar para a aba e ao abrir o sininho.
--
-- Aplicar à mão no SQL Editor (NUNCA com `supabase db push`). Idempotente e
-- numa transação. Desfazer:
-- supabase/rollbacks/20261214120000_notifications_bell_desfazer.sql
-- Teste de brechas: supabase/queries/teste_brechas_sininho.sql

BEGIN;

-- =========================================================
-- PASSO 1: notification_reads + mark_notifications_seen()
-- =========================================================
CREATE TABLE IF NOT EXISTS public.notification_reads (
  -- CASCADE: admin-delete-user apaga o profile antes do auth.users
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.notification_reads ENABLE ROW LEVEL SECURITY;

-- Sem policy de INSERT/UPDATE/DELETE: só a função abaixo escreve
DROP POLICY IF EXISTS "Cada um le o proprio visto" ON public.notification_reads;
CREATE POLICY "Cada um le o proprio visto"
ON public.notification_reads FOR SELECT
TO authenticated
USING ((SELECT auth.uid()) = user_id);

REVOKE ALL ON public.notification_reads FROM anon, authenticated;
GRANT SELECT ON public.notification_reads TO authenticated;

-- Contas que já existem: tudo o que aconteceu até agora conta como visto
INSERT INTO public.notification_reads (user_id, seen_at)
SELECT id, now() FROM public.profiles
ON CONFLICT (user_id) DO NOTHING;

-- Marca "abri o sininho agora" para a PRÓPRIA pessoa. Devolve o seen_at
-- gravado. Conta pendente de aprovação não usa o sininho.
CREATE OR REPLACE FUNCTION public.mark_notifications_seen()
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_seen_at TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Só contas aprovadas usam as notificações.'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.notification_reads (user_id, seen_at)
  VALUES (v_uid, now())
  ON CONFLICT (user_id) DO UPDATE SET seen_at = EXCLUDED.seen_at
  RETURNING seen_at INTO v_seen_at;

  RETURN v_seen_at;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.mark_notifications_seen() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notifications_seen() TO authenticated;


-- =========================================================
-- PASSO 2: connection_requests.accepted_at
-- =========================================================
ALTER TABLE public.connection_requests
  ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;

-- Sempre decidido aqui, nunca pelo que veio no comando: vira now() quando
-- o status passa a 'aceito'; fora isso mantém o valor anterior.
CREATE OR REPLACE FUNCTION public.connection_requests_set_accepted_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.accepted_at := CASE WHEN NEW.status = 'aceito' THEN now() ELSE NULL END;
  ELSIF NEW.status = 'aceito' AND OLD.status IS DISTINCT FROM 'aceito' THEN
    NEW.accepted_at := now();
  ELSIF NEW.status IS DISTINCT FROM 'aceito' THEN
    NEW.accepted_at := NULL;
  ELSE
    NEW.accepted_at := OLD.accepted_at;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.connection_requests_set_accepted_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS connection_requests_set_accepted_at ON public.connection_requests;
CREATE TRIGGER connection_requests_set_accepted_at
  BEFORE INSERT OR UPDATE ON public.connection_requests
  FOR EACH ROW EXECUTE FUNCTION public.connection_requests_set_accepted_at();

-- Para buscar "meus pedidos aceitos recentemente" sem varrer a tabela
CREATE INDEX IF NOT EXISTS connection_requests_sender_accepted_at_idx
  ON public.connection_requests (sender_id, accepted_at)
  WHERE accepted_at IS NOT NULL;


-- =========================================================
-- PASSO 3: sessions.public_decision / public_decided_at
-- =========================================================
ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS public_decision TEXT,
  ADD COLUMN IF NOT EXISTS public_decided_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sessions_public_decision_check'
  ) THEN
    ALTER TABLE public.sessions
      ADD CONSTRAINT sessions_public_decision_check
      CHECK (public_decision IS NULL OR public_decision IN ('publica', 'privada'));
  END IF;
END;
$$;

-- Mesma lógica de 20260709193200_sessions_public_visibility.sql + as duas
-- colunas novas
CREATE OR REPLACE FUNCTION public.approve_public_session(
  p_session_id UUID,
  p_decision TEXT
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_decision NOT IN ('publica', 'privada') THEN
    RAISE EXCEPTION 'Decisão inválida';
  END IF;

  UPDATE public.sessions
  SET status = p_decision,
      public_decision = p_decision,
      public_decided_at = now()
  WHERE id = p_session_id
    AND partner_id = auth.uid()
    AND status = 'pendente_aprovacao';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sessão não encontrada ou você não tem permissão para decidir sobre ela';
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.approve_public_session(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_public_session(uuid, text) TO authenticated, service_role;

-- INSERT feito pelo site/API: a decisão nunca vem pronta
CREATE OR REPLACE FUNCTION public.sessions_clear_public_decision()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    NEW.public_decision := NULL;
    NEW.public_decided_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sessions_clear_public_decision() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sessions_clear_public_decision ON public.sessions;
CREATE TRIGGER sessions_clear_public_decision
  BEFORE INSERT ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION public.sessions_clear_public_decision();

CREATE INDEX IF NOT EXISTS sessions_user_public_decided_at_idx
  ON public.sessions (user_id, public_decided_at)
  WHERE public_decided_at IS NOT NULL;

COMMIT;


-- =========================================================
-- CONFERÊNCIA (só leitura) — a coluna "ok" deve ser true em todas as linhas
-- =========================================================
SELECT verificacao, ok FROM (VALUES
  ('1. notification_reads existe com RLS ligada',
    EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.notification_reads') AND relrowsecurity)),
  ('2. notification_reads: só policy de SELECT, só para authenticated',
    (SELECT count(*) = 1 AND bool_and(cmd = 'SELECT' AND roles = '{authenticated}')
     FROM pg_policies WHERE schemaname = 'public' AND tablename = 'notification_reads')),
  ('3. mark_notifications_seen é SECURITY DEFINER e anon não executa',
    EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.mark_notifications_seen()') AND prosecdef)
    AND NOT has_function_privilege('anon', 'public.mark_notifications_seen()', 'EXECUTE')),
  ('4. todas as contas têm linha em notification_reads',
    NOT EXISTS (SELECT 1 FROM public.profiles p
                WHERE NOT EXISTS (SELECT 1 FROM public.notification_reads n WHERE n.user_id = p.id))),
  ('5. connection_requests.accepted_at fora do GRANT de UPDATE do site',
    NOT has_column_privilege('authenticated', 'public.connection_requests', 'accepted_at', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.connection_requests', 'accepted_at', 'INSERT')),
  ('6. triggers novos existem',
    EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'connection_requests_set_accepted_at')
    AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'sessions_clear_public_decision')),
  ('7. approve_public_session grava public_decided_at',
    pg_get_functiondef(to_regprocedure('public.approve_public_session(uuid, text)')) LIKE '%public_decided_at%')
) AS v(verificacao, ok)
ORDER BY 1;
