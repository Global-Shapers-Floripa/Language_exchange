-- DESFAZ a migration 20261221120000_notify_admins_pending_signup.sql
--
-- Remove o trigger que avisa os admins quando alguém confirma o e-mail e
-- fica aguardando aprovação, e a função dele. Nada mais muda: os cadastros
-- continuam sendo criados e aprovados como antes, só sem o aviso.
-- (As chaves 'pending_signup:<id>' em push_dedup podem ficar; não atrapalham.)
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

DROP TRIGGER IF EXISTS on_auth_user_email_confirmed_notify_admins ON auth.users;
DROP FUNCTION IF EXISTS public.notify_admins_pending_signup();

COMMIT;
