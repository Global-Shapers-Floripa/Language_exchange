-- Migração: trocar o link da call + mesma regra de link ao propor horário
--
-- 1) set_call_meeting_link deixa de recusar quando a call já tem link: agora
--    QUALQUER uma das duas pessoas pode trocar o link enquanto a call estiver
--    confirmada e ainda não tiver terminado (antes: "o primeiro vale",
--    CL409). O resto é igual a 20261211120000_call_meeting_link.sql:
--    - só as duas pessoas do convite (CL403);
--    - só call 'confirmado' que ainda não terminou (CL410);
--    - link: https://, até 500 caracteres, Meet/Jitsi/Zoom/Teams (CL422);
--    - a conexão precisa continuar aceita (42501).
--    Se as duas trocarem quase ao mesmo tempo, vale a última (FOR UPDATE
--    só garante que uma espera a outra).
--
--    IMPORTANTE: continua NÃO mexendo em updated_at — o lembrete de 1 hora
--    (call_reminder_is_due / claim_due_call_reminders) usa
--    "updated_at <= chosen_time - 90 min"; trocar o link perto da hora não
--    pode cancelar o lembrete.
--
-- 2) Policy de INSERT de call_invites ("Propor horário"): o link opcional,
--    que aceitava qualquer https://, passa a seguir a mesma regra (NULL ou
--    Meet/Jitsi/Zoom/Teams, até 500). É só a policy de INSERT, então
--    convites antigos com outros links continuam valendo (o CHECK da tabela
--    não muda). A policy é recriada igual à original + TO authenticated
--    (20261206120000_security_advisor_fixes.sql) + a regra do link.
--
-- Mesma regra de src/utils/meetingLink.js (manter as três iguais: o front,
-- a função e a policy).
--
-- Realtime: call_invites já está na publicação supabase_realtime, então o
-- link novo chega ao vivo no chat das duas pessoas.
--
-- Aplicar à mão no SQL Editor. Desfazer:
-- supabase/rollbacks/20261215120000_call_meeting_link_change_desfazer.sql
-- Teste de brechas: supabase/queries/teste_brechas_trocar_link_call.sql

BEGIN;

-- =========================================================
-- PASSO 1: set_call_meeting_link permite trocar o link
-- =========================================================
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

  -- Mesma regra de src/utils/meetingLink.js (manter as duas iguais)
  IF v_link IS NULL
     OR char_length(v_link) > 500
     OR v_link !~* '^https://(meet\.google\.com|meet\.jit\.si|([a-z0-9-]+\.)*zoom\.us|teams\.microsoft\.com|teams\.live\.com)([/?#][^[:space:]<>"''\\]*)?$' THEN
    RAISE EXCEPTION 'Link inválido'
      USING ERRCODE = 'CL422';
  END IF;

  -- A conexão pode ter sido desfeita depois que a call foi confirmada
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

  -- Só meeting_link. updated_at fica como está (ver comentário no topo).
  UPDATE public.call_invites
  SET meeting_link = v_link
  WHERE id = p_invite_id
  RETURNING * INTO v_invite;

  RETURN v_invite;
END;
$$;

-- CREATE OR REPLACE mantém as permissões, mas repetir não custa
REVOKE EXECUTE ON FUNCTION public.set_call_meeting_link(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_call_meeting_link(UUID, TEXT) TO authenticated;


-- =========================================================
-- PASSO 2: "Propor horário" só aceita link de videochamada conhecido
-- =========================================================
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
  -- Mesma regra de set_call_meeting_link e src/utils/meetingLink.js
  AND (
    meeting_link IS NULL
    OR (
      char_length(meeting_link) <= 500
      AND meeting_link ~* '^https://(meet\.google\.com|meet\.jit\.si|([a-z0-9-]+\.)*zoom\.us|teams\.microsoft\.com|teams\.live\.com)([/?#][^[:space:]<>"''\\]*)?$'
    )
  )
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

-- Conferência (só leitura):
-- authenticated_executa = true, anon_executa = false,
-- policy_so_logados = {authenticated}, policy_tem_regra_link = true
SELECT
  has_function_privilege('authenticated', 'public.set_call_meeting_link(uuid, text)', 'EXECUTE') AS authenticated_executa,
  has_function_privilege('anon', 'public.set_call_meeting_link(uuid, text)', 'EXECUTE') AS anon_executa,
  (SELECT roles::text FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'call_invites'
     AND policyname = 'Criar convite de call para conexao aceita') AS policy_so_logados,
  (SELECT with_check LIKE '%meet%' FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'call_invites'
     AND policyname = 'Criar convite de call para conexao aceita') AS policy_tem_regra_link;
