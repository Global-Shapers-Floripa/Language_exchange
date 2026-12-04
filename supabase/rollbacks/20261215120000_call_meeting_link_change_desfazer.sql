-- DESFAZ a migration 20261215120000_call_meeting_link_change.sql
--
-- Volta ao estado de 20261211120000_call_meeting_link.sql:
-- - set_call_meeting_link volta a recusar quando a call já tem link (CL409,
--   "o primeiro vale");
-- - a policy de INSERT volta a aceitar qualquer link (o CHECK da tabela
--   continua exigindo https:// e até 500 caracteres).
-- Links já trocados/gravados continuam como estão — não precisam ser
-- apagados.
--
-- Depois de rodar isto, o botão "Trocar link" do site passa a dar erro ao
-- salvar; voltar também o front (ou não fazer o merge).
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

CREATE OR REPLACE FUNCTION public.set_call_meeting_link(
  p_invite_id UUID,
  p_link TEXT
)
RETURNS public.call_invites
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invite public.call_invites;
  v_link TEXT := btrim(p_link);
BEGIN
  SELECT * INTO v_invite
  FROM public.call_invites
  WHERE id = p_invite_id
  FOR UPDATE;

  IF NOT FOUND
     OR auth.uid() IS NULL
     OR auth.uid() NOT IN (v_invite.sender_id, v_invite.receiver_id) THEN
    RAISE EXCEPTION 'Convite não encontrado ou você não tem permissão para alterá-lo'
      USING ERRCODE = 'CL403';
  END IF;

  IF v_invite.status <> 'confirmado'
     OR v_invite.chosen_time + make_interval(mins => v_invite.duration_minutes) <= now() THEN
    RAISE EXCEPTION 'Esta call não está mais confirmada ou já aconteceu'
      USING ERRCODE = 'CL410';
  END IF;

  IF nullif(btrim(v_invite.meeting_link), '') IS NOT NULL THEN
    RAISE EXCEPTION 'Esta call já tem um link'
      USING ERRCODE = 'CL409';
  END IF;

  IF v_link IS NULL
     OR char_length(v_link) > 500
     OR v_link !~* '^https://(meet\.google\.com|meet\.jit\.si|([a-z0-9-]+\.)*zoom\.us|teams\.microsoft\.com|teams\.live\.com)([/?#][^[:space:]<>"''\\]*)?$' THEN
    RAISE EXCEPTION 'Link inválido'
      USING ERRCODE = 'CL422';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.connection_requests cr
    WHERE cr.status = 'aceito'
      AND (
        (cr.sender_id = v_invite.sender_id AND cr.receiver_id = v_invite.receiver_id)
        OR (cr.sender_id = v_invite.receiver_id AND cr.receiver_id = v_invite.sender_id)
      )
  ) THEN
    RAISE EXCEPTION 'Vocês não estão mais conectados'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.call_invites
  SET meeting_link = v_link
  WHERE id = p_invite_id
  RETURNING * INTO v_invite;

  RETURN v_invite;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_call_meeting_link(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_call_meeting_link(UUID, TEXT) TO authenticated;

DROP POLICY IF EXISTS "Criar convite de call para conexao aceita" ON public.call_invites;

CREATE POLICY "Criar convite de call para conexao aceita"
ON public.call_invites FOR INSERT
TO authenticated
WITH CHECK (
  auth.uid() = sender_id
  AND status = 'pendente'
  AND chosen_time IS NULL
  AND cancelled_by IS NULL
  AND receiver_timezone IS NULL
  AND notified_status IS NULL
  AND now() < ALL (proposed_times)
  AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = sender_id AND is_approved = true
  )
  AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = receiver_id AND is_approved = true
  )
  AND EXISTS (
    SELECT 1 FROM public.connection_requests cr
    WHERE cr.status = 'aceito'
      AND (
        (cr.sender_id = call_invites.sender_id AND cr.receiver_id = call_invites.receiver_id)
        OR (cr.sender_id = call_invites.receiver_id AND cr.receiver_id = call_invites.sender_id)
      )
  )
);

COMMIT;

-- Conferência (só leitura): ok_funcao_antiga = true, policy_sem_regra_link = true
SELECT
  pg_get_functiondef('public.set_call_meeting_link(uuid, text)'::regprocedure) LIKE '%CL409%' AS ok_funcao_antiga,
  (SELECT with_check NOT LIKE '%meet%' FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'call_invites'
     AND policyname = 'Criar convite de call para conexao aceita') AS policy_sem_regra_link;
