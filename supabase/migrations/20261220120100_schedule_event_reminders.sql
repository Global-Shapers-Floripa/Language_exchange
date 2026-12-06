-- Agendamento dos lembretes de evento (24 h e 1 h antes) — pg_cron + pg_net
--
-- Colar no SQL Editor SÓ DEPOIS de:
-- 1. aplicar 20261220120000_events.sql;
-- 2. fazer o deploy da Edge Function event-reminders
--    (supabase functions deploy event-reminders --project-ref ndiadfadpicgppzvlynk).
--
-- Segredo: reaproveita o CRON_SECRET que já existe (o mesmo das funções
-- call-reminders / notify-chat-message / connection-request-notices). O
-- valor fica no Vault com o nome 'call_reminders_cron_secret' e é lido na
-- hora — ele NUNCA vai escrito neste arquivo. Se um dia quiser um segredo só
-- para eventos, troque o nome no SELECT abaixo e crie o secret na função.
--
-- Como funciona: a cada 10 minutos o banco confere se alguém precisa de
-- lembrete (event_reminders_due). Só se precisar, chama a Edge Function —
-- os minutos sem nada não gastam invocações. A garantia de "uma vez só"
-- fica em claim_due_event_reminders().
--
-- PLACEHOLDER: se o projeto mudar, troque <PROJECT_REF> pela ref certa. Para
-- este projeto já está preenchido com ndiadfadpicgppzvlynk.


-- =========================================================
-- PASSO 1: Extensões (já ligadas pelo agendamento das calls)
-- =========================================================
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;


-- =========================================================
-- PASSO 2: Agendamento
-- =========================================================
SELECT cron.unschedule('event-reminders')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'event-reminders');

SELECT cron.schedule(
  'event-reminders',
  '*/10 * * * *',
  $job$
  SELECT net.http_post(
    -- URL da função: https://<PROJECT_REF>.supabase.co/functions/v1/event-reminders
    url := 'https://ndiadfadpicgppzvlynk.supabase.co/functions/v1/event-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (
        SELECT decrypted_secret FROM vault.decrypted_secrets
        WHERE name = 'call_reminders_cron_secret'
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  )
  WHERE public.event_reminders_due();
  $job$
);


-- =========================================================
-- PASSO 3 (opcional) — Validação manual
-- =========================================================
--   SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'event-reminders';
--   SELECT status, return_message, start_time FROM cron.job_run_details
--   WHERE jobid = (SELECT jobid FROM cron.job WHERE jobname = 'event-reminders')
--   ORDER BY start_time DESC LIMIT 5;
-- Respostas da função (status_code 200 = ok, 401 = segredo diferente):
--   SELECT status_code, content, created FROM net._http_response
--   ORDER BY created DESC LIMIT 5;
--
-- Para desligar:
--   SELECT cron.unschedule('event-reminders');
