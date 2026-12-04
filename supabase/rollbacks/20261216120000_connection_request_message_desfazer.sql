-- DESFAZ as migrations 20261216120000_connection_request_message.sql e
-- 20261216120100_connection_request_notices.sql (pode rodar mesmo se só a
-- primeira foi aplicada).
--
-- Efeito:
-- - o agendamento de lembrete/expiração e o aviso de recusa param;
-- - o site volta a inserir pedidos direto (sem mensagem) e a recusar com
--   DELETE — então o FRONT também precisa voltar (não fazer o merge, ou
--   reverter);
-- - as mensagens dos pedidos, os bloqueios e o contador do limite diário são
--   APAGADOS (as mensagens de pedidos já aceitos continuam no chat);
-- - pedidos 'expirado' voltam a 'pendente' (era o que eram antes);
--   pedidos recusados pelo fluxo novo continuam 'rejeitado';
-- - conexões aceitas voltam a ler e-mail/telefone uma da outra;
-- - se a migration tinha removido algum CHECK antigo de status (apareceu
--   como NOTICE "Removendo CHECK antigo de status"), ele NÃO é recriado.
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

-- =========================================================
-- Parte da 20261216120100 (se foi aplicada)
-- =========================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     AND EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'connection-request-deadlines') THEN
    PERFORM cron.unschedule('connection-request-deadlines');
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS connection_request_declined_notice ON public.connection_requests;
DROP FUNCTION IF EXISTS public.connection_request_declined_notice();
DROP FUNCTION IF EXISTS public.process_connection_request_deadlines();
DROP FUNCTION IF EXISTS public.post_connection_notice(text, uuid[]);


-- =========================================================
-- PASSO 8: profile_contacts volta a liberar para conexão aceita
-- =========================================================
DROP POLICY IF EXISTS "Conexao aceita libera contato" ON public.profile_contacts;
CREATE POLICY "Conexao aceita libera contato"
ON public.profile_contacts FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.connection_requests cr
    WHERE cr.status = 'aceito'
      AND (
        (cr.sender_id = auth.uid() AND cr.receiver_id = profile_contacts.user_id)
        OR
        (cr.receiver_id = auth.uid() AND cr.sender_id = profile_contacts.user_id)
      )
  )
);


-- =========================================================
-- PASSOS 5 e 6: funções e trigger do chat
-- =========================================================
DROP TRIGGER IF EXISTS connection_request_message_to_chat ON public.connection_requests;
DROP FUNCTION IF EXISTS public.connection_request_message_to_chat();
DROP FUNCTION IF EXISTS public.send_connection_request(uuid, text);
DROP FUNCTION IF EXISTS public.decline_connection_request(uuid, boolean);
DROP FUNCTION IF EXISTS public.can_send_connection_request(uuid);
DROP FUNCTION IF EXISTS public.connection_request_on_hold(uuid, uuid);


-- =========================================================
-- PASSO 4: trigger de UPDATE volta à versão de 20261207120000
-- =========================================================
CREATE OR REPLACE FUNCTION public.connection_requests_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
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
    IF OLD.status IS DISTINCT FROM 'pendente'
       OR NEW.status NOT IN ('aceito', 'rejeitado') THEN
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
-- PASSO 3: INSERT direto e DELETE como antes
-- =========================================================
DROP POLICY IF EXISTS "Enviar pedido pendente entre aprovados" ON public.connection_requests;
CREATE POLICY "Enviar pedido pendente entre aprovados"
ON public.connection_requests FOR INSERT TO authenticated
WITH CHECK (
  auth.uid() = sender_id
  AND status = 'pendente'
  AND sender_id <> receiver_id
  AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = sender_id AND is_approved = true
  )
  AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = receiver_id AND is_approved = true
  )
);
GRANT INSERT (sender_id, receiver_id, status) ON public.connection_requests TO authenticated;

DROP POLICY IF EXISTS "Cancelar o proprio pedido pendente" ON public.connection_requests;
DROP POLICY IF EXISTS "Desfazer conexao aceita" ON public.connection_requests;
DROP POLICY IF EXISTS "Sender pode cancelar sua propria solicitacao" ON public.connection_requests;
DROP POLICY IF EXISTS "Receiver pode rejeitar solicitacao recebida" ON public.connection_requests;
CREATE POLICY "Sender pode cancelar sua propria solicitacao"
ON public.connection_requests FOR DELETE TO authenticated
USING (auth.uid() = sender_id);
CREATE POLICY "Receiver pode rejeitar solicitacao recebida"
ON public.connection_requests FOR DELETE TO authenticated
USING (auth.uid() = receiver_id);


-- =========================================================
-- PASSOS 1 e 2: dados e colunas novas
-- =========================================================
UPDATE public.connection_requests SET status = 'pendente' WHERE status = 'expirado';

DROP TABLE IF EXISTS public.connection_request_sends;
DROP TABLE IF EXISTS public.connection_blocks;

DROP INDEX IF EXISTS public.connection_requests_pending_created_idx;
ALTER TABLE public.connection_requests DROP CONSTRAINT IF EXISTS connection_requests_status_values_check;
ALTER TABLE public.connection_requests DROP CONSTRAINT IF EXISTS connection_requests_message_check;
ALTER TABLE public.connection_requests
  DROP COLUMN IF EXISTS message,
  DROP COLUMN IF EXISTS closed_at,
  DROP COLUMN IF EXISTS reminder_sent_at;

COMMIT;
