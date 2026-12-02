-- Views de insígnias (e a contagem de curtidas) passam a rodar com as
-- permissões de QUEM CONSULTA (security_invoker = on), não do dono da view.
--
-- Contexto: no Postgres, uma view criada sem opção roda com as permissões
-- do dono (o usuário 'postgres' do Supabase), e por isso IGNORA a RLS das
-- tabelas que ela lê. O Advisor do Supabase marca isso como erro
-- ("Security Definer View", lint 0010). O comentário em
-- 20260721140000_add_session_reactions_table.sql dizia que o Postgres 15
-- já cria views com security_invoker por padrão — não é verdade: o padrão
-- continua sendo off, em qualquer versão.
--
-- Na prática o RESULTADO não muda: todas estas views filtram
-- status = 'publica' (ou leem session_reactions, de leitura pública), e a
-- policy de SELECT de 'sessions' (20260709193200_sessions_public_visibility)
-- já libera sessões públicas para qualquer pessoa. A diferença é que, se um
-- dia alguém tirar o filtro de status de uma view por engano, a RLS de
-- 'sessions' continua protegendo as sessões privadas.
--
-- Também serve como a "versão oficial" das 3 views da leva 2 de insígnias:
-- usa CREATE OR REPLACE, então funciona tanto se
-- 20260722090000_add_badge_wave2_views.sql já foi aplicado quanto se não
-- foi (nesse caso, cria as views aqui mesmo). O arquivo antigo não precisa
-- ser rodado.
--
-- Aplicar à mão no SQL Editor do Supabase (NÃO usar `supabase db push`).
-- Idempotente: só CREATE OR REPLACE VIEW, rodar duas vezes não muda nada.
-- Tudo dentro de uma transação: se qualquer view der erro, nenhuma muda.
--
-- Para desfazer (volta ao comportamento antigo, sem apagar nada):
--   ALTER VIEW public.<nome_da_view> SET (security_invoker = off);

BEGIN;


-- =========================================================
-- PASSO 1: Views da leva 2 (Praticante, Dedicação, Parceiro Fiel,
-- Quebra-Gelo) — mesmo corpo de 20260722090000, só com security_invoker
-- =========================================================
CREATE OR REPLACE VIEW public.badge_sessions_count_holders
WITH (security_invoker = on) AS
  SELECT user_id, COUNT(*)::int AS session_count
  FROM public.sessions
  WHERE status = 'publica'
  GROUP BY user_id;

CREATE OR REPLACE VIEW public.badge_hours_practiced_holders
WITH (security_invoker = on) AS
  SELECT user_id, SUM(duration)::int AS total_minutes
  FROM public.sessions
  WHERE status = 'publica'
  GROUP BY user_id;

CREATE OR REPLACE VIEW public.badge_partner_stats
WITH (security_invoker = on) AS
  WITH pairs AS (
    SELECT user_id AS person_id, partner_id AS other_id
    FROM public.sessions
    WHERE status = 'publica'
    UNION ALL
    SELECT partner_id AS person_id, user_id AS other_id
    FROM public.sessions
    WHERE status = 'publica'
  ),
  grouped AS (
    SELECT person_id, other_id, COUNT(*)::int AS pair_count
    FROM pairs
    GROUP BY person_id, other_id
  )
  SELECT
    person_id AS user_id,
    MAX(pair_count) AS max_partner_sessions,
    COUNT(DISTINCT other_id)::int AS distinct_partners_count
  FROM grouped
  GROUP BY person_id;


-- =========================================================
-- PASSO 2: Views que já estão no ar — mesmo corpo de antes, só com
-- security_invoker (o Advisor reclama delas pelo mesmo motivo)
-- =========================================================
-- Poliglota (20260721160000)
CREATE OR REPLACE VIEW public.badge_polyglot_holders
WITH (security_invoker = on) AS
  SELECT
    user_id,
    COUNT(DISTINCT trim(lang)) AS distinct_language_count
  FROM public.sessions,
       LATERAL unnest(string_to_array(languages, ',')) AS lang
  WHERE status = 'publica'
    AND languages IS NOT NULL
    AND languages <> ''
  GROUP BY user_id;

-- Photo Memory (20260721150000)
CREATE OR REPLACE VIEW public.badge_photo_memory_holders
WITH (security_invoker = on) AS
  SELECT DISTINCT user_id
  FROM public.sessions
  WHERE status = 'publica'
    AND session_photo_url IS NOT NULL
    AND session_photo_url <> '';

-- Curtidas (20260721140000)
CREATE OR REPLACE VIEW public.session_reaction_counts
WITH (security_invoker = on) AS
  SELECT session_id, count(*)::int AS like_count
  FROM public.session_reactions
  GROUP BY session_id;

COMMIT;


-- =========================================================
-- PASSO 3 (opcional) — Conferência pós-aplicação (só leitura)
-- =========================================================
-- 1. As 6 views existem e estão com security_invoker=on:
--
--   SELECT c.relname AS view, c.reloptions AS opcoes
--   FROM pg_class c
--   JOIN pg_namespace n ON n.oid = c.relnamespace
--   WHERE n.nspname = 'public'
--     AND c.relkind = 'v'
--     AND c.relname IN (
--       'badge_sessions_count_holders', 'badge_hours_practiced_holders',
--       'badge_partner_stats', 'badge_polyglot_holders',
--       'badge_photo_memory_holders', 'session_reaction_counts'
--     )
--   ORDER BY c.relname;
--
--   Esperado: 6 linhas, todas com {security_invoker=on}.
--
-- 2. Os números batem com a tabela 'sessions' (cada coluna "view" deve ser
--    igual à coluna "tabela" ao lado):
--
--   SELECT
--     (SELECT COALESCE(SUM(session_count), 0) FROM public.badge_sessions_count_holders) AS sessoes_view,
--     (SELECT COUNT(*) FROM public.sessions WHERE status = 'publica')                   AS sessoes_tabela,
--     (SELECT COALESCE(SUM(total_minutes), 0) FROM public.badge_hours_practiced_holders) AS minutos_view,
--     (SELECT COALESCE(SUM(duration), 0) FROM public.sessions WHERE status = 'publica')  AS minutos_tabela,
--     (SELECT COUNT(*) FROM public.badge_partner_stats)                                  AS pessoas_com_parceiro_view,
--     (SELECT COUNT(DISTINCT p) FROM public.sessions s,
--        LATERAL (VALUES (s.user_id), (s.partner_id)) AS v(p)
--      WHERE s.status = 'publica')                                                       AS pessoas_com_parceiro_tabela;
--
-- 3. Depois, no painel: Advisors → Security Advisor → "Rerun linter". Os
--    avisos "Security Definer View" destas 6 views devem sumir.
