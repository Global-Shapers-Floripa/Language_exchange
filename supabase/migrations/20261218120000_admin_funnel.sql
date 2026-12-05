-- ABA "FUNIL" DO ADMIN + REGISTRO DE ÚLTIMO ACESSO
--
-- O que esta migration faz:
--   PASSO 1  remove o touch_last_seen(integer) antigo e a coluna
--            profiles.last_seen_at (vieram da branch
--            feature/email-scheduling-foundation, aplicada em produção mas
--            nunca usada pelo site). profiles é lida por todo aprovado, então
--            o último acesso de cada pessoa ficaria visível para todo mundo.
--   PASSO 2  tabela user_last_seen (só admin lê) + touch_last_seen() novo
--            (sem parâmetro, grava no máximo 1x a cada 12 h, só aprovados).
--   PASSO 3  admin_funnel_flags(p_since): função INTERNA (ninguém do site
--            chama) com uma linha por pessoa e as 9 etapas do funil. As duas
--            funções de admin abaixo leem dela, para a regra existir num
--            lugar só.
--   PASSO 4  admin_funnel_stats(p_since): números da aba (JSON).
--   PASSO 5  admin_funnel_people(p_step, p_since): quem parou em uma etapa.
--
-- ANTES de aplicar, conferir no SQL Editor (os 3 têm que vir vazios / 0,
-- tirando o próprio touch_last_seen na 2ª consulta):
--   SELECT count(*) FROM public.profiles WHERE last_seen_at IS NOT NULL;
--   SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--   WHERE n.nspname = 'public' AND p.prosrc ILIKE '%last_seen%';
--   SELECT jobid, jobname, command FROM cron.job WHERE command ILIKE '%last_seen%';
--
-- Depende de profiles.approved_at (também da branch de régua, já em
-- produção). Desfazer: supabase/rollbacks/20261218120000_admin_funnel_desfazer.sql
-- Teste de brechas: supabase/queries/teste_brechas_funil.sql
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

-- =========================================================
-- PASSO 1: sai o last_seen antigo (em profiles)
-- =========================================================
DROP FUNCTION IF EXISTS public.touch_last_seen(integer);
ALTER TABLE public.profiles DROP COLUMN IF EXISTS last_seen_at;


-- =========================================================
-- PASSO 2: user_last_seen + touch_last_seen()
-- =========================================================
-- Tabela própria (fora de profiles) para o último acesso não ficar visível
-- a outros membros. Uma linha por pessoa.
CREATE TABLE IF NOT EXISTS public.user_last_seen (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_last_seen_last_seen_at_idx
  ON public.user_last_seen (last_seen_at);

ALTER TABLE public.user_last_seen ENABLE ROW LEVEL SECURITY;

-- Ninguém escreve direto: só via touch_last_seen() (SECURITY DEFINER).
-- SELECT liberado como privilégio, mas a policy só deixa admin ver linhas.
REVOKE ALL ON public.user_last_seen FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_last_seen TO authenticated;

DROP POLICY IF EXISTS "Admin le ultimo acesso" ON public.user_last_seen;
CREATE POLICY "Admin le ultimo acesso"
ON public.user_last_seen FOR SELECT
TO authenticated
USING ((SELECT public.is_admin()));

-- Marca "esteve aqui agora" para quem chama. Só aprovados. Só grava se o
-- registro anterior tiver mais de 12 h (o site também só chama 1x por dia
-- por aparelho; isto é a defesa caso o localStorage seja limpo).
CREATE OR REPLACE FUNCTION public.touch_last_seen()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_approved_user() THEN
    RETURN;
  END IF;

  INSERT INTO public.user_last_seen (user_id, last_seen_at)
  VALUES (auth.uid(), now())
  ON CONFLICT (user_id) DO UPDATE
    SET last_seen_at = now()
    WHERE public.user_last_seen.last_seen_at < now() - interval '12 hours';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.touch_last_seen() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_last_seen() TO authenticated;


-- =========================================================
-- PASSO 3: admin_funnel_flags (interna)
-- =========================================================
-- Uma linha por pessoa da "turma": contas em auth.users com perfil, fora do
-- hub E2E-TEST, cadastradas a partir de p_since (NULL = desde sempre).
-- Cada etapa é calculada de forma independente. Pedidos, conexões, calls e
-- sessões com uma conta E2E-TEST do outro lado não contam.
--
-- "Perfil completo" = MESMA regra do aviso "termine seu perfil" do
-- Dashboard/Parceiros (`!profile.speaks || !profile.learns` no front):
-- speaks e learns não nulos e não vazios. NÃO usa profiles.profile_complete.
--
-- SECURITY INVOKER de propósito e sem EXECUTE para ninguém do site: só as
-- funções de admin abaixo (que rodam como o dono) a chamam. Mesmo que
-- alguém ganhasse EXECUTE, rodaria com os próprios direitos e não leria
-- auth.users.
CREATE OR REPLACE FUNCTION public.admin_funnel_flags(p_since timestamptz)
RETURNS TABLE (
  id uuid,
  full_name text,
  hub text,
  signed_up_at timestamptz,
  approved_at timestamptz,
  confirmed boolean,
  approved boolean,
  profile_complete boolean,
  sent_request boolean,
  has_connection boolean,
  call_scheduled boolean,
  session_count integer
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH test_ids AS (
    SELECT tp.id FROM public.profiles tp WHERE tp.hub = 'E2E-TEST'
  )
  SELECT
    p.id,
    p.full_name::text,
    p.hub::text,
    u.created_at::timestamptz,
    p.approved_at::timestamptz,
    u.email_confirmed_at IS NOT NULL,
    COALESCE(p.is_approved, false),
    (p.speaks IS NOT NULL AND p.speaks <> '' AND p.learns IS NOT NULL AND p.learns <> ''),
    EXISTS (
      SELECT 1 FROM public.connection_requests r
      WHERE r.sender_id = p.id
        AND r.receiver_id NOT IN (SELECT t.id FROM test_ids t)
    ),
    EXISTS (
      SELECT 1 FROM public.connection_requests r
      WHERE r.status = 'aceito'
        AND (
          (r.sender_id = p.id AND r.receiver_id NOT IN (SELECT t.id FROM test_ids t))
          OR (r.receiver_id = p.id AND r.sender_id NOT IN (SELECT t.id FROM test_ids t))
        )
    ),
    EXISTS (
      SELECT 1 FROM public.call_invites c
      WHERE c.chosen_time IS NOT NULL
        AND (
          (c.sender_id = p.id AND c.receiver_id NOT IN (SELECT t.id FROM test_ids t))
          OR (c.receiver_id = p.id AND c.sender_id NOT IN (SELECT t.id FROM test_ids t))
        )
    ),
    (
      SELECT count(*)::integer FROM public.sessions s
      WHERE (s.user_id = p.id AND s.partner_id NOT IN (SELECT t.id FROM test_ids t))
         OR (s.partner_id = p.id AND s.user_id NOT IN (SELECT t.id FROM test_ids t))
    )
  FROM auth.users u
  JOIN public.profiles p ON p.id = u.id
  WHERE p.hub IS DISTINCT FROM 'E2E-TEST'
    AND (p_since IS NULL OR u.created_at >= p_since);
$$;

REVOKE EXECUTE ON FUNCTION public.admin_funnel_flags(timestamptz) FROM PUBLIC, anon, authenticated;


-- =========================================================
-- PASSO 4: admin_funnel_stats
-- =========================================================
-- JSON:
-- { steps: { signed_up, confirmed, approved, profile_complete, sent_request,
--            has_connection, call_scheduled, first_session, repeat_session },
--   requests: { sent, accepted, not_now, blocks, expired, waiting,
--               acceptance_rate },          -- pedidos CRIADOS no período
--   calls: { proposed, scheduled, became_session,
--            not_practiced_reasons: [{ reason, count }] },  -- calls criadas no período
--   activity: { active_7d, active_30d, retention_30d, retention_base,
--               tracking_since },           -- não depende do período
--   avg_sessions_per_practicer }            -- da turma
--
-- Taxas em % (0–100, 1 casa) ou null quando não há base.
-- "Bloqueios": pedido 'rejeitado' em que o destinatário bloqueou quem
-- enviou (connection_blocks só é gravada por decline_connection_request
-- junto com o 'rejeitado', e há no máximo 1 pedido por direção). O resto dos
-- 'rejeitado' é "Agora não". A taxa de aceite conta os dois juntos.
-- "Viraram sessão": call com horário escolhido que tem uma sessão entre as
-- duas pessoas (qualquer direção) até 1 dia antes/depois do horário (a data
-- da sessão é gravada com fuso e o site compara pelo dia local).
CREATE OR REPLACE FUNCTION public.admin_funnel_stats(p_since timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_steps jsonb;
  v_avg numeric;
  v_requests jsonb;
  v_calls jsonb;
  v_reasons jsonb;
  v_active_7d integer;
  v_active_30d integer;
  v_tracking_since timestamptz;
  v_ret_base integer;
  v_ret_active integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas admins' USING ERRCODE = '42501';
  END IF;

  -- Etapas + média de sessões
  SELECT
    jsonb_build_object(
      'signed_up',        count(*),
      'confirmed',        count(*) FILTER (WHERE f.confirmed),
      'approved',         count(*) FILTER (WHERE f.approved),
      'profile_complete', count(*) FILTER (WHERE f.profile_complete),
      'sent_request',     count(*) FILTER (WHERE f.sent_request),
      'has_connection',   count(*) FILTER (WHERE f.has_connection),
      'call_scheduled',   count(*) FILTER (WHERE f.call_scheduled),
      'first_session',    count(*) FILTER (WHERE f.session_count >= 1),
      'repeat_session',   count(*) FILTER (WHERE f.session_count >= 2)
    ),
    round(avg(f.session_count) FILTER (WHERE f.session_count >= 1), 1)
  INTO v_steps, v_avg
  FROM public.admin_funnel_flags(p_since) f;

  -- Pedidos de conexão criados no período
  WITH test_ids AS (
    SELECT tp.id FROM public.profiles tp WHERE tp.hub = 'E2E-TEST'
  ),
  reqs AS (
    SELECT
      r.status,
      EXISTS (
        SELECT 1 FROM public.connection_blocks b
        WHERE b.blocker_id = r.receiver_id AND b.blocked_id = r.sender_id
      ) AS blocked
    FROM public.connection_requests r
    WHERE (p_since IS NULL OR r.created_at >= p_since)
      AND r.sender_id NOT IN (SELECT t.id FROM test_ids t)
      AND r.receiver_id NOT IN (SELECT t.id FROM test_ids t)
  )
  SELECT jsonb_build_object(
    'sent',     count(*),
    'accepted', count(*) FILTER (WHERE status = 'aceito'),
    'not_now',  count(*) FILTER (WHERE status = 'rejeitado' AND NOT blocked),
    'blocks',   count(*) FILTER (WHERE status = 'rejeitado' AND blocked),
    'expired',  count(*) FILTER (WHERE status = 'expirado'),
    'waiting',  count(*) FILTER (WHERE status = 'pendente'),
    'acceptance_rate',
      CASE WHEN count(*) FILTER (WHERE status IN ('aceito', 'rejeitado', 'expirado')) > 0
        THEN round(
          100.0 * count(*) FILTER (WHERE status = 'aceito')
          / count(*) FILTER (WHERE status IN ('aceito', 'rejeitado', 'expirado')),
          1)
      END
  )
  INTO v_requests
  FROM reqs;

  -- Calls criadas no período
  WITH test_ids AS (
    SELECT tp.id FROM public.profiles tp WHERE tp.hub = 'E2E-TEST'
  ),
  calls AS (
    SELECT
      c.chosen_time,
      c.chosen_time IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.sessions s
        WHERE ((s.user_id = c.sender_id AND s.partner_id = c.receiver_id)
            OR (s.user_id = c.receiver_id AND s.partner_id = c.sender_id))
          AND s.date BETWEEN c.chosen_time - interval '1 day'
                         AND c.chosen_time + interval '1 day'
      ) AS became_session
    FROM public.call_invites c
    WHERE (p_since IS NULL OR c.created_at >= p_since)
      AND c.sender_id NOT IN (SELECT t.id FROM test_ids t)
      AND c.receiver_id NOT IN (SELECT t.id FROM test_ids t)
  )
  SELECT jsonb_build_object(
    'proposed',       count(*),
    'scheduled',      count(*) FILTER (WHERE chosen_time IS NOT NULL),
    'became_session', count(*) FILTER (WHERE became_session)
  )
  INTO v_calls
  FROM calls;

  -- Motivos do "Não pratiquei" das calls criadas no período
  SELECT COALESCE(
    jsonb_agg(jsonb_build_object('reason', x.reason, 'count', x.n)
              ORDER BY x.n DESC, x.reason),
    '[]'::jsonb)
  INTO v_reasons
  FROM (
    SELECT o.reason, count(*) AS n
    FROM public.call_outcomes o
    JOIN public.call_invites c ON c.id = o.call_id
    JOIN public.profiles ps ON ps.id = c.sender_id
    JOIN public.profiles pr ON pr.id = c.receiver_id
    WHERE (p_since IS NULL OR c.created_at >= p_since)
      AND ps.hub IS DISTINCT FROM 'E2E-TEST'
      AND pr.hub IS DISTINCT FROM 'E2E-TEST'
    GROUP BY o.reason
  ) x;

  v_calls := v_calls || jsonb_build_object('not_practiced_reasons', v_reasons);

  -- Atividade (não depende do período)
  SELECT
    count(*) FILTER (WHERE l.last_seen_at >= now() - interval '7 days'),
    count(*) FILTER (WHERE l.last_seen_at >= now() - interval '30 days')
  INTO v_active_7d, v_active_30d
  FROM public.user_last_seen l
  JOIN public.profiles p ON p.id = l.user_id
  WHERE p.hub IS DISTINCT FROM 'E2E-TEST';

  SELECT min(l.last_seen_at) INTO v_tracking_since FROM public.user_last_seen l;

  -- Retenção 30 dias: aprovadas há mais de 30 dias (approved_at; quem não
  -- tem, created_at) com acesso nos últimos 30 dias
  SELECT
    count(*),
    count(*) FILTER (WHERE l.last_seen_at >= now() - interval '30 days')
  INTO v_ret_base, v_ret_active
  FROM public.profiles p
  LEFT JOIN public.user_last_seen l ON l.user_id = p.id
  WHERE p.is_approved = true
    AND p.hub IS DISTINCT FROM 'E2E-TEST'
    AND COALESCE(p.approved_at, p.created_at) < now() - interval '30 days';

  RETURN jsonb_build_object(
    'steps', v_steps,
    'requests', v_requests,
    'calls', v_calls,
    'activity', jsonb_build_object(
      'active_7d', v_active_7d,
      'active_30d', v_active_30d,
      'retention_base', v_ret_base,
      'retention_30d',
        CASE WHEN v_ret_base > 0
          THEN round(100.0 * v_ret_active / v_ret_base, 1)
        END,
      'tracking_since', v_tracking_since
    ),
    'avg_sessions_per_practicer', v_avg
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_funnel_stats(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_funnel_stats(timestamptz) TO authenticated;


-- =========================================================
-- PASSO 5: admin_funnel_people
-- =========================================================
-- Quem chegou na etapa ANTERIOR a p_step mas não em p_step. Sem e-mail nem
-- telefone. Até 200 pessoas, das cadastradas mais recentemente para as
-- mais antigas. p_step desconhecido (ou 'signed_up', que não tem anterior)
-- dá erro 22023.
CREATE OR REPLACE FUNCTION public.admin_funnel_people(
  p_step text,
  p_since timestamptz DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  full_name text,
  hub text,
  signed_up_at timestamptz,
  approved_at timestamptz,
  last_seen_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas admins' USING ERRCODE = '42501';
  END IF;

  IF p_step IS NULL OR p_step NOT IN (
    'confirmed', 'approved', 'profile_complete', 'sent_request',
    'has_connection', 'call_scheduled', 'first_session', 'repeat_session'
  ) THEN
    RAISE EXCEPTION 'Etapa inválida: %', p_step USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT f.id, f.full_name, f.hub, f.signed_up_at, f.approved_at, l.last_seen_at
  FROM public.admin_funnel_flags(p_since) f
  LEFT JOIN public.user_last_seen l ON l.user_id = f.id
  WHERE CASE p_step
    WHEN 'confirmed'        THEN NOT f.confirmed
    WHEN 'approved'         THEN f.confirmed AND NOT f.approved
    WHEN 'profile_complete' THEN f.approved AND NOT f.profile_complete
    WHEN 'sent_request'     THEN f.profile_complete AND NOT f.sent_request
    WHEN 'has_connection'   THEN f.sent_request AND NOT f.has_connection
    WHEN 'call_scheduled'   THEN f.has_connection AND NOT f.call_scheduled
    WHEN 'first_session'    THEN f.call_scheduled AND f.session_count = 0
    WHEN 'repeat_session'   THEN f.session_count = 1
  END
  ORDER BY f.signed_up_at DESC
  LIMIT 200;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_funnel_people(text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_funnel_people(text, timestamptz) TO authenticated;

COMMIT;
