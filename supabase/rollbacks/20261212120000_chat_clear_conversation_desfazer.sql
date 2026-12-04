-- DESFAZ a migration 20261212120000_chat_clear_conversation.sql
--
-- - Volta a policy de leitura de chat_messages ao que era (as duas pessoas
--   da conversa veem tudo, só logados);
-- - remove a função clear_chat_conversation;
-- - remove a coluna chat_reads.cleared_at.
--
-- Efeito: conversas que alguém tinha apagado VOLTAM a aparecer para essa
-- pessoa, com todas as mensagens (elas nunca foram apagadas de verdade).
-- Depois de rodar isto, o botão "Apagar conversa" do site passa a dar
-- erro; voltar também o front (ou não fazer o merge).
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

DROP POLICY IF EXISTS "Participantes veem suas mensagens" ON public.chat_messages;
CREATE POLICY "Participantes veem suas mensagens"
ON public.chat_messages FOR SELECT
TO authenticated
USING (auth.uid() = sender_id OR auth.uid() = recipient_id);

DROP FUNCTION IF EXISTS public.clear_chat_conversation(UUID);

ALTER TABLE public.chat_reads DROP COLUMN IF EXISTS cleared_at;

COMMIT;

-- Conferência (só leitura): as três devem ser true
SELECT to_regprocedure('public.clear_chat_conversation(uuid)') IS NULL AS ok_funcao_removida,
       NOT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'chat_reads' AND column_name = 'cleared_at'
       ) AS ok_coluna_removida,
       EXISTS (
         SELECT 1 FROM pg_policies
         WHERE tablename = 'chat_messages' AND policyname = 'Participantes veem suas mensagens'
           AND qual NOT LIKE '%cleared_at%'
       ) AS ok_policy_original;
