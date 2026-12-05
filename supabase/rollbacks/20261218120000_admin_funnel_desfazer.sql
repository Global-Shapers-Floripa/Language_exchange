-- DESFAZ a migration 20261218120000_admin_funnel.sql
--
-- - Remove admin_funnel_people, admin_funnel_stats, admin_funnel_flags,
--   touch_last_seen() (sem parâmetro) e a tabela user_last_seen;
-- - recria profiles.last_seen_at (vazia) e touch_last_seen(integer) como
--   estavam (20260911100100/20260911100200 da branch
--   feature/email-scheduling-foundation, com as permissões de
--   20261206120000_security_advisor_fixes.sql).
--
-- Efeito: todo o histórico de último acesso gravado desde a migration se
-- perde. Depois de rodar isto, a aba Funil do Admin dá erro e o site loga um
-- erro no console ao chamar touch_last_seen() (a chamada sem parâmetro
-- passa a cair no touch_last_seen(integer) recriado, que grava em
-- profiles.last_seen_at — voltar também o front, ou não fazer o merge).
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

DROP FUNCTION IF EXISTS public.admin_funnel_people(text, timestamptz);
DROP FUNCTION IF EXISTS public.admin_funnel_stats(timestamptz);
DROP FUNCTION IF EXISTS public.admin_funnel_flags(timestamptz);
DROP FUNCTION IF EXISTS public.touch_last_seen();
DROP TABLE IF EXISTS public.user_last_seen;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
REVOKE UPDATE (last_seen_at) ON public.profiles FROM authenticated;

CREATE OR REPLACE FUNCTION public.touch_last_seen(p_threshold_hours integer DEFAULT 12)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.profiles
  SET last_seen_at = now()
  WHERE id = auth.uid()
    AND (last_seen_at IS NULL OR last_seen_at < now() - make_interval(hours => p_threshold_hours));
END;
$$;

REVOKE EXECUTE ON FUNCTION public.touch_last_seen(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_last_seen(integer) TO authenticated, service_role;

COMMIT;
