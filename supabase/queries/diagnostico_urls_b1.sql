-- DIAGNÓSTICO (só leitura) — rodar ANTES da migration 20261209120000_url_checks.sql
--
-- Separa os valores atuais de profile_contacts.weforum_link,
-- profiles.photo_url e sessions.session_photo_url em categorias, com
-- quantos registros e até 3 exemplos (cortados em 80 caracteres) de cada.
--
-- Como ler:
--   "ok"           → já passa na regra nova
--   "vazio"        → texto vazio ou só espaços; a migration troca por NULL
--                    (a tela de perfil salvava "" quando o campo ficava em branco)
--   "corrigível"   → a migration arruma sozinha (WeForum sem "https://" ou
--                    com "http://")
--   qualquer outra → a migration se RECUSA a rodar enquanto existir alguma;
--                    me mande o resultado para decidirmos o que fazer
--
-- A Q14 da auditoria contava "vazio" como fora do esperado, por isso os
-- números dela (79 WeForum, 34 fotos) devem ser quase todos "vazio".

WITH classificado AS (
  SELECT
    'weforum_link' AS campo,
    CASE
      WHEN weforum_link IS NULL THEN '0. nulo'
      WHEN btrim(weforum_link) = '' THEN '1. vazio'
      WHEN weforum_link ~* '^https://([a-z0-9-]+\.)*weforum\.org(/[^\s"''<>]*)?$'
        THEN '2. ok'
      WHEN btrim(weforum_link) ~* '^(https?://)?([a-z0-9-]+\.)*weforum\.org(/[^\s"''<>]*)?$'
        THEN '3. corrigível (sem https://, http:// ou espaços)'
      WHEN weforum_link ~* 'weforum' THEN '4. menciona weforum, mas formato estranho'
      WHEN weforum_link ~* '^https?://' THEN '5. link de outro site'
      ELSE '6. texto que não é link'
    END AS categoria,
    weforum_link AS valor
  FROM public.profile_contacts

  UNION ALL

  SELECT
    'photo_url',
    CASE
      WHEN photo_url IS NULL THEN '0. nulo'
      WHEN btrim(photo_url) = '' THEN '1. vazio'
      WHEN photo_url ~ '^https://ndiadfadpicgppzvlynk\.supabase\.co/storage/v1/object/public/profile-photos/[^\s"''<>]+$'
        THEN '2. ok'
      WHEN photo_url LIKE 'https://ndiadfadpicgppzvlynk.supabase.co/storage/%'
        THEN '4. nosso Storage, mas outro bucket/caminho'
      WHEN photo_url ~* '^https?://' THEN '5. link de outro site'
      ELSE '6. texto que não é link'
    END,
    photo_url
  FROM public.profiles

  UNION ALL

  SELECT
    'session_photo_url',
    CASE
      WHEN session_photo_url IS NULL THEN '0. nulo'
      WHEN btrim(session_photo_url) = '' THEN '1. vazio'
      WHEN session_photo_url ~ '^https://ndiadfadpicgppzvlynk\.supabase\.co/storage/v1/object/public/(session-proofs|session-photos)/[^\s"''<>]+$'
        THEN '2. ok'
      WHEN session_photo_url LIKE 'https://ndiadfadpicgppzvlynk.supabase.co/storage/%'
        THEN '4. nosso Storage, mas outro bucket/caminho'
      WHEN session_photo_url ~* '^https?://' THEN '5. link de outro site'
      ELSE '6. texto que não é link'
    END,
    session_photo_url
  FROM public.sessions
)
SELECT
  campo,
  categoria,
  count(*) AS registros,
  (array_agg(left(valor, 80) ORDER BY valor) FILTER (WHERE valor IS NOT NULL))[1:3] AS exemplos
FROM classificado
GROUP BY campo, categoria
ORDER BY campo, categoria;
