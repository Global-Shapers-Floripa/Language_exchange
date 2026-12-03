-- Valida no banco as URLs que vêm do usuário (achado B1 da auditoria de
-- segurança de 2026-12-02):
--   - profile_contacts.weforum_link → https e domínio weforum.org (vira link
--     clicável no /admin);
--   - profiles.photo_url → só a URL pública do bucket profile-photos;
--   - sessions.session_photo_url → só a URL pública de session-proofs (ou do
--     bucket antigo session-photos, usado antes dele).
-- Antes, dava para gravar qualquer URL pela API: um "pixel" que registra o IP
-- de quem vê a foto, uma imagem que nunca passou pelo nosso Storage, ou um
-- link do WeForum apontando para outro site.
--
-- RODE ANTES a consulta supabase/queries/diagnostico_urls_b1.sql.
--
-- Por que esta migration ARRUMA os dados antes e se RECUSA a rodar se sobrar
-- algo fora da regra: um CHECK "NOT VALID" só deixa de conferir as linhas
-- antigas na criação — mas qualquer UPDATE posterior numa linha antiga fora
-- da regra falha, mesmo que não mexa na URL (ex.: aprovar a pessoa, trocar o
-- idioma). Então não pode sobrar nenhuma linha inválida.
--
-- O que ela arruma sozinha:
--   - texto vazio ("") ou só espaços → NULL (a tela de perfil salvava "" quando
--     o campo ficava em branco; para o site, "" e NULL são iguais: "sem foto" /
--     "sem link");
--   - WeForum sem "https://", com "http://" ou com espaços → https://...
-- Qualquer outro valor fora da regra → a migration para com um erro listando
-- quantos são, e nada muda.
--
-- O site já valida o WeForum no cadastro e no perfil, e grava NULL em vez de
-- "" (mesma branch).
--
-- Aplicar à mão no SQL Editor do Supabase (NÃO usar `supabase db push`).
-- Idempotente e tudo numa transação. A conferência no final é só leitura.
-- Para desfazer: supabase/rollbacks/20261209120000_url_checks_desfazer.sql

BEGIN;


-- =========================================================
-- PASSO 1: trava — só segue se tudo for "arrumável"
-- =========================================================
DO $$
DECLARE
  v_weforum integer;
  v_photo integer;
  v_session integer;
BEGIN
  SELECT count(*) INTO v_weforum
  FROM public.profile_contacts
  WHERE btrim(coalesce(weforum_link, '')) <> ''
    AND NOT btrim(weforum_link) ~* '^(https?://)?([a-z0-9-]+\.)*weforum\.org(/[^\s"''<>]*)?$';

  SELECT count(*) INTO v_photo
  FROM public.profiles
  WHERE btrim(coalesce(photo_url, '')) <> ''
    AND NOT photo_url ~ '^https://ndiadfadpicgppzvlynk\.supabase\.co/storage/v1/object/public/profile-photos/[^\s"''<>]+$';

  SELECT count(*) INTO v_session
  FROM public.sessions
  WHERE btrim(coalesce(session_photo_url, '')) <> ''
    AND NOT session_photo_url ~ '^https://ndiadfadpicgppzvlynk\.supabase\.co/storage/v1/object/public/(session-proofs|session-photos)/[^\s"''<>]+$';

  IF v_weforum + v_photo + v_session > 0 THEN
    RAISE EXCEPTION 'Valores fora da regra que a migration não sabe arrumar: weforum_link=%, photo_url=%, session_photo_url=%. Nada foi alterado. Rode supabase/queries/diagnostico_urls_b1.sql e decida o que fazer com eles.',
      v_weforum, v_photo, v_session;
  END IF;
END;
$$;


-- =========================================================
-- PASSO 2: arrumar os dados
-- =========================================================
UPDATE public.profile_contacts
SET weforum_link = NULL
WHERE weforum_link IS NOT NULL AND btrim(weforum_link) = '';

UPDATE public.profile_contacts
SET weforum_link = 'https://' || regexp_replace(btrim(weforum_link), '^https?://', '', 'i')
WHERE weforum_link IS NOT NULL
  AND NOT weforum_link ~* '^https://([a-z0-9-]+\.)*weforum\.org(/[^\s"''<>]*)?$';

UPDATE public.profiles
SET photo_url = NULL
WHERE photo_url IS NOT NULL AND btrim(photo_url) = '';

UPDATE public.sessions
SET session_photo_url = NULL
WHERE session_photo_url IS NOT NULL AND btrim(session_photo_url) = '';


-- =========================================================
-- PASSO 3: CHECKs (NOT VALID + VALIDATE)
-- =========================================================
-- Criados como NOT VALID e validados logo em seguida: o VALIDATE confere as
-- linhas antigas com uma trava mais leve na tabela. Depois do PASSO 2 não
-- sobra nenhuma linha fora da regra, então o VALIDATE passa.
-- "" continua aceito (= sem foto / sem link) de propósito: o site antigo —
-- inclusive em aparelhos que ainda não clicaram em "Atualizar" — salva ""
-- ao gravar um perfil sem foto ou sem WeForum; sem isso, essas pessoas
-- passariam a ver erro ao salvar o perfil. O site novo já grava NULL.
ALTER TABLE public.profile_contacts
  DROP CONSTRAINT IF EXISTS profile_contacts_weforum_link_check;
ALTER TABLE public.profile_contacts
  ADD CONSTRAINT profile_contacts_weforum_link_check CHECK (
    weforum_link IS NULL OR weforum_link = ''
    OR (char_length(weforum_link) <= 500
        AND weforum_link ~* '^https://([a-z0-9-]+\.)*weforum\.org(/[^\s"''<>]*)?$')
  ) NOT VALID;
ALTER TABLE public.profile_contacts
  VALIDATE CONSTRAINT profile_contacts_weforum_link_check;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_photo_url_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_photo_url_check CHECK (
    photo_url IS NULL OR photo_url = ''
    OR (char_length(photo_url) <= 1000
        AND photo_url ~ '^https://ndiadfadpicgppzvlynk\.supabase\.co/storage/v1/object/public/profile-photos/[^\s"''<>]+$')
  ) NOT VALID;
ALTER TABLE public.profiles
  VALIDATE CONSTRAINT profiles_photo_url_check;

ALTER TABLE public.sessions
  DROP CONSTRAINT IF EXISTS sessions_session_photo_url_check;
ALTER TABLE public.sessions
  ADD CONSTRAINT sessions_session_photo_url_check CHECK (
    session_photo_url IS NULL OR session_photo_url = ''
    OR (char_length(session_photo_url) <= 1000
        AND session_photo_url ~ '^https://ndiadfadpicgppzvlynk\.supabase\.co/storage/v1/object/public/(session-proofs|session-photos)/[^\s"''<>]+$')
  ) NOT VALID;
ALTER TABLE public.sessions
  VALIDATE CONSTRAINT sessions_session_photo_url_check;

COMMIT;


-- =========================================================
-- CONFERÊNCIA (só leitura) — a coluna "ok" deve ser true em todas as linhas
-- =========================================================
SELECT verificacao, ok FROM (VALUES
  ('1. CHECK do WeForum existe e está validado',
    EXISTS (SELECT 1 FROM pg_constraint
            WHERE conname = 'profile_contacts_weforum_link_check'
              AND conrelid = 'public.profile_contacts'::regclass AND convalidated)),
  ('2. CHECK da foto de perfil existe e está validado',
    EXISTS (SELECT 1 FROM pg_constraint
            WHERE conname = 'profiles_photo_url_check'
              AND conrelid = 'public.profiles'::regclass AND convalidated)),
  ('3. CHECK da foto de sessão existe e está validado',
    EXISTS (SELECT 1 FROM pg_constraint
            WHERE conname = 'sessions_session_photo_url_check'
              AND conrelid = 'public.sessions'::regclass AND convalidated)),
  ('4. nenhum texto vazio sobrou nos 3 campos',
    NOT EXISTS (SELECT 1 FROM public.profile_contacts WHERE btrim(weforum_link) = '')
    AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE btrim(photo_url) = '')
    AND NOT EXISTS (SELECT 1 FROM public.sessions WHERE btrim(session_photo_url) = ''))
) AS v(verificacao, ok)
ORDER BY 1;
