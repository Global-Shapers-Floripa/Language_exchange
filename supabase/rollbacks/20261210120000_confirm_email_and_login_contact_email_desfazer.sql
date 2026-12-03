-- DESFAZ a migration 20261210120000_confirm_email_and_login_contact_email.sql
--
-- ATENÇÃO antes de rodar:
--   1. DESLIGUE "Confirm email" no painel primeiro (Authentication →
--      Providers → Email). Sem o gatilho de cadastro, contas novas só ganham
--      perfil se o próprio site criar — e isso só funciona com sessão.
--   2. O SignUp.jsx novo NÃO cria mais o perfil (depende do gatilho). Volte
--      o front para a versão anterior (revert do merge) junto com este
--      script, senão cadastros novos ficam sem perfil.
--
-- O que volta:
--   - remove os 3 gatilhos e as 4 funções novas;
--   - approve_profile volta à versão de produção anterior (sem a checagem
--     de e-mail confirmado);
--   - o e-mail de contato de quem estava no backup volta ao valor antigo.
-- O que fica:
--   - a tabela backup_contact_email_20261203 (apague à mão quando tiver
--     certeza: DROP TABLE public.backup_contact_email_20261203;);
--   - preferred_language no user_metadata (inofensivo; só os templates leem).
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

DROP TRIGGER IF EXISTS on_auth_user_created_profile ON auth.users;
DROP TRIGGER IF EXISTS on_auth_user_email_changed ON auth.users;
DROP TRIGGER IF EXISTS profile_contacts_force_login_email ON public.profile_contacts;

DROP FUNCTION IF EXISTS public.handle_new_auth_user();
DROP FUNCTION IF EXISTS public.sync_contact_email_from_auth();
DROP FUNCTION IF EXISTS public.profile_contacts_force_login_email();
DROP FUNCTION IF EXISTS public.admin_unconfirmed_email_ids();

-- Versão de produção anterior (migration 20260911100000 + GRANTs de
-- 20261206120000_security_advisor_fixes.sql)
CREATE OR REPLACE FUNCTION public.approve_profile(target_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND is_admin = true
  ) THEN
    RAISE EXCEPTION 'Apenas admins podem aprovar usuários';
  END IF;

  UPDATE public.profiles
  SET is_approved = true,
      approved_at = now()
  WHERE id = target_id
    AND is_approved = false;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.approve_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_profile(uuid) TO authenticated, service_role;

-- Restaura o e-mail de contato (o gatilho que forçava o valor já saiu acima)
UPDATE public.profile_contacts pc
SET email = b.contact_email
FROM public.backup_contact_email_20261203 b
WHERE b.user_id = pc.user_id;

COMMIT;

-- Conferência: deve listar 0 gatilhos
SELECT tgrelid::regclass AS tabela, tgname
FROM pg_trigger
WHERE tgname IN ('on_auth_user_created_profile', 'on_auth_user_email_changed',
                 'profile_contacts_force_login_email');
