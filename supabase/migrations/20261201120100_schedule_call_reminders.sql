-- Agendamento do lembrete de 1 hora antes da call (pg_cron + pg_net)
--
-- Colar no SQL Editor SÓ DEPOIS de:
-- 1. aplicar 20261201120000_add_push_notifications.sql;
-- 2. fazer o deploy da Edge Function call-reminders;
-- 3. criar o secret CRON_SECRET nas Edge Functions E o mesmo valor no Vault
--    do banco, com o nome 'call_reminders_cron_secret' (ver passo a passo em
--    docs/ARQUITETURA.md). O valor do segredo NUNCA vai neste arquivo.
--
-- Como funciona: a cada 5 minutos o banco confere se existe alguma call
-- precisando de lembrete (call_reminder_is_due). Só se existir, ele chama a
-- Edge Function call-reminders — assim os minutos sem call não gastam
-- invocações. A garantia de "uma vez só" fica em claim_due_call_reminders().
--
-- Por que um segredo próprio, e não a service role key: enquanto o pedido
-- está na fila do pg_net, o header fica visível na tabela
-- net.http_request_queue. Este segredo só serve para disparar lembretes que
-- já iam sair, então um vazamento não causa estrago.


-- =========================================================
-- PASSO 1: Extensões (já disponíveis no plano Free; só ligam)
-- =========================================================
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;


-- =========================================================
-- PASSO 2: Agendamento
-- =========================================================
-- Remove um agendamento anterior com o mesmo nome (permite colar de novo)
SELECT cron.unschedule('call-reminders')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'call-reminders');

SELECT cron.schedule(
  'call-reminders',
  '*/5 * * * *',
  $job$
  SELECT net.http_post(
    url := 'https://ndiadfadpicgppzvlynk.supabase.co/functions/v1/call-reminders',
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
  WHERE EXISTS (
    SELECT 1 FROM public.call_invites ci WHERE public.call_reminder_is_due(ci)
  );
  $job$
);


-- =========================================================
-- PASSO 3 (opcional) — Validação manual
-- =========================================================
-- Deve listar o agendamento, ativo:
--   SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'call-reminders';
-- Últimas execuções (status 'succeeded' = o SQL rodou; não quer dizer que
-- havia call para lembrar):
--   SELECT status, return_message, start_time FROM cron.job_run_details
--   WHERE jobid = (SELECT jobid FROM cron.job WHERE jobname = 'call-reminders')
--   ORDER BY start_time DESC LIMIT 5;
-- Respostas da Edge Function (só aparecem quando havia call na janela;
-- status_code 200 = ok, 401 = segredo do Vault diferente do CRON_SECRET):
--   SELECT status_code, content, created FROM net._http_response
--   ORDER BY created DESC LIMIT 5;
--
-- Para desligar o lembrete:
--   SELECT cron.unschedule('call-reminders');
