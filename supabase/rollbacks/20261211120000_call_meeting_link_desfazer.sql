-- DESFAZ a migration 20261211120000_call_meeting_link.sql
--
-- Remove a função set_call_meeting_link. Os links já gravados nas calls
-- CONTINUAM lá (são válidos pelo CHECK original da tabela e o site só os
-- mostra como botão "Entrar na call") — não precisam ser apagados.
--
-- Depois de rodar isto, o campo "Colar link da call" do site passa a dar
-- erro ao salvar; voltar também o front (ou não fazer o merge).
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

DROP FUNCTION IF EXISTS public.set_call_meeting_link(UUID, TEXT);

COMMIT;

-- Conferência (só leitura): deve ser true
SELECT to_regprocedure('public.set_call_meeting_link(uuid, text)') IS NULL AS ok_funcao_removida;
