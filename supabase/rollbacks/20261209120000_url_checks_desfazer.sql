-- DESFAZ a migration 20261209120000_url_checks.sql
--
-- Remove os 3 CHECKs de URL. Os dados arrumados pela migration NÃO voltam
-- ao que eram: "" virou NULL (o site trata os dois igual: sem foto / sem
-- link) e links do WeForum ganharam "https://" — nenhuma das duas mudanças
-- precisa ser desfeita para o site funcionar.
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

ALTER TABLE public.profile_contacts DROP CONSTRAINT IF EXISTS profile_contacts_weforum_link_check;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_photo_url_check;
ALTER TABLE public.sessions DROP CONSTRAINT IF EXISTS sessions_session_photo_url_check;

COMMIT;

-- Conferência (só leitura): deve ser true
SELECT NOT EXISTS (
  SELECT 1 FROM pg_constraint
  WHERE conname IN ('profile_contacts_weforum_link_check',
                    'profiles_photo_url_check',
                    'sessions_session_photo_url_check')
) AS ok_checks_removidos;
