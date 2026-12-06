-- DESFAZ a migration 20261220120000_events.sql
--
-- - Desliga o agendamento event-reminders (se existir);
-- - remove as funções de lembrete, os triggers, as tabelas event_rsvps e
--   events (com todas as confirmações, inclusive os rascunhos —
--   published_at) e as policies do bucket event-images.
--
-- O BUCKET event-images e os arquivos dele NÃO são apagados aqui (o Storage
-- não deixa apagar arquivos por SQL). Se quiser apagar: Supabase → Storage →
-- event-images → selecionar tudo → Delete, e depois "Delete bucket".
--
-- Efeito: todos os eventos e confirmações se perdem. Depois de rodar isto, a
-- aba Eventos da Comunidade e do Admin dá erro — voltar também o front (ou
-- não fazer o merge).
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

-- Agendamento (20261220120100_schedule_event_reminders.sql)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron')
     AND EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'event-reminders') THEN
    PERFORM cron.unschedule('event-reminders');
  END IF;
END;
$$;

DROP POLICY IF EXISTS "Imagens de evento: admin le" ON storage.objects;
DROP POLICY IF EXISTS "Imagens de evento: admin envia" ON storage.objects;
DROP POLICY IF EXISTS "Imagens de evento: admin troca" ON storage.objects;
DROP POLICY IF EXISTS "Imagens de evento: admin apaga" ON storage.objects;

-- Funções auxiliares das policies (20261220120200_events_rls_fix.sql)
DROP FUNCTION IF EXISTS public.event_accepts_rsvp(UUID, UUID);
DROP FUNCTION IF EXISTS public.event_is_open(UUID);
DROP FUNCTION IF EXISTS public.event_has_my_rsvp(UUID);

DROP FUNCTION IF EXISTS public.claim_due_event_reminders();
DROP FUNCTION IF EXISTS public.event_reminders_due();

DROP TABLE IF EXISTS public.event_rsvps;
DROP TABLE IF EXISTS public.events;

DROP FUNCTION IF EXISTS public.events_reset_reminders();
DROP FUNCTION IF EXISTS public.events_before_write();

COMMIT;
