-- Migração: "Apagar conversa" só para mim (igual WhatsApp)
--
-- A pessoa apaga uma conversa e ela some SÓ para ela: a lista não mostra
-- mais a conversa e as mensagens anteriores deixam de aparecer (inclusive
-- ao reabrir pelo perfil/conexões). A outra pessoa continua vendo tudo e
-- não é avisada. Se chegar (ou for enviada) uma mensagem nova, a conversa
-- volta para a lista mostrando só o que veio DEPOIS do momento em que foi
-- apagada. Nenhuma mensagem é apagada de verdade — a limpeza dos 90 dias
-- continua igual.
--
-- Onde fica guardado: uma coluna nova, cleared_at, em chat_reads. Essa
-- tabela já tem exatamente uma linha por (pessoa, outra pessoa da conversa),
-- já tem RLS que só deixa cada um LER a própria linha e não tem nenhuma
-- policy de escrita (só funções SECURITY DEFINER gravam nela). Ou seja: já
-- é o lugar certo, sem tabela nova, e ninguém vê quando o outro apagou.
--
-- Por que esconder na POLICY (e não só na tela): com a policy de SELECT de
-- chat_messages filtrando "mensagens até cleared_at", tudo que lê mensagens
-- como o usuário segue a regra sozinho:
-- - a conversa aberta e o "carregar anteriores";
-- - get_chat_conversations (roda como o usuário): a conversa some da lista
--   e as não lidas apagadas não contam na bolinha nem no quadro do Início;
-- - o Realtime (também respeita a RLS).
-- O push não precisa de mudança: ele só sai para mensagem NOVA, que por
-- definição é posterior ao cleared_at.
-- Cartões de convite de call (kind = 'call_invite') são linhas de
-- chat_messages e seguem a mesma regra. O convite em si (call_invites) não
-- é tocado: continua valendo e aparece em Sessões.
--
-- Limpeza dos 90 dias: cleanup_old_chat_messages apaga linhas de
-- chat_reads sem uso há 90 dias (updated_at). Como apagar a conversa grava
-- updated_at = agora, quando a linha some todas as mensagens que ela
-- escondia já têm mais de 90 dias e também já foram apagadas — nada
-- "reaparece".
--
-- Aplicar à mão no SQL Editor (nunca com `supabase db push`). Desfazer:
-- supabase/rollbacks/20261212120000_chat_clear_conversation_desfazer.sql
-- Teste de brechas: supabase/queries/teste_brechas_apagar_conversa.sql

BEGIN;

-- =========================================================
-- PASSO 1: coluna cleared_at
-- =========================================================
-- NULL = nunca apagou. Mensagens com created_at <= cleared_at ficam
-- escondidas para quem apagou.
ALTER TABLE public.chat_reads
  ADD COLUMN IF NOT EXISTS cleared_at TIMESTAMPTZ;


-- =========================================================
-- PASSO 2: policy de leitura de chat_messages
-- =========================================================
-- Mesma regra de antes (só as duas pessoas, só logados) + "não é uma
-- mensagem que EU apaguei". A subconsulta lê só a MINHA linha de chat_reads
-- (a RLS dela já garante isso), pela chave primária.
DROP POLICY IF EXISTS "Participantes veem suas mensagens" ON public.chat_messages;
CREATE POLICY "Participantes veem suas mensagens"
ON public.chat_messages FOR SELECT
TO authenticated
USING (
  ((SELECT auth.uid()) = sender_id OR (SELECT auth.uid()) = recipient_id)
  AND NOT EXISTS (
    SELECT 1 FROM public.chat_reads r
    WHERE r.user_id = (SELECT auth.uid())
      AND r.partner_id = CASE
        WHEN chat_messages.sender_id = (SELECT auth.uid()) THEN chat_messages.recipient_id
        ELSE chat_messages.sender_id
      END
      AND r.cleared_at IS NOT NULL
      AND chat_messages.created_at <= r.cleared_at
  )
);


-- =========================================================
-- PASSO 3: função clear_chat_conversation(outra pessoa)
-- =========================================================
-- Grava cleared_at = agora (relógio do servidor) na MINHA linha da
-- conversa. Também marca como lida (não sobra bolinha). Não mexe em
-- active_until (o "estou com a conversa aberta" segue o próprio ritmo).
-- Sempre auth.uid() como dona da linha: não há como apagar pelo outro.
-- Devolve o cleared_at gravado.
CREATE OR REPLACE FUNCTION public.clear_chat_conversation(p_partner_id UUID)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cleared_at TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não autenticado' USING ERRCODE = '42501';
  END IF;

  IF p_partner_id IS NULL OR p_partner_id = auth.uid() THEN
    RAISE EXCEPTION 'Conversa inválida' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.chat_reads (user_id, partner_id, last_read_at, cleared_at, updated_at)
  VALUES (auth.uid(), p_partner_id, now(), now(), now())
  ON CONFLICT (user_id, partner_id) DO UPDATE
  SET last_read_at = EXCLUDED.last_read_at,
      cleared_at = EXCLUDED.cleared_at,
      updated_at = EXCLUDED.updated_at
  RETURNING cleared_at INTO v_cleared_at;

  RETURN v_cleared_at;
END;
$$;

-- Supabase dá EXECUTE direto para anon em toda função nova: tirar dos dois
REVOKE ALL ON FUNCTION public.clear_chat_conversation(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_chat_conversation(UUID) TO authenticated;

COMMIT;


-- =========================================================
-- Validação manual (opcional, só leitura)
-- =========================================================
-- Deve mostrar a coluna:
--   SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'chat_reads' AND column_name = 'cleared_at';
-- Deve mostrar a policy nova (com cleared_at no qual) e roles {authenticated}:
--   SELECT policyname, roles, qual FROM pg_policies
--   WHERE tablename = 'chat_messages' AND cmd = 'SELECT';
-- Deve dar false / true:
--   SELECT has_function_privilege('anon', 'public.clear_chat_conversation(uuid)', 'EXECUTE'),
--          has_function_privilege('authenticated', 'public.clear_chat_conversation(uuid)', 'EXECUTE');
