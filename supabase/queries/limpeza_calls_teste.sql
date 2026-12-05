-- =====================================================================
-- LIMPEZA DAS CALLS DE TESTE (call_invites)
-- =====================================================================
-- Apaga SÓ as calls em que as DUAS pessoas são contas de teste:
--   - Layse Gabi  0840d38b-a796-4ef3-b88d-c757747f9d5c
--   - Ismael      2ca4e941-8a2a-4e6d-9312-a202c7fc7aaf (conta de teste)
--   - qualquer conta com hub = 'E2E-TEST'
-- Uma call entre a Layse e um membro de verdade NÃO entra (um dos lados
-- não é de teste).
--
-- Rodar À MÃO no SQL Editor do Supabase, em três momentos:
--   1) PARTE A (só leitura) — conferir a lista e as contagens;
--   2) PARTE B com ROLLBACK no fim em vez de COMMIT — ensaio: roda tudo e
--      desfaz, só para ver os números dos NOTICEs;
--   3) PARTE B com COMMIT — apaga de verdade.
--
-- O que cada coisa ligada a call_invites sofre quando a call é apagada:
--   - call_outcomes ("Não pratiquei"): FK ON DELETE CASCADE → some junto.
--   - chat_messages do tipo 'call_invite' (o cartão de "Propor horário" na
--     conversa): FK ON DELETE CASCADE → some junto. As mensagens de TEXTO
--     da conversa não são tocadas.
--   - Lembrete de 1 hora (pg_cron + call-reminders): lê só call_invites;
--     call apagada simplesmente não gera lembrete. Nada a limpar.
--   - push_dedup: nenhuma chave de call é guardada lá (calls usam as
--     colunas notified_status / reminder_sent_at da própria linha).
--   - Sininho: não tem tabela; monta a lista lendo call_invites → os itens
--     dessas calls somem no próximo carregamento.
--   - sessions: NÃO têm ligação com call_invites (a sessão só foi
--     pré-preenchida a partir da call). Ficam como estão; este script NÃO
--     apaga sessões. A consulta A3 mostra as sessões entre essas mesmas
--     pessoas, só para você decidir à parte.
-- Por isso os DELETEs explícitos de call_outcomes e chat_messages abaixo
-- são redundantes com o CASCADE — estão aqui só para os NOTICEs mostrarem
-- quanto saiu de cada tabela.


-- =====================================================================
-- PARTE A — SÓ LEITURA (pode rodar quantas vezes quiser)
-- =====================================================================

-- A1) Lista das calls que seriam apagadas
WITH test_people AS (
  SELECT id FROM public.profiles
  WHERE id IN ('0840d38b-a796-4ef3-b88d-c757747f9d5c',
               '2ca4e941-8a2a-4e6d-9312-a202c7fc7aaf')
     OR hub = 'E2E-TEST'
)
SELECT
  c.id,
  c.created_at                    AS criada_em,
  ps.full_name                    AS quem_propos,
  pr.full_name                    AS quem_recebeu,
  c.status,
  c.chosen_time                   AS horario_escolhido
FROM public.call_invites c
JOIN public.profiles ps ON ps.id = c.sender_id
JOIN public.profiles pr ON pr.id = c.receiver_id
WHERE c.sender_id   IN (SELECT id FROM test_people)
  AND c.receiver_id IN (SELECT id FROM test_people)
ORDER BY c.created_at;

-- A2) Quanto mais sairia junto
WITH test_people AS (
  SELECT id FROM public.profiles
  WHERE id IN ('0840d38b-a796-4ef3-b88d-c757747f9d5c',
               '2ca4e941-8a2a-4e6d-9312-a202c7fc7aaf')
     OR hub = 'E2E-TEST'
),
target_calls AS (
  SELECT c.id FROM public.call_invites c
  WHERE c.sender_id   IN (SELECT id FROM test_people)
    AND c.receiver_id IN (SELECT id FROM test_people)
)
SELECT
  (SELECT count(*) FROM target_calls)                                  AS calls,
  (SELECT count(*) FROM public.call_outcomes o
     WHERE o.call_id IN (SELECT id FROM target_calls))                 AS respostas_nao_pratiquei,
  (SELECT count(*) FROM public.chat_messages m
     WHERE m.call_invite_id IN (SELECT id FROM target_calls))          AS cartoes_no_chat,
  (SELECT count(*) FROM public.call_invites)                           AS total_calls_no_banco_hoje;

-- A3) (Informativo — NÃO é apagado) Sessões entre essas mesmas pessoas
WITH test_people AS (
  SELECT id FROM public.profiles
  WHERE id IN ('0840d38b-a796-4ef3-b88d-c757747f9d5c',
               '2ca4e941-8a2a-4e6d-9312-a202c7fc7aaf')
     OR hub = 'E2E-TEST'
)
SELECT s.id, s.date, s.status, s.user_id, s.partner_id
FROM public.sessions s
WHERE s.user_id    IN (SELECT id FROM test_people)
  AND s.partner_id IN (SELECT id FROM test_people)
ORDER BY s.date;


-- =====================================================================
-- PARTE B — APAGAR (tudo numa transação: ou vai tudo, ou nada)
-- =====================================================================
-- Ensaio: troque o COMMIT do fim por ROLLBACK.

BEGIN;

-- B1) Guarda os ids das calls-alvo numa tabela temporária (some sozinha
--     no fim da transação), para os três DELETEs usarem a mesma lista.
CREATE TEMP TABLE target_calls ON COMMIT DROP AS
SELECT c.id
FROM public.call_invites c
WHERE c.sender_id IN (
        SELECT id FROM public.profiles
        WHERE id IN ('0840d38b-a796-4ef3-b88d-c757747f9d5c',
                     '2ca4e941-8a2a-4e6d-9312-a202c7fc7aaf')
           OR hub = 'E2E-TEST')
  AND c.receiver_id IN (
        SELECT id FROM public.profiles
        WHERE id IN ('0840d38b-a796-4ef3-b88d-c757747f9d5c',
                     '2ca4e941-8a2a-4e6d-9312-a202c7fc7aaf')
           OR hub = 'E2E-TEST');

-- B2) Apaga na ordem "filhos antes do pai" e mostra quantas linhas saíram
--     de cada tabela (aparece em "Messages"/NOTICE no SQL Editor).
DO $$
DECLARE
  n_outcomes INTEGER;
  n_cards    INTEGER;
  n_calls    INTEGER;
BEGIN
  -- Respostas "Não pratiquei" dessas calls (o CASCADE faria igual)
  DELETE FROM public.call_outcomes
  WHERE call_id IN (SELECT id FROM target_calls);
  GET DIAGNOSTICS n_outcomes = ROW_COUNT;

  -- Cartões de convite no chat (só kind = 'call_invite'; texto fica)
  DELETE FROM public.chat_messages
  WHERE kind = 'call_invite'
    AND call_invite_id IN (SELECT id FROM target_calls);
  GET DIAGNOSTICS n_cards = ROW_COUNT;

  -- As calls em si
  DELETE FROM public.call_invites
  WHERE id IN (SELECT id FROM target_calls);
  GET DIAGNOSTICS n_calls = ROW_COUNT;

  RAISE NOTICE 'Apagadas: % calls, % respostas "Não pratiquei", % cartões no chat',
    n_calls, n_outcomes, n_cards;
END $$;

-- B3) Conferência dentro da transação: tem que dar 0
SELECT count(*) AS calls_de_teste_restantes
FROM public.call_invites c
WHERE c.id IN (SELECT id FROM target_calls);

COMMIT;
