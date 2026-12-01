-- =========================================================
-- Lembrete de call: só para calls confirmadas com pelo menos 90 minutos
-- de antecedência (antes eram 60).
-- =========================================================
-- Por quê: com 60, uma call confirmada ~61 minutos antes já entrava na
-- janela do lembrete ("começa nos próximos 60 minutos") na rodada seguinte
-- do agendamento — o lembrete chegava 1 minuto depois do aviso de "call
-- confirmada", logo depois de a pessoa ter acabado de ver o horário. Com
-- 90, sempre passam pelo menos ~30 minutos entre confirmar e o lembrete.
--
-- Só troca a regra de call_reminder_is_due. claim_due_call_reminders() e o
-- agendamento (pg_cron) usam esta função e não mudam. CREATE OR REPLACE
-- mantém as permissões (só service_role executa).
--
-- Aplicar à mão no SQL Editor (nunca com `supabase db push`).

CREATE OR REPLACE FUNCTION public.call_reminder_is_due(ci public.call_invites)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT ci.status = 'confirmado'
    AND ci.reminder_sent_at IS NULL
    AND ci.chosen_time > now()
    AND ci.chosen_time <= now() + interval '60 minutes'
    AND ci.updated_at <= ci.chosen_time - interval '90 minutes';
$$;


-- =========================================================
-- Validação manual pós-aplicação (opcional)
-- =========================================================
-- Deve mostrar '90 minutes' no texto da função:
--   SELECT pg_get_functiondef('public.call_reminder_is_due(public.call_invites)'::regprocedure);
-- Deve continuar mostrando só service_role (e o dono) com EXECUTE:
--   SELECT grantee FROM information_schema.routine_privileges
--   WHERE routine_name = 'call_reminder_is_due';
