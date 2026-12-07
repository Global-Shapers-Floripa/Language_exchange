-- Avisar os admins quando alguém fica aguardando aprovação
-- (trigger no banco → pg_net → Edge Function notify-admins-pending-signup)
--
-- Colar no SQL Editor SÓ DEPOIS de fazer o deploy de:
-- 1. send-email (template novo admin_pending_signup);
-- 2. notify-admins-pending-signup.
-- Não precisa de segredo novo: reaproveita o CRON_SECRET (Edge Functions) e
-- o mesmo valor no Vault, 'call_reminders_cron_secret', já usados pelo
-- lembrete de call e pelo push do chat.
--
-- Quando dispara: o perfil é criado já no CADASTRO (on_auth_user_created_profile,
-- migration 20261210120000), mas antes de confirmar o e-mail o admin não
-- consegue aprovar (approve_profile recusa com EMNC1). Por isso o aviso sai
-- quando auth.users.email_confirmed_at passa de vazio para preenchido — e só
-- se o perfil existir e ainda não estiver aprovado.
-- (Também cobre o INSERT já confirmado, caso "Confirm email" seja desligado
-- um dia. Os gatilhos AFTER rodam em ordem alfabética: este nome vem depois
-- de on_auth_user_created_profile, então o perfil já existe nesse momento.)
--
-- Contas @e2etest.local nem chamam a função. Repetição (o trigger rodar de
-- novo para a mesma pessoa) é barrada na Edge Function por push_dedup
-- ('pending_signup:<id>').
--
-- O pg_net só envia depois do commit, então a Edge Function sempre encontra
-- o e-mail confirmado. Se algo falhar aqui, a confirmação do e-mail
-- acontece do mesmo jeito (o erro vira só um aviso no log) — este trigger
-- NUNCA pode travar o cadastro.
--
-- Desfazer: supabase/rollbacks/20261221120000_notify_admins_pending_signup_desfazer.sql

BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.notify_admins_pending_signup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Só na passagem "não confirmado → confirmado"
  IF TG_OP = 'UPDATE' AND OLD.email_confirmed_at IS NOT NULL THEN
    RETURN NULL;
  END IF;

  -- Contas de teste do E2E
  IF lower(coalesce(NEW.email, '')) LIKE '%@e2etest.local' THEN
    RETURN NULL;
  END IF;

  -- Sem perfil (ex.: conta criada pelo painel) ou já aprovado: nada a avisar
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = NEW.id AND is_approved = false
  ) THEN
    RETURN NULL;
  END IF;

  PERFORM net.http_post(
    url := 'https://ndiadfadpicgppzvlynk.supabase.co/functions/v1/notify-admins-pending-signup',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (
        SELECT decrypted_secret FROM vault.decrypted_secrets
        WHERE name = 'call_reminders_cron_secret'
      )
    ),
    body := jsonb_build_object('user_id', NEW.id),
    timeout_milliseconds := 10000
  );

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- O aviso é um extra: nunca impede a confirmação do e-mail
  RAISE WARNING 'Aviso de cadastro pendente não agendado (%): %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;

-- Só o trigger usa (nenhuma pessoa pode chamar como RPC)
REVOKE ALL ON FUNCTION public.notify_admins_pending_signup() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_email_confirmed_notify_admins ON auth.users;
CREATE TRIGGER on_auth_user_email_confirmed_notify_admins
  AFTER INSERT OR UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW
  WHEN (NEW.email_confirmed_at IS NOT NULL)
  EXECUTE FUNCTION public.notify_admins_pending_signup();

COMMIT;


-- =========================================================
-- CONFERÊNCIA (só leitura, opcional)
-- =========================================================
-- Deve listar o trigger:
--   SELECT tgname FROM pg_trigger WHERE tgname = 'on_auth_user_email_confirmed_notify_admins';
-- Respostas da Edge Function depois de alguém confirmar o e-mail
-- (status_code 200 = ok, 401 = segredo do Vault diferente do CRON_SECRET):
--   SELECT status_code, content, created FROM net._http_response
--   ORDER BY created DESC LIMIT 5;
-- Avisos já enviados (um por cadastro):
--   SELECT key, created_at FROM public.push_dedup
--   WHERE key LIKE 'pending_signup:%' ORDER BY created_at DESC;
