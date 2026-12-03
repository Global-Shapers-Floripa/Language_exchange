-- Prepara o banco para ligar "Confirm email" no Supabase Auth e resolve o
-- item M4 da auditoria de segurança (e-mail de contato autodeclarado).
--
-- POR QUE: com a confirmação de e-mail ligada, o supabase.auth.signUp() não
-- devolve sessão — e hoje é o navegador, já logado, que cria a linha de
-- 'profiles' e de 'profile_contacts' logo depois do cadastro (SignUp.jsx).
-- Sem sessão esses INSERTs param na RLS e a conta nasceria sem perfil.
-- Além disso, profile_contacts.email era digitado (e editável) pela própria
-- pessoa e era para ele que iam todos os e-mails da plataforma — dava para
-- apontar nossos e-mails para o endereço de outra pessoa, ou se apresentar
-- às conexões com um e-mail que não é seu.
--
-- O que esta migration faz:
--   PASSO 1 — gatilho em auth.users cria profiles + profile_contacts a
--             partir dos dados que o cadastro manda (user_metadata).
--   PASSO 2 — profile_contacts.email passa a ser SEMPRE uma cópia do e-mail
--             de login (auth.users.email): gatilho que força o valor,
--             gatilho que sincroniza quando o login muda, backup + correção
--             de quem estava diferente.
--   PASSO 3 — approve_profile recusa conta com e-mail não confirmado.
--   PASSO 4 — admin_unconfirmed_email_ids(): o Admin marca "e-mail não
--             confirmado" nos pendentes.
--   PASSO 5 — copia profiles.preferred_language para o user_metadata (os
--             templates de e-mail do Supabase Auth escolhem o idioma por ele).
--
-- Ordem: aplicar ANTES do merge do front novo (o SignUp.jsx novo não cria
-- mais o perfil — depende do PASSO 1). O site antigo continua funcionando
-- com esta migration aplicada enquanto "Confirm email" estiver desligado.
--
-- Aplicar à mão no SQL Editor do Supabase (NÃO usar `supabase db push`).
-- Idempotente (pode colar de novo) e tudo numa transação: se qualquer passo
-- der erro, nada muda. A conferência no final é só leitura.
-- Teste de brechas: supabase/queries/teste_brechas_confirmar_email.sql
-- Para desfazer: supabase/rollbacks/20261210120000_confirm_email_and_login_contact_email_desfazer.sql

BEGIN;


-- =========================================================
-- PASSO 1: cadastro cria o perfil (gatilho em auth.users)
-- =========================================================
-- O SignUp.jsx novo manda em options.data: full_name, hub, weforum_link e
-- preferred_language. Esses dados são controlados por quem chama a API
-- (dá para mandar qualquer coisa), então:
--   - só as colunas seguras são lidas; is_admin/is_approved nos metadados
--     são ignorados e o perfil nasce SEMPRE is_admin = false, is_approved =
--     false (o gatilho profiles_force_safe_insert não pega aqui, porque
--     auth.uid() é NULL dentro do cadastro — por isso os valores explícitos);
--   - só texto é aceito, sem caracteres de controle, com tamanho cortado;
--     idioma fora de pt/en/es vira 'en'; link do WeForum fora da regra do
--     CHECK vira NULL;
--   - NUNCA dá erro: um erro aqui derrubaria o cadastro inteiro com a
--     mensagem genérica "Database error saving new user". Se algo inesperado
--     falhar, fica só um WARNING no log e a conta nasce sem perfil (a Q2 de
--     supabase/queries/confirmar_email_diagnostico.sql encontra esses casos).
--
-- TRAVA DE TRANSIÇÃO: só roda quando os metadados têm 'full_name', que só
-- o site novo manda. O site antigo (ainda em cache em alguns aparelhos até
-- a pessoa clicar em "Atualizar") continua criando o perfil sozinho, sem
-- conflito. Contas criadas pelo painel (Add user) também não ganham perfil
-- automático — igual a hoje.
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_meta jsonb := NEW.raw_user_meta_data;
  v_name text;
  v_hub text;
  v_lang text;
  v_link text;
BEGIN
  IF v_meta IS NULL OR jsonb_typeof(v_meta) <> 'object' OR NOT (v_meta ? 'full_name') THEN
    RETURN NEW;
  END IF;

  BEGIN
    IF jsonb_typeof(v_meta->'full_name') = 'string' THEN
      v_name := NULLIF(left(btrim(regexp_replace(v_meta->>'full_name', '[[:cntrl:]]', '', 'g')), 120), '');
    END IF;

    IF jsonb_typeof(v_meta->'hub') = 'string' THEN
      v_hub := NULLIF(left(btrim(regexp_replace(v_meta->>'hub', '[[:cntrl:]]', '', 'g')), 100), '');
    END IF;

    v_lang := CASE
      WHEN jsonb_typeof(v_meta->'preferred_language') = 'string'
       AND lower(v_meta->>'preferred_language') IN ('pt', 'en', 'es')
        THEN lower(v_meta->>'preferred_language')
      ELSE 'en'
    END;

    -- Mesma regra do CHECK profile_contacts_weforum_link_check (migration
    -- 20261209120000) e de src/utils/weforumLink.js
    IF jsonb_typeof(v_meta->'weforum_link') = 'string' THEN
      v_link := btrim(v_meta->>'weforum_link');
      IF NOT (char_length(v_link) <= 500
              AND v_link ~* '^https://([a-z0-9-]+\.)*(weforum|globalshapers)\.org(/[^\s"''<>]*)?$') THEN
        v_link := NULL;
      END IF;
    END IF;

    INSERT INTO public.profiles (id, full_name, hub, preferred_language, is_approved, is_admin)
    VALUES (NEW.id, v_name, v_hub, v_lang, false, false)
    ON CONFLICT (id) DO NOTHING;

    -- O e-mail é preenchido pelo gatilho do PASSO 2 (sempre o de login)
    BEGIN
      INSERT INTO public.profile_contacts (user_id, email, weforum_link)
      VALUES (NEW.id, NEW.email, v_link)
      ON CONFLICT (user_id) DO NOTHING;
    EXCEPTION WHEN check_violation THEN
      INSERT INTO public.profile_contacts (user_id, email, weforum_link)
      VALUES (NEW.id, NEW.email, NULL)
      ON CONFLICT (user_id) DO NOTHING;
    END;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'handle_new_auth_user: perfil não criado para % (% - %)', NEW.id, SQLSTATE, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created_profile ON auth.users;
CREATE TRIGGER on_auth_user_created_profile
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();


-- =========================================================
-- PASSO 2: profile_contacts.email = e-mail de login, sempre
-- =========================================================
-- 2a. Gatilho que FORÇA o valor em todo INSERT/UPDATE, venha de onde vier.
-- Escolhido em vez de REVOKE da coluna porque o site antigo (em cache)
-- ainda manda 'email' no upsert do Perfil: com REVOKE, salvar o perfil
-- daria "permission denied" até a pessoa atualizar o site; com o gatilho,
-- o valor mandado é simplesmente ignorado. Também vale para o SQL Editor e
-- a service role — não existe mais e-mail de contato diferente do de login.
CREATE OR REPLACE FUNCTION public.profile_contacts_force_login_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.email := (SELECT u.email FROM auth.users u WHERE u.id = NEW.user_id);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.profile_contacts_force_login_email() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profile_contacts_force_login_email ON public.profile_contacts;
CREATE TRIGGER profile_contacts_force_login_email
  BEFORE INSERT OR UPDATE ON public.profile_contacts
  FOR EACH ROW EXECUTE FUNCTION public.profile_contacts_force_login_email();

-- 2b. Quando o e-mail de login muda (ex.: a equipe troca pelo painel), a
-- cópia acompanha. Nunca dá erro: não pode travar uma troca de e-mail no
-- Auth.
CREATE OR REPLACE FUNCTION public.sync_contact_email_from_auth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    BEGIN
      UPDATE public.profile_contacts SET email = NEW.email WHERE user_id = NEW.id;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'sync_contact_email_from_auth: falhou para % (% - %)', NEW.id, SQLSTATE, SQLERRM;
    END;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_contact_email_from_auth() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_email_changed ON auth.users;
CREATE TRIGGER on_auth_user_email_changed
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.sync_contact_email_from_auth();

-- 2c. Backup de quem tinha e-mail de contato diferente do de login (Q3:
-- 1 pessoa). RLS ligada e sem políticas = só o SQL Editor/service role lê.
-- ON CONFLICT DO NOTHING: rodar de novo não sobrescreve o backup original.
CREATE TABLE IF NOT EXISTS public.backup_contact_email_20261203 (
  user_id uuid PRIMARY KEY,
  contact_email text,
  login_email text,
  backed_up_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.backup_contact_email_20261203 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.backup_contact_email_20261203 FROM anon, authenticated;

INSERT INTO public.backup_contact_email_20261203 (user_id, contact_email, login_email)
SELECT pc.user_id, pc.email, u.email
FROM public.profile_contacts pc
JOIN auth.users u ON u.id = pc.user_id
WHERE pc.email IS DISTINCT FROM u.email
ON CONFLICT (user_id) DO NOTHING;

-- 2d. Todo mundo passa a ter o e-mail de login como contato (o gatilho 2a
-- já força o valor; o SET deixa a intenção explícita).
UPDATE public.profile_contacts pc
SET email = u.email
FROM auth.users u
WHERE u.id = pc.user_id
  AND pc.email IS DISTINCT FROM u.email;


-- =========================================================
-- PASSO 3: approve_profile recusa e-mail não confirmado
-- =========================================================
-- Base = versão que está em PRODUÇÃO (migration 20260911100000 da branch
-- feature/email-scheduling-foundation: grava approved_at e só mexe em
-- is_approved = false), não a de 20260704120000 que está na main.
-- Única mudança: a checagem de e-mail confirmado, com o código próprio
-- EMNC1 — o Admin.jsx reconhece por ele e mostra a mensagem traduzida.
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

  IF EXISTS (
    SELECT 1
    FROM auth.users
    WHERE id = target_id
      AND email_confirmed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Esta conta ainda não confirmou o e-mail. Ela só pode ser aprovada depois de clicar no link de confirmação.'
      USING ERRCODE = 'EMNC1';
  END IF;

  UPDATE public.profiles
  SET is_approved = true,
      approved_at = now()
  WHERE id = target_id
    AND is_approved = false;
END;
$$;

-- Mesmos GRANTs de 20261206120000_security_advisor_fixes.sql
REVOKE EXECUTE ON FUNCTION public.approve_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_profile(uuid) TO authenticated, service_role;


-- =========================================================
-- PASSO 4: lista de pendentes sem e-mail confirmado (Admin)
-- =========================================================
-- O site não enxerga auth.users; esta função devolve só os ids, e só para
-- admin. Qualquer outra pessoa recebe erro.
CREATE OR REPLACE FUNCTION public.admin_unconfirmed_email_ids()
RETURNS SETOF uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true
  ) THEN
    RAISE EXCEPTION 'Apenas admins' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT p.id
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE p.is_approved = false
    AND u.email_confirmed_at IS NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_unconfirmed_email_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_unconfirmed_email_ids() TO authenticated;


-- =========================================================
-- PASSO 5: idioma no user_metadata (templates de e-mail do Auth)
-- =========================================================
-- Os templates do Supabase Auth (confirmar cadastro, redefinir senha)
-- escolhem o idioma por {{ .Data.preferred_language }}, que é o
-- user_metadata. Contas antigas não têm esse campo; esta cópia é feita uma
-- vez — daqui pra frente o SignUp.jsx manda no cadastro e
-- savePreferredLanguage() atualiza junto com profiles.
UPDATE auth.users u
SET raw_user_meta_data = COALESCE(u.raw_user_meta_data, '{}'::jsonb)
  || jsonb_build_object('preferred_language', p.preferred_language)
FROM public.profiles p
WHERE p.id = u.id
  AND p.preferred_language IS NOT NULL
  AND (u.raw_user_meta_data->>'preferred_language') IS DISTINCT FROM p.preferred_language;

COMMIT;


-- =========================================================
-- CONFERÊNCIA (só leitura)
-- =========================================================
-- 1. Gatilhos novos: 2 em auth.users + 1 em profile_contacts
SELECT tgrelid::regclass AS tabela, tgname
FROM pg_trigger
WHERE tgname IN ('on_auth_user_created_profile', 'on_auth_user_email_changed',
                 'profile_contacts_force_login_email');

-- 2. Deve dar 0: ninguém com e-mail de contato diferente do de login
SELECT count(*) AS contato_diferente_do_login
FROM public.profile_contacts pc
JOIN auth.users u ON u.id = pc.user_id
WHERE pc.email IS DISTINCT FROM u.email;

-- 3. Backup (esperado: 1 linha, a pessoa da Q3)
SELECT count(*) AS linhas_no_backup FROM public.backup_contact_email_20261203;

-- 4. Deve dar 0: contas com perfil sem idioma no user_metadata
SELECT count(*) AS sem_idioma_no_metadata
FROM auth.users u
JOIN public.profiles p ON p.id = u.id
WHERE (u.raw_user_meta_data->>'preferred_language') IS DISTINCT FROM p.preferred_language;

-- 5. Quem pode executar as funções novas (anon/authenticated devem ser
--    false em todas, exceto authenticated em admin_unconfirmed_email_ids,
--    que confere is_admin por dentro)
SELECT p.proname,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('handle_new_auth_user', 'profile_contacts_force_login_email',
                    'sync_contact_email_from_auth', 'admin_unconfirmed_email_ids',
                    'approve_profile');
