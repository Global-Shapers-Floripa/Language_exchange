-- Avisos por push dos pedidos de conexão + agendamento de lembrete/expiração
--
-- Colar no SQL Editor SÓ DEPOIS de:
-- 1. aplicar 20261216120000_connection_request_message.sql;
-- 2. fazer o deploy da Edge Function connection-request-notices.
-- Não precisa de segredo novo: reaproveita o CRON_SECRET (Edge Functions) e
-- o mesmo valor no Vault, 'call_reminders_cron_secret', já usados pelo
-- lembrete de call e pelo push do chat.
--
-- O que faz:
--   PASSO 1 — post_connection_notice(): chama a Edge Function pelo pg_net.
--   PASSO 2 — recusa ("Agora não" ou bloqueio): trigger avisa quem pediu.
--   PASSO 3 — process_connection_request_deadlines(), rodada de hora em hora
--             pelo pg_cron:
--               - pendente há 60 dias → 'expirado' + aviso para quem pediu;
--               - pendente há 3 dias, sem lembrete → lembrete para quem
--                 recebeu (uma vez por pedido: reminder_sent_at);
--               - limpa o contador do limite diário (linhas > 2 dias).
--             A mudança no banco acontece sempre (o sininho mostra mesmo sem
--             push); a Edge Function só é chamada se alguém tem push ativo.
--   PASSO 4 — agendamento.
--
-- Os avisos de recusa e de expiração são o MESMO texto gentil e nunca dizem
-- se foi bloqueio. Nada de e-mail aqui: só push (e o sininho, que lê o
-- banco).
--
-- Idempotente (pode colar de novo). Desfazer: ver o fim do arquivo
-- supabase/rollbacks/20261216120000_connection_request_message_desfazer.sql
-- (a parte "se a 20261216120100 foi aplicada").

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;


-- =========================================================
-- PASSO 1: chamar a Edge Function
-- =========================================================
-- p_event: 'declined' | 'expired' | 'reminder'. A Edge Function relê cada
-- pedido com a service role e confere o estado — o corpo daqui só diz QUAIS.
-- Nunca dá erro: o aviso é um extra, não pode travar recusa nem expiração.
CREATE OR REPLACE FUNCTION public.post_connection_notice(p_event text, p_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids) = 0 THEN
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := 'https://ndiadfadpicgppzvlynk.supabase.co/functions/v1/connection-request-notices',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (
        SELECT decrypted_secret FROM vault.decrypted_secrets
        WHERE name = 'call_reminders_cron_secret'
      )
    ),
    body := jsonb_build_object('event', p_event, 'request_ids', to_jsonb(p_ids)),
    timeout_milliseconds := 10000
  );
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Aviso de pedido de conexão não agendado (%): %', p_event, SQLERRM;
END;
$$;

REVOKE ALL ON FUNCTION public.post_connection_notice(text, uuid[]) FROM PUBLIC, anon, authenticated;


-- =========================================================
-- PASSO 2: recusa → aviso para quem pediu
-- =========================================================
-- Só quando quem pediu tem push ativo em algum aparelho (sem push, o sininho
-- já mostra; não gasta invocação).
CREATE OR REPLACE FUNCTION public.connection_request_declined_notice()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.push_subscriptions WHERE user_id = NEW.sender_id) THEN
    PERFORM public.post_connection_notice('declined', ARRAY[NEW.id]);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.connection_request_declined_notice() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS connection_request_declined_notice ON public.connection_requests;
CREATE TRIGGER connection_request_declined_notice
  AFTER UPDATE OF status ON public.connection_requests
  FOR EACH ROW
  WHEN (OLD.status = 'pendente' AND NEW.status = 'rejeitado' AND NEW.closed_at IS NOT NULL)
  EXECUTE FUNCTION public.connection_request_declined_notice();


-- =========================================================
-- PASSO 3: lembrete de 3 dias e expiração de 60 dias
-- =========================================================
CREATE OR REPLACE FUNCTION public.process_connection_request_deadlines()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expired uuid[];
  v_reminded uuid[];
BEGIN
  -- Expirar primeiro: um pedido de 60 dias não ganha lembrete na mesma rodada
  WITH expired AS (
    UPDATE public.connection_requests
    SET status = 'expirado', closed_at = now()
    WHERE status = 'pendente'
      AND created_at <= now() - interval '60 days'
    RETURNING id, sender_id
  )
  SELECT array_agg(e.id) INTO v_expired
  FROM expired e
  WHERE EXISTS (SELECT 1 FROM public.push_subscriptions s WHERE s.user_id = e.sender_id);

  -- reminder_sent_at é o "uma vez só": marcado aqui, na mesma instrução
  WITH reminded AS (
    UPDATE public.connection_requests
    SET reminder_sent_at = now()
    WHERE status = 'pendente'
      AND reminder_sent_at IS NULL
      AND created_at <= now() - interval '3 days'
    RETURNING id, receiver_id
  )
  SELECT array_agg(r.id) INTO v_reminded
  FROM reminded r
  WHERE EXISTS (SELECT 1 FROM public.push_subscriptions s WHERE s.user_id = r.receiver_id);

  DELETE FROM public.connection_request_sends
  WHERE created_at < now() - interval '2 days';

  PERFORM public.post_connection_notice('expired', v_expired);
  PERFORM public.post_connection_notice('reminder', v_reminded);
END;
$$;

REVOKE ALL ON FUNCTION public.process_connection_request_deadlines() FROM PUBLIC, anon, authenticated;


-- =========================================================
-- PASSO 4: agendamento (de hora em hora, no minuto 17)
-- =========================================================
SELECT cron.unschedule('connection-request-deadlines')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'connection-request-deadlines');

SELECT cron.schedule(
  'connection-request-deadlines',
  '17 * * * *',
  $job$ SELECT public.process_connection_request_deadlines(); $job$
);


-- =========================================================
-- Validação manual (opcional)
-- =========================================================
-- Deve listar o agendamento, ativo:
--   SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'connection-request-deadlines';
-- Últimas execuções:
--   SELECT status, return_message, start_time FROM cron.job_run_details
--   WHERE jobid = (SELECT jobid FROM cron.job WHERE jobname = 'connection-request-deadlines')
--   ORDER BY start_time DESC LIMIT 5;
-- Respostas da Edge Function (status_code 200 = ok, 401 = segredo do Vault
-- diferente do CRON_SECRET):
--   SELECT status_code, content, created FROM net._http_response
--   ORDER BY created DESC LIMIT 5;
-- Rodar uma vez à mão (faz o mesmo que o agendamento):
--   SELECT public.process_connection_request_deadlines();
--
-- Para desligar:
--   SELECT cron.unschedule('connection-request-deadlines');
--   DROP TRIGGER IF EXISTS connection_request_declined_notice ON public.connection_requests;
