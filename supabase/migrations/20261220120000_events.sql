-- Migração: EVENTOS (aba Eventos da Comunidade + aba Eventos do Admin)
--
-- O admin cria eventos online (Google Meet); quem é aprovado confirma
-- presença, vê quem vai e consulta os eventos passados (com foto). Sem
-- e-mail: os avisos são push (Edge Functions notify-event e event-reminders)
-- + sininho.
--
-- O sininho continua SEM tabela de notificações (igual ao resto dele): os
-- itens de evento são montados no front a partir destas tabelas:
-- - "Novo evento"       → events.created_at (últimos 14 dias)
-- - "Evento cancelado"  → events.cancelled_at (só quem tinha confirmado)
-- - "Mudou de horário"  → events.rescheduled_at (só quem tinha confirmado)
-- - "Amanhã / em 1 hora"→ event_rsvps.reminded_day_at / reminded_hour_at,
--   que a função event-reminders marca ao mandar o push.
--
-- O que esta migration cria:
-- 1. events: só admin escreve. RASCUNHO = published_at nulo: só admin vê.
--    Aprovados leem os publicados e não cancelados; quem tinha confirmado
--    também lê o cancelado (para o sininho avisar); admin lê tudo.
--    Trigger events_before_write: created_by/created_at/updated_at sempre do
--    servidor; publicar e cancelar não têm volta (e a hora é a do servidor);
--    mudar starts_at grava rescheduled_at.
--    Trigger events_reset_reminders: mudar starts_at zera os reminded_* de
--    quem confirmou (o lembrete sai de novo no horário novo).
-- 2. event_rsvps: cada pessoa aprovada confirma/desfaz só a PRÓPRIA linha, e
--    só enquanto o evento não foi cancelado nem terminou. Confirmar só em
--    evento publicado — admin pode confirmar em rascunho (para testar os
--    lembretes, que valem também para rascunho). Ninguém do site
--    escreve reminded_* (sem GRANT de coluna) nem UPDATE.
-- 3. Funções do lembrete (só service_role/postgres): event_reminders_due()
--    (o cron só chama a Edge Function se houver algo) e
--    claim_due_event_reminders() (marca e devolve, uma vez só por pessoa).
-- 4. Storage: bucket público event-images (mesmo padrão dos outros: a
--    imagem aparece pela URL pública; ninguém lista o bucket). Só admin
--    envia/troca/apaga, e só com os nomes covers/<uuid>.<ext> ou
--    photos/<uuid>.<ext>.
--
-- Aplicar à mão no SQL Editor (NUNCA com `supabase db push`). Idempotente e
-- numa transação. Depois: deploy de notify-event e event-reminders e só
-- então 20261220120100_schedule_event_reminders.sql.
-- Desfazer: supabase/rollbacks/20261220120000_events_desfazer.sql
-- Teste de brechas: supabase/queries/teste_brechas_eventos.sql

BEGIN;

-- =========================================================
-- PASSO 1: Tabela events
-- =========================================================
CREATE TABLE IF NOT EXISTS public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  starts_at TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER NOT NULL,
  -- Códigos de idioma, como sessions.languages / call_invites.languages
  languages TEXT[] NOT NULL DEFAULT '{}',
  meet_url TEXT NOT NULL,
  cover_path TEXT,
  photo_path TEXT,
  -- SET NULL: admin-delete-user apaga o profile antes do auth.users
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- NULL = rascunho (só admin vê; ninguém recebe "novo evento")
  published_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  -- Última troca de starts_at (só o trigger grava) — usado pelo sininho e
  -- pela proteção contra aviso repetido do notify-event
  rescheduled_at TIMESTAMPTZ,
  CONSTRAINT events_title_check
    CHECK (char_length(btrim(title)) BETWEEN 1 AND 120 AND char_length(title) <= 120),
  CONSTRAINT events_description_check
    CHECK (char_length(description) <= 1000),
  CONSTRAINT events_duration_check
    CHECK (duration_minutes BETWEEN 15 AND 480),
  CONSTRAINT events_languages_check
    CHECK (
      cardinality(languages) <= 10
      AND array_position(languages, NULL) IS NULL
      AND (cardinality(languages) = 0
           OR array_to_string(languages, ',') ~ '^[a-z]{2,3}(,[a-z]{2,3})*$')
    ),
  -- Só Google Meet: https://meet.google.com/<código>[...]
  CONSTRAINT events_meet_url_check
    CHECK (
      char_length(meet_url) <= 500
      AND meet_url ~ '^https://meet\.google\.com/[A-Za-z0-9_-]+([/?#][^[:space:]]*)?$'
    ),
  CONSTRAINT events_cover_path_check
    CHECK (cover_path IS NULL
           OR cover_path ~ '^covers/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'),
  CONSTRAINT events_photo_path_check
    CHECK (photo_path IS NULL
           OR photo_path ~ '^photos/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$')
);

CREATE INDEX IF NOT EXISTS events_starts_at_idx ON public.events (starts_at DESC);

-- =========================================================
-- PASSO 2: Tabela event_rsvps
-- =========================================================
CREATE TABLE IF NOT EXISTS public.event_rsvps (
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reminded_day_at TIMESTAMPTZ,
  reminded_hour_at TIMESTAMPTZ,
  PRIMARY KEY (event_id, user_id)
);

CREATE INDEX IF NOT EXISTS event_rsvps_user_idx ON public.event_rsvps (user_id);

-- =========================================================
-- PASSO 3: Triggers de events
-- =========================================================
CREATE OR REPLACE FUNCTION public.events_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := COALESCE(auth.uid(), NEW.created_by);
    NEW.created_at := now();
    NEW.updated_at := now();
    -- Evento nasce ativo e sem "mudou de horário"
    NEW.cancelled_at := NULL;
    NEW.rescheduled_at := NULL;
    -- Publicar já ao criar: a hora é a do servidor
    IF NEW.published_at IS NOT NULL THEN
      NEW.published_at := now();
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  NEW.id := OLD.id;
  NEW.created_by := OLD.created_by;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := now();

  -- Cancelar não tem volta, e a hora do cancelamento é a do servidor
  IF OLD.cancelled_at IS NOT NULL THEN
    NEW.cancelled_at := OLD.cancelled_at;
  ELSIF NEW.cancelled_at IS NOT NULL THEN
    NEW.cancelled_at := now();
  END IF;

  -- Publicar não tem volta (evento publicado não vira rascunho de novo)
  IF OLD.published_at IS NOT NULL THEN
    NEW.published_at := OLD.published_at;
  ELSIF NEW.published_at IS NOT NULL THEN
    NEW.published_at := now();
  END IF;

  IF NEW.starts_at IS DISTINCT FROM OLD.starts_at THEN
    NEW.rescheduled_at := now();
  ELSE
    NEW.rescheduled_at := OLD.rescheduled_at;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS events_before_write ON public.events;
CREATE TRIGGER events_before_write
BEFORE INSERT OR UPDATE ON public.events
FOR EACH ROW EXECUTE FUNCTION public.events_before_write();

-- Data/hora mudou: os lembretes saem de novo no horário novo. SECURITY
-- DEFINER porque o site não tem UPDATE em event_rsvps.
CREATE OR REPLACE FUNCTION public.events_reset_reminders()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.event_rsvps
  SET reminded_day_at = NULL, reminded_hour_at = NULL
  WHERE event_id = NEW.id;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.events_reset_reminders() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS events_reset_reminders ON public.events;
CREATE TRIGGER events_reset_reminders
AFTER UPDATE OF starts_at ON public.events
FOR EACH ROW
WHEN (NEW.starts_at IS DISTINCT FROM OLD.starts_at)
EXECUTE FUNCTION public.events_reset_reminders();

-- =========================================================
-- PASSO 4: RLS de events
-- =========================================================
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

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
      OR EXISTS (
        SELECT 1 FROM public.event_rsvps r
        WHERE r.event_id = events.id AND r.user_id = (SELECT auth.uid())
      )
    )
  )
);

DROP POLICY IF EXISTS "Eventos: admin cria" ON public.events;
CREATE POLICY "Eventos: admin cria"
ON public.events FOR INSERT
TO authenticated
WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Eventos: admin edita" ON public.events;
CREATE POLICY "Eventos: admin edita"
ON public.events FOR UPDATE
TO authenticated
USING ((SELECT public.is_admin()))
WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Eventos: admin apaga" ON public.events;
CREATE POLICY "Eventos: admin apaga"
ON public.events FOR DELETE
TO authenticated
USING ((SELECT public.is_admin()));

REVOKE ALL ON public.events FROM anon, authenticated;
GRANT SELECT, DELETE ON public.events TO authenticated;
-- Colunas que o formulário do Admin manda (o resto é do servidor)
GRANT INSERT (title, description, starts_at, duration_minutes, languages, meet_url, cover_path, photo_path, published_at)
  ON public.events TO authenticated;
GRANT UPDATE (title, description, starts_at, duration_minutes, languages, meet_url, cover_path, photo_path, published_at, cancelled_at)
  ON public.events TO authenticated;

-- =========================================================
-- PASSO 5: RLS de event_rsvps
-- =========================================================
ALTER TABLE public.event_rsvps ENABLE ROW LEVEL SECURITY;

-- Fotinhas e contagem: qualquer aprovado vê quem confirmou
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
      -- Rascunho: só admin confirma (para testar)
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

-- Sem UPDATE para o site; created_at e reminded_* ficam fora do INSERT
REVOKE ALL ON public.event_rsvps FROM anon, authenticated;
GRANT SELECT, DELETE ON public.event_rsvps TO authenticated;
GRANT INSERT (event_id, user_id) ON public.event_rsvps TO authenticated;

-- =========================================================
-- PASSO 6: Lembretes (24 h e 1 h antes) — só servidor
-- =========================================================
-- Regras (as duas funções usam as mesmas):
-- - 1 h: faltam ≤ 1 h, ainda não começou, reminded_hour_at nulo. Marca
--   também reminded_day_at — quem confirmou com menos de 1 h para começar
--   recebe só o de 1 h, nunca os dois.
-- - 24 h: faltam ≤ 24 h e > 1 h, reminded_day_at nulo.
-- Só pessoas aprovadas, só eventos não cancelados. Vale também para
-- rascunho (só admin confirma em rascunho — assim dá para testar sozinho).
CREATE OR REPLACE FUNCTION public.event_reminders_due()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.event_rsvps r
    JOIN public.events e ON e.id = r.event_id
    JOIN public.profiles p ON p.id = r.user_id
    WHERE e.cancelled_at IS NULL
      AND p.is_approved
      AND e.starts_at > now()
      AND (
        (r.reminded_hour_at IS NULL AND e.starts_at <= now() + interval '1 hour')
        OR (r.reminded_day_at IS NULL AND e.starts_at <= now() + interval '24 hours')
      )
  );
$$;

REVOKE EXECUTE ON FUNCTION public.event_reminders_due() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_reminders_due() TO service_role;

-- Marca e devolve, numa operação só, quem deve receber qual lembrete.
-- Duas chamadas ao mesmo tempo nunca devolvem a mesma linha (o UPDATE
-- trava cada uma; a segunda vê a coluna já preenchida).
CREATE OR REPLACE FUNCTION public.claim_due_event_reminders()
RETURNS TABLE (
  event_id UUID,
  user_id UUID,
  kind TEXT,
  title TEXT,
  starts_at TIMESTAMPTZ,
  duration_minutes INTEGER,
  timezone TEXT,
  preferred_language TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH hour_claimed AS (
    UPDATE public.event_rsvps r
    SET reminded_hour_at = now(),
        reminded_day_at = COALESCE(r.reminded_day_at, now())
    FROM public.events e, public.profiles p
    WHERE e.id = r.event_id
      AND p.id = r.user_id
      AND p.is_approved
      AND e.cancelled_at IS NULL
      AND e.starts_at > now()
      AND e.starts_at <= now() + interval '1 hour'
      AND r.reminded_hour_at IS NULL
    RETURNING r.event_id, r.user_id
  )
  SELECT h.event_id, h.user_id, 'hour'::text, e.title, e.starts_at, e.duration_minutes,
         p.timezone, p.preferred_language
  FROM hour_claimed h
  JOIN public.events e ON e.id = h.event_id
  JOIN public.profiles p ON p.id = h.user_id;

  RETURN QUERY
  WITH day_claimed AS (
    UPDATE public.event_rsvps r
    SET reminded_day_at = now()
    FROM public.events e, public.profiles p
    WHERE e.id = r.event_id
      AND p.id = r.user_id
      AND p.is_approved
      AND e.cancelled_at IS NULL
      AND e.starts_at > now() + interval '1 hour'
      AND e.starts_at <= now() + interval '24 hours'
      AND r.reminded_day_at IS NULL
    RETURNING r.event_id, r.user_id
  )
  SELECT d.event_id, d.user_id, 'day'::text, e.title, e.starts_at, e.duration_minutes,
         p.timezone, p.preferred_language
  FROM day_claimed d
  JOIN public.events e ON e.id = d.event_id
  JOIN public.profiles p ON p.id = d.user_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_due_event_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_event_reminders() TO service_role;

-- =========================================================
-- PASSO 7: Storage — bucket event-images
-- =========================================================
-- Público (como profile-photos/session-proofs): a capa e a foto aparecem
-- pela URL pública, que passa por cima das policies abaixo. As policies só
-- valem para listar/enviar/trocar/apagar pela API — e aí, só admin.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('event-images', 'event-images', true, 5242880,
        ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- SELECT também é exigido pelo Storage para apagar e para o upsert
DROP POLICY IF EXISTS "Imagens de evento: admin le" ON storage.objects;
CREATE POLICY "Imagens de evento: admin le"
ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'event-images' AND (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Imagens de evento: admin envia" ON storage.objects;
CREATE POLICY "Imagens de evento: admin envia"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'event-images'
  AND (SELECT public.is_admin())
  AND name ~ '^(covers|photos)/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'
);

DROP POLICY IF EXISTS "Imagens de evento: admin troca" ON storage.objects;
CREATE POLICY "Imagens de evento: admin troca"
ON storage.objects FOR UPDATE TO authenticated
USING (bucket_id = 'event-images' AND (SELECT public.is_admin()))
WITH CHECK (
  bucket_id = 'event-images'
  AND (SELECT public.is_admin())
  AND name ~ '^(covers|photos)/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'
);

DROP POLICY IF EXISTS "Imagens de evento: admin apaga" ON storage.objects;
CREATE POLICY "Imagens de evento: admin apaga"
ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'event-images' AND (SELECT public.is_admin()));

COMMIT;

-- =========================================================
-- VALIDAÇÃO (opcional, rodar depois)
-- =========================================================
--   SELECT tablename, policyname, cmd, roles FROM pg_policies
--   WHERE tablename IN ('events', 'event_rsvps')
--      OR (schemaname = 'storage' AND policyname LIKE 'Imagens de evento%');
--   SELECT id, public, file_size_limit FROM storage.buckets WHERE id = 'event-images';
