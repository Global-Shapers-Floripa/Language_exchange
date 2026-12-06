-- Migração: corrige a recursão infinita nas policies de eventos (42P17)
--
-- O problema (20261220120000_events.sql): a policy de SELECT de events
-- consultava event_rsvps ("quem confirmou vê o cancelado") e as policies de
-- INSERT/DELETE de event_rsvps consultavam events ("evento aberto?"). Ao
-- montar as regras de event_rsvps, o Postgres entra em events, que manda
-- entrar de novo em event_rsvps — e ele recusa com "infinite recursion
-- detected in policy for relation event_rsvps", mesmo que a segunda volta
-- fosse por outra policy. Resultado: confirmar/desfazer presença dava erro
-- para todo mundo.
--
-- A correção: as consultas cruzadas saem das policies e vão para funções
-- pequenas SECURITY DEFINER (rodam com o dono das tabelas, que não passa pela
-- RLS — então não há segunda volta). As regras de negócio são EXATAMENTE as
-- mesmas de antes:
-- - event_has_my_rsvp(evento): a pessoa logada confirmou nesse evento? (usada
--   em events: cancelado continua visível para quem confirmou)
-- - event_is_open(evento): existe, não foi cancelado e não terminou (usada
--   para desfazer presença — como antes, sem exigir publicado)
-- - event_accepts_rsvp(evento, uid): aberto E (publicado OU uid é admin)
--   (usada para confirmar presença: rascunho só admin). Só responde pelo
--   próprio usuário logado (uid = auth.uid()); com outro uid devolve false,
--   para ninguém usar a função para descobrir quem é admin.
--
-- Cada função devolve só true/false, com search_path fixo, STABLE, e só
-- authenticated pode executar (anon/public revogados).
-- Nada muda em colunas, GRANTs, triggers, lembretes ou storage.
--
-- Aplicar à mão no SQL Editor DEPOIS de 20261220120000_events.sql (NUNCA com
-- `supabase db push`). Idempotente e numa transação.
-- Desfazer: supabase/rollbacks/20261220120200_events_rls_fix_desfazer.sql
-- Teste de brechas (rodar depois desta): supabase/queries/teste_brechas_eventos.sql

BEGIN;

-- =========================================================
-- PASSO 1: Funções auxiliares
-- =========================================================
CREATE OR REPLACE FUNCTION public.event_has_my_rsvp(p_event_id UUID)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.event_rsvps r
    WHERE r.event_id = p_event_id
      AND r.user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.event_is_open(p_event_id UUID)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.events e
    WHERE e.id = p_event_id
      AND e.cancelled_at IS NULL
      AND e.starts_at + make_interval(mins => e.duration_minutes) > now()
  );
$$;

CREATE OR REPLACE FUNCTION public.event_accepts_rsvp(p_event_id UUID, p_uid UUID)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_uid IS NOT NULL
    AND p_uid = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = p_event_id
        AND e.cancelled_at IS NULL
        AND e.starts_at + make_interval(mins => e.duration_minutes) > now()
        -- Rascunho: só admin confirma (para testar)
        AND (
          e.published_at IS NOT NULL
          OR EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = p_uid AND p.is_admin = true
          )
        )
    );
$$;

REVOKE EXECUTE ON FUNCTION public.event_has_my_rsvp(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.event_is_open(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.event_accepts_rsvp(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_has_my_rsvp(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.event_is_open(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.event_accepts_rsvp(UUID, UUID) TO authenticated;

-- =========================================================
-- PASSO 2: Policy de SELECT de events (sem consultar event_rsvps)
-- =========================================================
DROP POLICY IF EXISTS "Eventos: aprovados leem" ON public.events;
CREATE POLICY "Eventos: aprovados leem"
ON public.events FOR SELECT
TO authenticated
USING (
  (SELECT public.is_admin())
  OR (
    (SELECT public.is_approved_user())
    -- Rascunho: só admin
    AND published_at IS NOT NULL
    AND (
      cancelled_at IS NULL
      -- Quem tinha confirmado continua vendo o cancelado (aviso no sininho)
      OR public.event_has_my_rsvp(id)
    )
  )
);

-- =========================================================
-- PASSO 3: Policies de event_rsvps (sem consultar events)
-- =========================================================
-- SELECT continua igual (não consultava events); recriada só para deixar
-- todas as regras de event_rsvps num lugar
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
  AND public.event_accepts_rsvp(event_id, (SELECT auth.uid()))
);

DROP POLICY IF EXISTS "Confirmacoes: desfaco a minha presenca" ON public.event_rsvps;
CREATE POLICY "Confirmacoes: desfaco a minha presenca"
ON public.event_rsvps FOR DELETE
TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND public.event_is_open(event_id)
);

-- Sem UPDATE para o site (reminded_* só pela service role): nada muda —
-- os GRANTs de 20261220120000 continuam (SELECT, DELETE, INSERT de
-- event_id/user_id).

COMMIT;

-- =========================================================
-- VALIDAÇÃO (opcional)
-- =========================================================
--   SELECT policyname, cmd, qual, with_check FROM pg_policies
--   WHERE tablename IN ('events', 'event_rsvps') ORDER BY tablename, cmd;
--   SELECT proname, prosecdef FROM pg_proc
--   WHERE proname IN ('event_has_my_rsvp', 'event_is_open', 'event_accepts_rsvp');
