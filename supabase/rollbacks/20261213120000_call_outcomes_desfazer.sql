-- DESFAZ a migration 20261213120000_call_outcomes.sql
--
-- Apaga a tabela call_outcomes — e com ela TODAS as respostas "Não
-- pratiquei" já gravadas (não há outra cópia). Se quiser guardar, exporte
-- antes: SELECT * FROM public.call_outcomes;
--
-- Depois de rodar isto, o botão "Não pratiquei" do site passa a dar erro e
-- o bloco "Calls sem prática" do Admin fica vazio; voltar também o front
-- (ou não fazer o merge).
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

DROP TABLE IF EXISTS public.call_outcomes;

COMMIT;

-- Conferência (só leitura): deve ser true
SELECT to_regclass('public.call_outcomes') IS NULL AS ok_tabela_removida;
