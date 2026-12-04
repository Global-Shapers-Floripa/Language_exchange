-- Migração: editar uma sessão já registrada
--
-- Até aqui o trigger sessions_guard_client_write (migration
-- 20261208120000_approved_only_reads_and_session_guard.sql) só deixava o
-- site pedir para tornar pública e, numa sessão 'publica', só voltar para
-- 'privada' — não havia edição. Agora quem REGISTROU a sessão pode editar:
-- data, duração, idiomas, descrição (notes), foto (trocar ou remover) e se
-- quer pública ou privada. O parceiro NÃO pode ser trocado.
--
-- Quem pode: só o dono. Isso já vem da policy de UPDATE "Usuários podem
-- atualizar suas próprias sessões" (USING auth.uid() = user_id): o UPDATE
-- do parceiro (ou de qualquer outra pessoa) simplesmente não acha a linha.
-- O trigger confere de novo, por garantia.
--
-- Novas regras de UPDATE feito pelo site/API (current_user = 'authenticated'):
--   - dono aprovado (já era assim);
--   - só mudam date, duration, languages, notes, session_photo_url e status
--     (updated_at também, se alguém mandar). user_id, partner_id, id e
--     created_at ficam como estão — inclusive numa sessão privada (antes dava
--     para trocar o parceiro de uma privada; o site nunca usou isso);
--   - status novo: 'privada' ou 'pendente_aprovacao' sempre podem (sair da
--     Comunidade na hora / pedir aprovação). 'publica' continua só pela RPC
--     approve_public_session (decisão do parceiro), com uma exceção: numa
--     sessão que JÁ É 'publica', o status pode ficar 'publica' enquanto nada
--     visível muda;
--   - sessão 'publica' em que data, duração, idiomas, descrição ou foto
--     mudaram e que continuaria 'publica': o PRÓPRIO TRIGGER troca o status
--     para 'pendente_aprovacao'. Ela sai da Comunidade até o parceiro aprovar
--     de novo — não depende do site mandar o status certo.
-- INSERT não muda (privada/pendente_aprovacao, conexão aceita, dono aprovado).
--
-- Curtidas: session_reactions não é tocada. Enquanto a sessão está
-- aguardando, só dono e parceiro a enxergam (e as curtidas dela); quando o
-- parceiro aprovar de novo, as mesmas curtidas voltam a aparecer.
--
-- Fotos: nada muda no Storage — as policies de session-proofs
-- (20261206120000_security_advisor_fixes.sql) já deixam o dono subir e
-- apagar os próprios arquivos (sessions/session_<id>_...). O site sobe a foto
-- nova com o mesmo padrão de nome e, depois de salvar, apaga a antiga.
-- O CHECK de URL (20261209120000_url_checks.sql) continua valendo.
--
-- Aplicar à mão no SQL Editor (NÃO usar `supabase db push`). Idempotente e
-- numa transação. Desfazer (volta a versão de 20261208120000):
-- supabase/rollbacks/20261213120100_session_edit_desfazer.sql
-- Teste de brechas: supabase/queries/teste_brechas_nao_pratiquei_editar.sql

BEGIN;

CREATE OR REPLACE FUNCTION public.sessions_guard_client_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  -- Colunas que o dono pode editar (o resto tem que ficar igual)
  v_editable CONSTANT text[] := ARRAY[
    'date', 'duration', 'languages', 'notes', 'session_photo_url', 'status', 'updated_at'
  ];
  v_content_changed boolean;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Só contas aprovadas podem registrar ou alterar sessões.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS NULL OR NEW.status NOT IN ('privada', 'pendente_aprovacao') THEN
      RAISE EXCEPTION 'Sessão nova só pode ser privada ou aguardar aprovação do parceiro.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.partner_id = NEW.user_id THEN
      RAISE EXCEPTION 'O parceiro da sessão não pode ser você mesma.'
        USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.connection_requests cr
      WHERE cr.status = 'aceito'
        AND (
          (cr.sender_id = NEW.user_id AND cr.receiver_id = NEW.partner_id)
          OR (cr.sender_id = NEW.partner_id AND cr.receiver_id = NEW.user_id)
        )
    ) THEN
      RAISE EXCEPTION 'Só dá para registrar sessão com uma conexão aceita.'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  END IF;

  -- ===== UPDATE =====
  -- A policy de UPDATE já limita ao dono; isto é só uma segunda trava
  IF OLD.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Só quem registrou a sessão pode editá-la.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Não é permitido mudar o dono da sessão.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.partner_id IS DISTINCT FROM OLD.partner_id THEN
    RAISE EXCEPTION 'O parceiro da sessão não pode ser trocado.'
      USING ERRCODE = '42501';
  END IF;

  IF (to_jsonb(NEW) - v_editable) IS DISTINCT FROM (to_jsonb(OLD) - v_editable) THEN
    RAISE EXCEPTION 'Só dá para editar data, duração, idiomas, descrição, foto e visibilidade.'
      USING ERRCODE = '42501';
  END IF;

  -- O que aparece na Comunidade mudou?
  v_content_changed :=
    (to_jsonb(NEW) - 'status' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at');

  IF NEW.status = 'publica' THEN
    IF OLD.status IS DISTINCT FROM 'publica' THEN
      RAISE EXCEPTION 'Tornar a sessão pública é decisão do parceiro.'
        USING ERRCODE = '42501';
    END IF;

    -- Pública editada: volta a aguardar o parceiro (forçado aqui, não no site)
    IF v_content_changed THEN
      NEW.status := 'pendente_aprovacao';
    END IF;

    RETURN NEW;
  END IF;

  -- 'pendente' é o status antigo (antes de SESSIONS_PUBLIC_VISIBILITY.sql),
  -- que se comporta como 'privada' e pode continuar como está
  IF NEW.status IS DISTINCT FROM OLD.status
     AND coalesce(NEW.status, '') NOT IN ('privada', 'pendente_aprovacao') THEN
    RAISE EXCEPTION 'Mudança de status não permitida (% → %).', OLD.status, NEW.status
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sessions_guard_client_write() FROM PUBLIC, anon, authenticated;

-- O trigger já existe (20261208120000); recriado só para garantir
DROP TRIGGER IF EXISTS sessions_guard_client_write ON public.sessions;
CREATE TRIGGER sessions_guard_client_write
  BEFORE INSERT OR UPDATE ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION public.sessions_guard_client_write();

COMMIT;


-- =========================================================
-- CONFERÊNCIA (só leitura) — a coluna "ok" deve ser true em todas as linhas
-- =========================================================
SELECT verificacao, ok FROM (VALUES
  ('1. trigger sessions_guard_client_write ligado',
    EXISTS (SELECT 1 FROM pg_trigger
            WHERE tgname = 'sessions_guard_client_write'
              AND tgrelid = 'public.sessions'::regclass AND tgenabled <> 'D')),
  ('2. função é a versão nova (com edição)',
    EXISTS (SELECT 1 FROM pg_proc
            WHERE oid = to_regprocedure('public.sessions_guard_client_write()')
              AND prosrc LIKE '%v_content_changed%')),
  ('3. policy de UPDATE continua só para o dono e só authenticated',
    EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'sessions'
              AND cmd = 'UPDATE'
              AND roles::text[] = ARRAY['authenticated']
              AND qual LIKE '%auth.uid() = user_id%')),
  ('4. nenhuma outra policy de UPDATE em sessions',
    (SELECT count(*) FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'sessions' AND cmd IN ('UPDATE', 'ALL')) = 1)
) AS v(verificacao, ok)
ORDER BY 1;
