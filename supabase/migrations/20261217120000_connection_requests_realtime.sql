-- =========================================================
-- Pedidos de conexão "ao vivo" (Realtime)
-- =========================================================
-- O que faz: coloca connection_requests na publicação supabase_realtime —
-- é o mesmo que ligar o botão "Realtime" da tabela no painel. Com isso, as
-- telas Recebidas, Enviadas, Minhas conexões, o modal de perfil e o sininho
-- se atualizam sozinhos quando um pedido muda (novo, aceito, recusado,
-- expirado, cancelado, conexão desfeita), pelo mesmo canal do chat
-- (src/hooks/useChatSummary.js).
--
-- Não muda tabela, coluna, policy nem função. Desfazer:
-- supabase/rollbacks/20261217120000_connection_requests_realtime_desfazer.sql
--
-- Quem recebe o quê (a RLS continua valendo):
-- - INSERT e UPDATE: o Realtime confere, para cada pessoa conectada, a
--   policy de SELECT da tabela ("Permitir leitura para os usuários
--   envolvidos": sender ou receiver, e aprovado; e "Admin ve todas as
--   conexoes"). Quem não pode ler a linha pelo site não recebe o evento. O
--   site ainda pede só as linhas com sender_id = eu ou receiver_id = eu.
-- - DELETE (cancelar pedido / desfazer conexão): o Postgres não tem como
--   conferir a RLS de uma linha que já foi apagada, então o Supabase manda o
--   evento para quem estiver ouvindo DELETE da tabela — mas SÓ com o id da
--   linha (um UUID aleatório). Não vai sender, receiver, status, mensagem
--   nem datas. Isso depende da REPLICA IDENTITY ficar no padrão (só a chave
--   primária); NÃO mudar para FULL nesta tabela. O mesmo já vale hoje para
--   chat_messages e call_invites.
-- =========================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'connection_requests'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.connection_requests;
  END IF;
END;
$$;


-- =========================================================
-- Conferência (rode depois de aplicar)
-- =========================================================
-- 1) Deve voltar 1 linha (a tabela está no Realtime):
--   SELECT tablename FROM pg_publication_tables
--   WHERE pubname = 'supabase_realtime' AND tablename = 'connection_requests';
--
-- 2) Deve voltar 'd' (default = só a chave primária vai nos eventos de
--    DELETE/UPDATE antigos). Se voltar 'f' (full), avise antes de usar:
--   SELECT relreplident FROM pg_class WHERE oid = 'public.connection_requests'::regclass;
--
-- 3) RLS ligada e as policies de leitura de sempre (deve aparecer
--    rowsecurity = true e as policies de SELECT):
--   SELECT relrowsecurity FROM pg_class WHERE oid = 'public.connection_requests'::regclass;
--   SELECT policyname, cmd, roles FROM pg_policies
--   WHERE tablename = 'connection_requests' AND cmd = 'SELECT';
