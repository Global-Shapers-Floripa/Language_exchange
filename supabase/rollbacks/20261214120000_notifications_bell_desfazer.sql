-- DESFAZ a migration 20261214120000_notifications_bell.sql
--
-- - Remove a tabela notification_reads e a função mark_notifications_seen;
-- - remove connection_requests.accepted_at (+ trigger, função e índice);
-- - remove sessions.public_decision / public_decided_at (+ trigger, função,
--   CHECK e índice) e volta approve_public_session à versão de
--   20260709193200_sessions_public_visibility.sql.
--
-- Efeito: o "visto" do sininho de todo mundo é perdido, e as datas de
-- "pedido aceito" / "sessão decidida" gravadas desde a migration somem.
-- Depois de rodar isto, o sininho do site para de mostrar as novidades
-- (pendências continuam funcionando) e abrir o painel dá erro no console;
-- voltar também o front (ou não fazer o merge).
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

-- PASSO 3 (sessions)
CREATE OR REPLACE FUNCTION public.approve_public_session(
  p_session_id UUID,
  p_decision TEXT
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_decision NOT IN ('publica', 'privada') THEN
    RAISE EXCEPTION 'Decisão inválida';
  END IF;

  UPDATE public.sessions
  SET status = p_decision
  WHERE id = p_session_id
    AND partner_id = auth.uid()
    AND status = 'pendente_aprovacao';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sessão não encontrada ou você não tem permissão para decidir sobre ela';
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.approve_public_session(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_public_session(uuid, text) TO authenticated, service_role;

DROP TRIGGER IF EXISTS sessions_clear_public_decision ON public.sessions;
DROP FUNCTION IF EXISTS public.sessions_clear_public_decision();
DROP INDEX IF EXISTS public.sessions_user_public_decided_at_idx;
ALTER TABLE public.sessions DROP CONSTRAINT IF EXISTS sessions_public_decision_check;
ALTER TABLE public.sessions
  DROP COLUMN IF EXISTS public_decision,
  DROP COLUMN IF EXISTS public_decided_at;

-- PASSO 2 (connection_requests)
DROP TRIGGER IF EXISTS connection_requests_set_accepted_at ON public.connection_requests;
DROP FUNCTION IF EXISTS public.connection_requests_set_accepted_at();
DROP INDEX IF EXISTS public.connection_requests_sender_accepted_at_idx;
ALTER TABLE public.connection_requests DROP COLUMN IF EXISTS accepted_at;

-- PASSO 1 (visto)
DROP FUNCTION IF EXISTS public.mark_notifications_seen();
DROP TABLE IF EXISTS public.notification_reads;

COMMIT;

-- Conferência (só leitura): todas devem ser true
SELECT to_regclass('public.notification_reads') IS NULL AS ok_tabela_removida,
       to_regprocedure('public.mark_notifications_seen()') IS NULL AS ok_funcao_removida,
       NOT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public'
           AND ((table_name = 'connection_requests' AND column_name = 'accepted_at')
             OR (table_name = 'sessions' AND column_name IN ('public_decision', 'public_decided_at')))
       ) AS ok_colunas_removidas,
       pg_get_functiondef(to_regprocedure('public.approve_public_session(uuid, text)'))
         NOT LIKE '%public_decided_at%' AS ok_rpc_original;
