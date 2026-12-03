-- DIAGNÓSTICO (só leitura) — rodar ANTES da migration 20261209120000_url_checks.sql
--
-- Separa os valores atuais de profile_contacts.weforum_link,
-- profiles.photo_url e sessions.session_photo_url em categorias, com
-- quantos registros e até 3 exemplos (cortados em 80 caracteres) de cada.
--
-- Como ler (o que a migration faz com cada categoria):
--   "0. nulo" / "2. ok" → nada, já passa na regra
--   "1. vazio"          → vira NULL (a tela de perfil salvava "" quando o
--                          campo ficava em branco)
--   "3. corrigível"     → a migration arruma sozinha (link do perfil sem
--                          "https://", com "http://" ou com espaços)
--   "4. vai para o backup e vira NULL" → só no link do perfil: não é de
--                          weforum.org nem de globalshapers.org; o valor
--                          antigo fica guardado em backup_weforum_link_20261203
--   "5./6." (só fotos)  → a migration se RECUSA a rodar enquanto existir
--                          alguma; me mande o resultado
--
-- Link do perfil aceito: https e domínio (ou subdomínio) de weforum.org ou
-- globalshapers.org — ex.: https://my.weforum.org/...,
-- https://www.globalshapers.org/member-details/...

WITH classificado AS (
  SELECT
    'weforum_link' AS campo,
    CASE
      WHEN weforum_link IS NULL THEN '0. nulo'
      WHEN btrim(weforum_link) = '' THEN '1. vazio'
      WHEN weforum_link ~* '^https://([a-z0-9-]+\.)*(weforum|globalshapers)\.org(/[^\s"''<>]*)?$'
        THEN '2. ok'
      WHEN btrim(weforum_link) ~* '^(https?://)?([a-z0-9-]+\.)*(weforum|globalshapers)\.org(/[^\s"''<>]*)?$'
        THEN '3. corrigível (sem https://, http:// ou espaços)'
      ELSE '4. vai para o backup e vira NULL'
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
        THEN '5. nosso Storage, mas outro bucket/caminho (trava a migration)'
      ELSE '6. outro site ou texto (trava a migration)'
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
        THEN '5. nosso Storage, mas outro bucket/caminho (trava a migration)'
      ELSE '6. outro site ou texto (trava a migration)'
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
