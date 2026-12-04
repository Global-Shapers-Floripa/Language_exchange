-- DESFAZ a migration 20261213120100_session_edit.sql
--
-- Volta o trigger sessions_guard_client_write para a versão de
-- 20261208120000_approved_only_reads_and_session_guard.sql (copiada abaixo,
-- sem mudanças): sem edição de sessão — numa sessão 'publica' só dá para
-- voltar a 'privada', e o parceiro pode ser trocado numa sessão privada.
--
-- Sessões que ficaram 'pendente_aprovacao' por causa de uma edição continuam
-- assim (o parceiro aprova/recusa normalmente). Fotos não são tocadas.
--
-- Depois de rodar isto, o botão "Editar" do site passa a dar erro ao salvar
-- (exceto em sessões privadas); voltar também o front (ou não fazer o merge).
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

CREATE OR REPLACE FUNCTION public.sessions_guard_client_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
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
  ELSE
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'Não é permitido mudar o dono da sessão.'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.status = 'publica' THEN
      -- Já aprovada pelo parceiro: só dá para voltar a ser privada
      IF coalesce(NEW.status, '') NOT IN ('publica', 'privada')
         OR (to_jsonb(NEW) - 'status' - 'updated_at')
            IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at') THEN
        RAISE EXCEPTION 'Sessão pública não pode ser editada; só voltar a ser privada.'
          USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status
       AND coalesce(NEW.status, '') NOT IN ('privada', 'pendente_aprovacao') THEN
      RAISE EXCEPTION 'Mudança de status não permitida (% → %). Tornar pública é decisão do parceiro.',
        OLD.status, NEW.status
        USING ERRCODE = '42501';
    END IF;

    IF NEW.partner_id IS NOT DISTINCT FROM OLD.partner_id THEN
      RETURN NEW;
    END IF;

    IF coalesce(OLD.status, '') NOT IN ('privada', 'pendente')
       OR coalesce(NEW.status, '') NOT IN ('privada', 'pendente') THEN
      RAISE EXCEPTION 'O parceiro só pode ser trocado numa sessão privada.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- INSERT, ou troca de parceiro numa sessão privada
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
END;
$$;

REVOKE ALL ON FUNCTION public.sessions_guard_client_write() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sessions_guard_client_write ON public.sessions;
CREATE TRIGGER sessions_guard_client_write
  BEFORE INSERT OR UPDATE ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION public.sessions_guard_client_write();

COMMIT;

-- Conferência (só leitura): deve ser true
SELECT EXISTS (
  SELECT 1 FROM pg_proc
  WHERE oid = to_regprocedure('public.sessions_guard_client_write()')
    AND prosrc NOT LIKE '%v_content_changed%'
) AS ok_versao_antiga;
