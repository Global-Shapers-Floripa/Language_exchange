-- Migração: colar o link da call depois de confirmada
--
-- Uma call confirmada sem link mostra "Sem link ainda". Agora qualquer uma
-- das duas pessoas pode gravar o link (Meet, Jitsi, Zoom ou Teams) no cartão
-- da call — no chat ou em Sessões.
--
-- Por que uma função, e não uma policy de UPDATE: call_invites não tem
-- policy de UPDATE de propósito (ver 20261015120000_add_call_invites.sql) —
-- toda mudança passa por funções SECURITY DEFINER que conferem quem chama.
-- Uma policy de UPDATE liberaria a linha inteira (status, horário,
-- participantes); esta função só mexe em meeting_link.
--
-- Regras de set_call_meeting_link(convite, link):
-- - só as duas pessoas do convite (CL403);
-- - só call 'confirmado' que ainda não terminou (CL410);
-- - só enquanto não há link — quem chegar primeiro grava, o outro vê o
--   link e não sobrescreve (CL409);
-- - link: https://, até 500 caracteres, sem espaços/aspas/<>, e o domínio
--   tem que ser meet.google.com, meet.jit.si, zoom.us (ou subdomínio, ex:
--   us02web.zoom.us), teams.microsoft.com ou teams.live.com (CL422);
-- - a conexão precisa continuar aceita (42501, mesmo código do chat).
-- Códigos próprios (e não P0001 com texto) para o site reconhecer o motivo
-- pelo código — a lacuna de respond/cancel_call_invite, que dependem do
-- texto, não se repete aqui.
--
-- IMPORTANTE: NÃO mexe em updated_at. claim_due_call_reminders /
-- call_reminder_is_due usam "updated_at <= chosen_time - 90 min" para saber
-- se a call foi confirmada com antecedência; se salvar o link atualizasse
-- updated_at, um link colado perto da hora cancelaria o lembrete de 1 hora.
--
-- Realtime: call_invites já está na publicação supabase_realtime (migration
-- do chat), então o UPDATE chega ao vivo no chat das duas pessoas.
--
-- Aplicar à mão no SQL Editor. Desfazer:
-- supabase/rollbacks/20261211120000_call_meeting_link_desfazer.sql
-- Teste de brechas: supabase/queries/teste_brechas_link_call.sql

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

-- Supabase dá EXECUTE direto para anon em toda função nova — REVOKE de
-- PUBLIC sozinho não basta (ver CLAUDE.md, "Security baseline").
REVOKE EXECUTE ON FUNCTION public.set_call_meeting_link(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_call_meeting_link(UUID, TEXT) TO authenticated;

COMMIT;

-- Conferência (só leitura): as duas colunas devem ser true / false
SELECT
  has_function_privilege('authenticated', 'public.set_call_meeting_link(uuid, text)', 'EXECUTE') AS authenticated_executa,
  has_function_privilege('anon', 'public.set_call_meeting_link(uuid, text)', 'EXECUTE') AS anon_executa;
