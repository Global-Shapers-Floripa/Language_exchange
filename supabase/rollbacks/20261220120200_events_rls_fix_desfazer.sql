-- DESFAZ a migration 20261220120200_events_rls_fix.sql
--
-- Volta as policies de events/event_rsvps para o texto original de
-- 20261220120000_events.sql (com as consultas cruzadas) e apaga as três
-- funções auxiliares.
--
-- ATENÇÃO: o texto original é justamente o que dá "infinite recursion
-- detected in policy for relation event_rsvps" (42P17) — depois de rodar
-- isto, confirmar/desfazer presença volta a dar erro. Só faz sentido se for
-- desfazer os eventos inteiros em seguida
-- (supabase/rollbacks/20261220120000_events_desfazer.sql).
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

DROP POLICY IF EXISTS "Eventos: aprovados leem" ON public.events;
CREATE POLICY "Eventos: aprovados leem"
ON public.events FOR SELECT
TO authenticated
USING (
  (SELECT public.is_admin())
  OR (
    (SELECT public.is_approved_user())
    AND published_at IS NOT NULL
    AND (
      cancelled_at IS NULL
      OR EXISTS (
        SELECT 1 FROM public.event_rsvps r
        WHERE r.event_id = events.id AND r.user_id = (SELECT auth.uid())
      )
    )
  )
);

DROP POLICY IF EXISTS "Confirmacoes: aprovados leem" ON public.event_rsvps;
CREATE POLICY "Confirmacoes: aprovados leem"
ON public.event_rsvps FOR SELECT
TO authenticated
USING ((SELECT public.is_approved_user()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Confirmacoes: confirmo a minha presenca" ON public.event_rsvps;
CREATE POLICY "Confirmacoes: confirmo a minha presenca"
ON public.event_rsvps FOR INSERT
TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND (SELECT public.is_approved_user())
  AND EXISTS (
    SELECT 1 FROM public.events e
    WHERE e.id = event_id
      AND e.cancelled_at IS NULL
      AND e.starts_at + make_interval(mins => e.duration_minutes) > now()
      AND (e.published_at IS NOT NULL OR (SELECT public.is_admin()))
  )
);

DROP POLICY IF EXISTS "Confirmacoes: desfaco a minha presenca" ON public.event_rsvps;
CREATE POLICY "Confirmacoes: desfaco a minha presenca"
ON public.event_rsvps FOR DELETE
TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.events e
    WHERE e.id = event_id
      AND e.cancelled_at IS NULL
      AND e.starts_at + make_interval(mins => e.duration_minutes) > now()
  )
);

DROP FUNCTION IF EXISTS public.event_accepts_rsvp(UUID, UUID);
DROP FUNCTION IF EXISTS public.event_is_open(UUID);
DROP FUNCTION IF EXISTS public.event_has_my_rsvp(UUID);

COMMIT;
