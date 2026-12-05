-- =========================================================
-- DESFAZER 20261217120000_connection_requests_realtime.sql
-- =========================================================
-- Tira connection_requests do Realtime. O site continua funcionando: as
-- telas de Conexões só deixam de se atualizar sozinhas (voltam a depender
-- de F5 / voltar para a aba). Nada é apagado.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'connection_requests'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.connection_requests;
  END IF;
END;
$$;

-- Conferência: deve voltar 0 linhas
--   SELECT tablename FROM pg_publication_tables
--   WHERE pubname = 'supabase_realtime' AND tablename = 'connection_requests';
