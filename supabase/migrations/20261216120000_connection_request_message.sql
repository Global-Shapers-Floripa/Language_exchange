-- Pedido de conexão com mensagem, recusa em duas opções, expiração e fim da
-- troca de e-mail/telefone entre conexões.
--
-- O QUE MUDA PARA QUEM USA:
-- - Pedir conexão exige uma mensagem de apresentação (20 a 300 caracteres).
--   Ao aceitar, essa mensagem vira a primeira mensagem do chat, enviada por
--   quem pediu. No máximo 10 pedidos novos por pessoa a cada 24 horas.
-- - Recusar tem duas opções: "Agora não" (quem pediu pode tentar de novo
--   depois de 30 dias) e "Não quero receber pedidos dessa pessoa" (bloqueio
--   definitivo). Para quem pediu, as duas aparecem IGUAIS: status
--   'rejeitado'. O bloqueio fica numa tabela à parte que ninguém lê pelo site.
-- - Pedido sem resposta por 60 dias vira 'expirado' (o agendamento horário
--   fica na migration seguinte, 20261216120100, junto com os avisos).
-- - Conexão aceita NÃO lê mais e-mail/telefone (profile_contacts) da outra
--   pessoa — a troca de contato agora é pelo chat.
--
-- COMO:
--   PASSO 0 — confere que connection_requests.status é texto (se for outro
--             tipo, para tudo antes de mudar qualquer coisa).
--   PASSO 1 — colunas novas: message, closed_at, reminder_sent_at; status
--             ganha 'expirado'.
--   PASSO 2 — tabelas novas: connection_blocks (bloqueios) e
--             connection_request_sends (conta o limite diário).
--   PASSO 3 — o site não insere mais direto: só pela função
--             send_connection_request(). DELETE só para cancelar o próprio
--             pedido pendente ou desfazer uma conexão aceita.
--   PASSO 4 — trigger de UPDATE: pelo site, status só muda de 'pendente'
--             para 'aceito' (recusar é pela função; expirar, só o servidor).
--   PASSO 5 — funções send_connection_request, decline_connection_request e
--             can_send_connection_request.
--   PASSO 6 — ao aceitar, a mensagem do pedido vira a 1ª mensagem do chat.
--   PASSO 7 — pendentes com mais de 60 dias expiram EM SILÊNCIO agora
--             (closed_at fica NULL → não aparecem no sininho nem geram push).
--   PASSO 8 — profile_contacts: só o dono e admins leem.
--
-- ORDEM DE APLICAÇÃO:
--   1. esta migration;
--   2. deploy da Edge Function connection-request-notices (e as outras);
--   3. 20261216120100_connection_request_notices.sql (push + agendamento);
--   4. merge do front.
-- Entre o passo 1 e o merge, o site antigo NÃO consegue mais enviar nem
-- recusar pedido (dá a mensagem de erro de sempre). Aceitar, cancelar,
-- desfazer, favoritar e o chat continuam funcionando. Por isso: aplicar e
-- fazer o merge no mesmo dia.
--
-- Aplicar à mão no SQL Editor (NUNCA com `supabase db push`). Idempotente e
-- numa transação. A conferência no final é só leitura.
-- Desfazer: supabase/rollbacks/20261216120000_connection_request_message_desfazer.sql
-- Teste de brechas: supabase/queries/teste_brechas_conexao_com_mensagem.sql

BEGIN;


-- =========================================================
-- PASSO 0: status precisa ser texto
-- =========================================================
-- A tabela nunca foi criada por migration. Se status for um ENUM, o valor
-- novo 'expirado' precisaria de outro caminho — melhor parar aqui.
DO $$
DECLARE
  v_type text;
BEGIN
  SELECT data_type INTO v_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'connection_requests' AND column_name = 'status';

  IF v_type IS NULL OR v_type NOT IN ('text', 'character varying') THEN
    RAISE EXCEPTION 'connection_requests.status é do tipo "%", não texto. Nada foi aplicado — fale com quem escreveu a migration.', v_type;
  END IF;
END;
$$;


-- =========================================================
-- PASSO 1: colunas novas e status 'expirado'
-- =========================================================
-- message: a apresentação de quem pediu. NULL só nos pedidos antigos.
-- closed_at: quando virou 'rejeitado' ou 'expirado'. NULL nos que expiraram
--   em silêncio (Passo 7) — é isso que os deixa fora do sininho e do push.
-- reminder_sent_at: quando quem recebeu ganhou o lembrete de 3 dias (uma vez).
-- Nenhuma das três entra nos GRANTs do site: só as funções escrevem.
ALTER TABLE public.connection_requests
  ADD COLUMN IF NOT EXISTS message TEXT,
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ;

-- Mesma regra da tela: 20 a 300 caracteres, sem espaços sobrando nas pontas
-- (a função já grava sem eles). "Só texto": o site sempre mostra como texto
-- puro; aqui só barramos caracteres de controle (fora quebra de linha e tab).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'connection_requests_message_check') THEN
    ALTER TABLE public.connection_requests
      ADD CONSTRAINT connection_requests_message_check
      CHECK (
        message IS NULL
        OR (char_length(message) BETWEEN 20 AND 300
            AND message = btrim(message)
            AND message !~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]')
      );
  END IF;
END;
$$;

-- Troca qualquer CHECK antigo de status (se existir) por um que inclui
-- 'expirado'. Os nomes removidos aparecem como NOTICE.
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.connection_requests'::regclass
      AND contype = 'c'
      AND conname <> 'connection_requests_status_values_check'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    RAISE NOTICE 'Removendo CHECK antigo de status: %', c.conname;
    EXECUTE format('ALTER TABLE public.connection_requests DROP CONSTRAINT %I', c.conname);
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'connection_requests_status_values_check') THEN
    ALTER TABLE public.connection_requests
      ADD CONSTRAINT connection_requests_status_values_check
      CHECK (status IN ('pendente', 'aceito', 'rejeitado', 'expirado'));
  END IF;
END;
$$;

-- Para o agendamento achar rápido os pendentes antigos
CREATE INDEX IF NOT EXISTS connection_requests_pending_created_idx
  ON public.connection_requests (created_at)
  WHERE status = 'pendente';


-- =========================================================
-- PASSO 2: bloqueios e contador do limite diário
-- =========================================================
-- RLS ligada e SEM policies: ninguém lê nem escreve pelo site (nem quem
-- bloqueou — não há tela para isso). Só as funções SECURITY DEFINER e o SQL
-- Editor. Para desfazer um bloqueio, a equipe apaga a linha à mão.
CREATE TABLE IF NOT EXISTS public.connection_blocks (
  blocker_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT connection_blocks_not_self_check CHECK (blocker_id <> blocked_id)
);

CREATE INDEX IF NOT EXISTS connection_blocks_blocked_idx
  ON public.connection_blocks (blocked_id);

ALTER TABLE public.connection_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.connection_blocks FROM anon, authenticated;

-- Uma linha por pedido enviado. Fica separado de connection_requests porque
-- cancelar um pedido APAGA a linha dele — contando lá, dava para pedir,
-- cancelar e pedir de novo sem limite. Linhas com mais de 2 dias são
-- apagadas pelo agendamento horário.
CREATE TABLE IF NOT EXISTS public.connection_request_sends (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS connection_request_sends_sender_idx
  ON public.connection_request_sends (sender_id, created_at);

ALTER TABLE public.connection_request_sends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.connection_request_sends FROM anon, authenticated;


-- =========================================================
-- PASSO 3: INSERT só pela função; DELETE só cancelar/desfazer
-- =========================================================
DROP POLICY IF EXISTS "Enviar pedido pendente entre aprovados" ON public.connection_requests;
REVOKE INSERT ON public.connection_requests FROM authenticated, anon;

-- Antes: quem enviou OU quem recebeu apagava a linha em qualquer status (era
-- assim que "Rejeitar" funcionava). Agora:
--   - quem enviou cancela o próprio pedido enquanto está pendente;
--   - qualquer um dos dois desfaz uma conexão aceita.
-- Quem recebeu não apaga mais pedido pendente (recusa é pela função), e
-- ninguém apaga recusado/expirado — senão os 30 dias do "Agora não" sumiam.
DROP POLICY IF EXISTS "Sender pode cancelar sua propria solicitacao" ON public.connection_requests;
DROP POLICY IF EXISTS "Receiver pode rejeitar solicitacao recebida" ON public.connection_requests;
DROP POLICY IF EXISTS "Cancelar o proprio pedido pendente" ON public.connection_requests;
DROP POLICY IF EXISTS "Desfazer conexao aceita" ON public.connection_requests;

CREATE POLICY "Cancelar o proprio pedido pendente"
ON public.connection_requests FOR DELETE TO authenticated
USING (auth.uid() = sender_id AND status = 'pendente');

CREATE POLICY "Desfazer conexao aceita"
ON public.connection_requests FOR DELETE TO authenticated
USING ((auth.uid() = sender_id OR auth.uid() = receiver_id) AND status = 'aceito');


-- =========================================================
-- PASSO 4: trigger de UPDATE — pelo site, só aceitar
-- =========================================================
-- Mesmas regras de 20261207120000 com duas mudanças:
--   - status: pelo site, só 'pendente' → 'aceito' (antes também
--     'rejeitado'), e só por quem recebeu;
--   - quem não é o site passa direto: SQL Editor (auth.uid() NULL), e as
--     funções SECURITY DEFINER desta migration e o agendamento, que rodam
--     como o dono (current_user <> 'authenticated') — mesmo critério do
--     sessions_guard_client_write.
CREATE OR REPLACE FUNCTION public.connection_requests_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;

  IF NEW.sender_id IS DISTINCT FROM OLD.sender_id
     OR NEW.receiver_id IS DISTINCT FROM OLD.receiver_id THEN
    RAISE EXCEPTION 'Não é permitido mudar quem participa da conexão.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF v_uid IS DISTINCT FROM OLD.receiver_id THEN
      RAISE EXCEPTION 'Só quem recebeu o pedido pode respondê-lo.'
        USING ERRCODE = '42501';
    END IF;
    IF OLD.status IS DISTINCT FROM 'pendente' OR NEW.status IS DISTINCT FROM 'aceito' THEN
      RAISE EXCEPTION 'Mudança de status não permitida (% → %).', OLD.status, NEW.status
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.favorited_by_sender IS DISTINCT FROM OLD.favorited_by_sender
     AND v_uid IS DISTINCT FROM OLD.sender_id THEN
    RAISE EXCEPTION 'Cada pessoa só pode mudar o próprio favorito.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.favorited_by_receiver IS DISTINCT FROM OLD.favorited_by_receiver
     AND v_uid IS DISTINCT FROM OLD.receiver_id THEN
    RAISE EXCEPTION 'Cada pessoa só pode mudar o próprio favorito.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.connection_requests_guard_update() FROM PUBLIC, anon, authenticated;


-- =========================================================
-- PASSO 5: funções do site
-- =========================================================
-- Códigos de erro próprios (o site reconhece pelo código, não pelo texto):
--   CR422  mensagem fora da regra (20 a 300 caracteres)
--   CR409  já conectados, ou já existe um pedido pendente seu
--   CR423  não dá para pedir a essa pessoa agora — vale IGUAL para "Agora
--          não" (30 dias) e para bloqueio, para não revelar qual foi
--   CR429  passou de 10 pedidos em 24 horas
--   CR410  o pedido já foi respondido (ao recusar)
--   42501  sem login / conta não aprovada / pedido que não é seu

-- 5a. "Ainda não posso pedir a essa pessoa?" — mesma regra do CR423
CREATE OR REPLACE FUNCTION public.connection_request_on_hold(p_sender uuid, p_receiver uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.connection_blocks
    WHERE blocker_id = p_receiver AND blocked_id = p_sender
  ) OR EXISTS (
    SELECT 1 FROM public.connection_requests
    WHERE sender_id = p_sender AND receiver_id = p_receiver
      AND status = 'rejeitado'
      AND COALESCE(closed_at, created_at) > now() - interval '30 days'
  );
$$;

REVOKE ALL ON FUNCTION public.connection_request_on_hold(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 5b. Enviar pedido. Devolve { mutual, request }.
-- Se a outra pessoa já tinha um pedido pendente para mim, é match mútuo: o
-- pedido dela é aceito (a mensagem dela vira a 1ª do chat, Passo 6) e a
-- minha mensagem entra logo depois, como 2ª.
-- Um pedido antigo meu para a mesma pessoa (recusado depois dos 30 dias, ou
-- expirado) é REAPROVEITADO: volta a 'pendente' com a mensagem nova e a data
-- de agora. Assim existe no máximo uma linha por direção.
CREATE OR REPLACE FUNCTION public.send_connection_request(p_receiver uuid, p_message text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_msg text := btrim(COALESCE(p_message, ''));
  v_row public.connection_requests;
  v_reverse_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_uid AND is_approved = true
  ) THEN
    RAISE EXCEPTION 'Sua conta precisa estar aprovada para pedir conexão.'
      USING ERRCODE = '42501';
  END IF;

  IF p_receiver IS NULL OR p_receiver = v_uid OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = p_receiver AND is_approved = true
  ) THEN
    RAISE EXCEPTION 'Pessoa não encontrada.' USING ERRCODE = '42501';
  END IF;

  IF char_length(v_msg) < 20 OR char_length(v_msg) > 300
     OR v_msg ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' THEN
    RAISE EXCEPTION 'A mensagem precisa ter de 20 a 300 caracteres.'
      USING ERRCODE = 'CR422';
  END IF;

  -- Duas chamadas ao mesmo tempo para o mesmo par esperam uma pela outra
  -- (evita dois pedidos pendentes, ou pedido + match mútuo cruzados)
  PERFORM pg_advisory_xact_lock(
    hashtextextended(LEAST(v_uid::text, p_receiver::text) || GREATEST(v_uid::text, p_receiver::text), 0)
  );

  IF EXISTS (
    SELECT 1 FROM public.connection_requests
    WHERE status = 'aceito'
      AND ((sender_id = v_uid AND receiver_id = p_receiver)
        OR (sender_id = p_receiver AND receiver_id = v_uid))
  ) OR EXISTS (
    SELECT 1 FROM public.connection_requests
    WHERE status = 'pendente' AND sender_id = v_uid AND receiver_id = p_receiver
  ) THEN
    RAISE EXCEPTION 'Vocês já estão conectados ou o pedido já foi enviado.'
      USING ERRCODE = 'CR409';
  END IF;

  -- Match mútuo
  SELECT id INTO v_reverse_id
  FROM public.connection_requests
  WHERE status = 'pendente' AND sender_id = p_receiver AND receiver_id = v_uid
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_reverse_id IS NOT NULL THEN
    UPDATE public.connection_requests
    SET status = 'aceito'
    WHERE id = v_reverse_id
    RETURNING * INTO v_row;

    INSERT INTO public.chat_messages (sender_id, recipient_id, kind, body)
    VALUES (v_uid, p_receiver, 'text', v_msg);

    RETURN jsonb_build_object('mutual', true, 'request', to_jsonb(v_row));
  END IF;

  IF public.connection_request_on_hold(v_uid, p_receiver) THEN
    RAISE EXCEPTION 'Não é possível enviar um pedido para essa pessoa agora.'
      USING ERRCODE = 'CR423';
  END IF;

  IF (
    SELECT count(*) FROM public.connection_request_sends
    WHERE sender_id = v_uid AND created_at > now() - interval '24 hours'
  ) >= 10 THEN
    RAISE EXCEPTION 'Você chegou ao limite de 10 pedidos em 24 horas.'
      USING ERRCODE = 'CR429';
  END IF;

  INSERT INTO public.connection_request_sends (sender_id) VALUES (v_uid);

  UPDATE public.connection_requests
  SET status = 'pendente',
      message = v_msg,
      created_at = now(),
      closed_at = NULL,
      reminder_sent_at = NULL
  WHERE id = (
    SELECT id FROM public.connection_requests
    WHERE sender_id = v_uid AND receiver_id = p_receiver
      AND status IN ('rejeitado', 'expirado')
    ORDER BY created_at DESC
    LIMIT 1
  )
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    INSERT INTO public.connection_requests (sender_id, receiver_id, status, message)
    VALUES (v_uid, p_receiver, 'pendente', v_msg)
    RETURNING * INTO v_row;
  END IF;

  RETURN jsonb_build_object('mutual', false, 'request', to_jsonb(v_row));
END;
$$;

-- 5c. Recusar ("Agora não" ou bloqueio). Devolve a linha atualizada.
-- Para quem pediu, os dois casos ficam iguais ('rejeitado' + closed_at).
CREATE OR REPLACE FUNCTION public.decline_connection_request(p_request_id uuid, p_block boolean DEFAULT false)
RETURNS public.connection_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.connection_requests;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_uid AND is_approved = true
  ) THEN
    RAISE EXCEPTION 'Sua conta precisa estar aprovada.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_row
  FROM public.connection_requests
  WHERE id = p_request_id
  FOR UPDATE;

  -- Pedido de outra pessoa: mesma resposta de "não existe"
  IF v_row.id IS NULL OR v_row.receiver_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Pedido não encontrado.' USING ERRCODE = '42501';
  END IF;

  IF v_row.status <> 'pendente' THEN
    RAISE EXCEPTION 'Esse pedido já foi respondido.' USING ERRCODE = 'CR410';
  END IF;

  UPDATE public.connection_requests
  SET status = 'rejeitado', closed_at = now()
  WHERE id = p_request_id
  RETURNING * INTO v_row;

  IF p_block THEN
    INSERT INTO public.connection_blocks (blocker_id, blocked_id)
    VALUES (v_uid, v_row.sender_id)
    ON CONFLICT DO NOTHING;
  END IF;

  RETURN v_row;
END;
$$;

-- 5d. "Posso pedir conexão a essa pessoa agora?" — o modal usa para deixar
-- o botão indisponível (mesma resposta para "Agora não" e bloqueio).
CREATE OR REPLACE FUNCTION public.can_send_connection_request(p_receiver uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não autenticado.' USING ERRCODE = '42501';
  END IF;
  RETURN NOT public.connection_request_on_hold(auth.uid(), p_receiver);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.send_connection_request(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.decline_connection_request(uuid, boolean) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.can_send_connection_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_connection_request(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decline_connection_request(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_send_connection_request(uuid) TO authenticated;


-- =========================================================
-- PASSO 6: ao aceitar, a mensagem do pedido abre o chat
-- =========================================================
-- Na MESMA operação do aceite (se o INSERT no chat falhar, o aceite também
-- é desfeito). Vale para os dois caminhos: botão "Aceitar" (UPDATE do site)
-- e match mútuo (send_connection_request). Pedidos antigos sem mensagem não
-- criam nada.
-- Quem aceitou acabou de ler essa mensagem no pedido, então ela já entra
-- como lida para essa pessoa, e o active_until de alguns segundos faz o
-- trigger de push do chat não avisá-la da própria mensagem que leu.
CREATE OR REPLACE FUNCTION public.connection_request_message_to_chat()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.chat_reads AS r (user_id, partner_id, last_read_at, active_until, updated_at)
  VALUES (NEW.receiver_id, NEW.sender_id, now(), now() + interval '5 seconds', now())
  ON CONFLICT (user_id, partner_id) DO UPDATE
  SET last_read_at = GREATEST(r.last_read_at, EXCLUDED.last_read_at),
      active_until = GREATEST(r.active_until, EXCLUDED.active_until),
      updated_at = EXCLUDED.updated_at;

  INSERT INTO public.chat_messages (sender_id, recipient_id, kind, body)
  VALUES (NEW.sender_id, NEW.receiver_id, 'text', NEW.message);

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.connection_request_message_to_chat() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS connection_request_message_to_chat ON public.connection_requests;
CREATE TRIGGER connection_request_message_to_chat
  AFTER UPDATE OF status ON public.connection_requests
  FOR EACH ROW
  WHEN (OLD.status = 'pendente' AND NEW.status = 'aceito' AND NEW.message IS NOT NULL)
  EXECUTE FUNCTION public.connection_request_message_to_chat();


-- =========================================================
-- PASSO 7: pendentes com mais de 60 dias expiram em silêncio
-- =========================================================
-- closed_at fica NULL de propósito: o sininho e o push só olham pedidos
-- com closed_at preenchido. Quem pediu vê "Expirado" em Enviadas.
UPDATE public.connection_requests
SET status = 'expirado'
WHERE status = 'pendente'
  AND created_at < now() - interval '60 days';


-- =========================================================
-- PASSO 8: profile_contacts só para o dono e admins
-- =========================================================
-- Ficam: "Usuario ve seu proprio contato" e "Admin ve todos os contatos".
DROP POLICY IF EXISTS "Conexao aceita libera contato" ON public.profile_contacts;

COMMIT;


-- =========================================================
-- CONFERÊNCIA (só leitura) — a coluna "ok" deve ser true em todas as linhas
-- =========================================================
SELECT verificacao, ok FROM (VALUES
  ('1. colunas novas existem',
    (SELECT count(*) FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'connection_requests'
       AND column_name IN ('message', 'closed_at', 'reminder_sent_at')) = 3),
  ('1. CHECK da mensagem e do status existem',
    EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'connection_requests_message_check')
    AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'connection_requests_status_values_check')),
  ('1. site não escreve message/closed_at/reminder_sent_at',
    NOT has_column_privilege('authenticated', 'public.connection_requests', 'message', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.connection_requests', 'closed_at', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.connection_requests', 'reminder_sent_at', 'UPDATE')),
  ('2. connection_blocks e connection_request_sends com RLS e sem policies',
    (SELECT bool_and(relrowsecurity) FROM pg_class
     WHERE oid IN ('public.connection_blocks'::regclass, 'public.connection_request_sends'::regclass))
    AND NOT EXISTS (SELECT 1 FROM pg_policies
                    WHERE schemaname = 'public'
                      AND tablename IN ('connection_blocks', 'connection_request_sends'))),
  ('3. site não insere direto em connection_requests',
    NOT has_any_column_privilege('authenticated', 'public.connection_requests', 'INSERT')
    AND NOT EXISTS (SELECT 1 FROM pg_policies
                    WHERE schemaname = 'public' AND tablename = 'connection_requests' AND cmd = 'INSERT')),
  ('3. só as 2 policies novas de DELETE',
    (SELECT array_agg(policyname ORDER BY policyname) FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'connection_requests' AND cmd = 'DELETE')
    = ARRAY['Cancelar o proprio pedido pendente', 'Desfazer conexao aceita']::name[]),
  ('5. as 3 funções: authenticated executa, anon não',
    has_function_privilege('authenticated', 'public.send_connection_request(uuid, text)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.decline_connection_request(uuid, boolean)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.can_send_connection_request(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.send_connection_request(uuid, text)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.decline_connection_request(uuid, boolean)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.can_send_connection_request(uuid)', 'EXECUTE')),
  ('5. connection_request_on_hold não é chamável pelo site',
    NOT has_function_privilege('authenticated', 'public.connection_request_on_hold(uuid, uuid)', 'EXECUTE')),
  ('6. trigger do chat existe',
    EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'connection_request_message_to_chat')),
  ('7. nenhum pendente com mais de 60 dias',
    NOT EXISTS (SELECT 1 FROM public.connection_requests
                WHERE status = 'pendente' AND created_at < now() - interval '60 days')),
  ('8. conexão aceita não lê mais profile_contacts',
    NOT EXISTS (SELECT 1 FROM pg_policies
                WHERE schemaname = 'public' AND tablename = 'profile_contacts'
                  AND policyname = 'Conexao aceita libera contato'))
) AS v(verificacao, ok)
ORDER BY 1;
