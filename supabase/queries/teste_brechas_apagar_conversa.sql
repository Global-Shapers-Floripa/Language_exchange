-- TESTE DE BRECHAS do "Apagar conversa" — rodar DEPOIS de aplicar a
-- migration 20261212120000_chat_clear_conversation.sql
--
-- Simula usuários comuns (SET LOCAL ROLE authenticated + JWT falso via
-- set_config) e tenta as brechas. NADA fica gravado: o bloco termina com um
-- erro de propósito, que desfaz tudo — e o resultado aparece na mensagem
-- desse erro ("RESULTADO DO TESTE ..."). ✅ = comportamento certo, ❌ = problema.
--
-- Contas: A e B = as duas contas aprovadas do hub E2E-TEST (as da suíte
-- Playwright), conectadas entre si. Nenhuma das duas pode ter
-- push_subscriptions (regra dos testes); mesmo assim, qualquer push que o
-- trigger tentasse agendar seria desfeito junto com o resto.
--
-- Roteiro: A manda 2 mensagens e um convite de call para B → B apaga a
-- conversa → B não vê mais nada antigo, A vê tudo → A manda mensagem nova →
-- B vê só a nova.
--
-- Detalhe de relógio: dentro de UMA transação now() é sempre o mesmo
-- instante, então as mensagens "antigas" e o cleared_at saem iguais (e
-- "igual" conta como apagada). Antes da mensagem nova, o teste empurra o
-- cleared_at e as mensagens do teste alguns segundos para trás — senão a
-- mensagem nova também teria created_at = cleared_at.

BEGIN;

DO $teste$
DECLARE
  v_a uuid;                          -- conta E2E 1 (aprovada) — quem NÃO apaga
  v_b uuid;                          -- conta E2E 2 (aprovada) — quem apaga
  v_m1 bigint;
  v_m2 bigint;
  v_new bigint;
  v_inv uuid;
  v_card bigint;
  v_a_total integer;
  v_cleared timestamptz;
  v_n integer;
  v_unread integer;
  v_last bigint;
  r text := '';
BEGIN
  -- =========================================================
  -- Preparação (como postgres)
  -- =========================================================
  SELECT id INTO v_a FROM public.profiles
  WHERE hub = 'E2E-TEST' AND is_approved ORDER BY created_at LIMIT 1;
  SELECT id INTO v_b FROM public.profiles
  WHERE hub = 'E2E-TEST' AND is_approved AND id <> v_a ORDER BY created_at LIMIT 1;
  IF v_b IS NULL THEN
    RAISE EXCEPTION 'Preciso de 2 perfis aprovados no hub E2E-TEST para testar.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.connection_requests
    WHERE status = 'aceito'
      AND ((sender_id = v_a AND receiver_id = v_b) OR (sender_id = v_b AND receiver_id = v_a))
  ) THEN
    INSERT INTO public.connection_requests (sender_id, receiver_id, status)
    VALUES (v_a, v_b, 'aceito');
  END IF;

  -- Começa "limpo": nenhuma das duas apagou a conversa antes
  UPDATE public.chat_reads SET cleared_at = NULL
  WHERE (user_id = v_a AND partner_id = v_b) OR (user_id = v_b AND partner_id = v_a);

  INSERT INTO public.chat_messages (sender_id, recipient_id, body)
  VALUES (v_a, v_b, 'Mensagem antiga 1 (teste)') RETURNING id INTO v_m1;
  INSERT INTO public.chat_messages (sender_id, recipient_id, body)
  VALUES (v_b, v_a, 'Mensagem antiga 2 (teste)') RETURNING id INTO v_m2;

  -- Convite de call: o trigger do chat cria o cartão na conversa. Um
  -- pendente do par que já exista impediria (1 pendente por par) — some só
  -- dentro desta transação.
  DELETE FROM public.call_invites
  WHERE status = 'pendente'
    AND LEAST(sender_id, receiver_id) = LEAST(v_a, v_b)
    AND GREATEST(sender_id, receiver_id) = GREATEST(v_a, v_b);
  INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, status)
  VALUES (v_a, v_b, ARRAY[date_trunc('minute', now()) + interval '2 days'], 'pendente')
  RETURNING id INTO v_inv;
  SELECT id INTO v_card FROM public.chat_messages WHERE call_invite_id = v_inv;

  -- Quantas mensagens A enxerga hoje nessa conversa (as do teste + as que
  -- já existiam)
  SELECT count(*) INTO v_a_total FROM public.chat_messages
  WHERE (sender_id = v_a AND recipient_id = v_b) OR (sender_id = v_b AND recipient_id = v_a);

  -- =========================================================
  -- Anônimo (sem login)
  -- =========================================================
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;

  BEGIN
    PERFORM public.clear_chat_conversation(v_a);
    r := r || E'\n❌ 1. Anônimo conseguiu chamar a função';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 1. Anônimo não executa a função (sem permissão)'
      ELSE E'\n❌ 1. Anônimo barrado, mas com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  RESET ROLE;

  -- =========================================================
  -- Conta A marca como lida (para existir a linha dela em chat_reads)
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.mark_chat_read(v_b, false);
  RESET ROLE;

  -- =========================================================
  -- Conta B apaga a conversa com A
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- Entradas inválidas
  BEGIN
    PERFORM public.clear_chat_conversation(v_b);
    r := r || E'\n❌ 2. "Apagar conversa comigo mesma" aceito';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '22023'
      THEN E'\n✅ 2. Conversa consigo mesma recusada (22023)'
      ELSE E'\n❌ 2. Recusada com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  BEGIN
    PERFORM public.clear_chat_conversation(NULL);
    r := r || E'\n❌ 3. Conversa NULL aceita';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '22023'
      THEN E'\n✅ 3. Conversa NULL recusada (22023)'
      ELSE E'\n❌ 3. Recusada com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  -- Escrever direto em chat_reads (sem passar pela função) — nem a linha
  -- do outro, nem a própria
  BEGIN
    INSERT INTO public.chat_reads (user_id, partner_id, cleared_at)
    VALUES (v_a, v_b, now())
    ON CONFLICT (user_id, partner_id) DO UPDATE SET cleared_at = EXCLUDED.cleared_at;
    r := r || E'\n❌ 4. B gravou cleared_at na linha de A (apagou PELO OUTRO)';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 4. B não grava na linha de A (' || SQLSTATE || ')';
  END;

  BEGIN
    UPDATE public.chat_reads SET cleared_at = now() WHERE user_id = v_a;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 5. UPDATE direto na linha de A bloqueado (0 linhas)'
      ELSE E'\n❌ 5. UPDATE direto na linha de A FUNCIONOU' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 5. UPDATE direto na linha de A bloqueado (' || SQLSTATE || ')';
  END;

  -- Apaga de verdade
  BEGIN
    v_cleared := public.clear_chat_conversation(v_a);
    r := r || CASE WHEN v_cleared IS NOT NULL
      THEN E'\n✅ 6. B apagou a conversa com A pela função'
      ELSE E'\n❌ 6. Função não devolveu cleared_at' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 6. B NÃO conseguiu apagar (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  -- Não lê a linha de A (nem o cleared_at dela)
  SELECT count(*) INTO v_n FROM public.chat_reads WHERE user_id = v_a;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 7. B não lê a linha de A em chat_reads'
    ELSE E'\n❌ 7. B LEU ' || v_n || ' linha(s) de A em chat_reads' END;

  -- Mensagens antigas e cartão sumiram para B
  SELECT count(*) INTO v_n FROM public.chat_messages
  WHERE (sender_id = v_a AND recipient_id = v_b) OR (sender_id = v_b AND recipient_id = v_a);
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 8. Depois de apagar, B não lê nenhuma mensagem antiga'
    ELSE E'\n❌ 8. B ainda lê ' || v_n || ' mensagem(ns) antiga(s)' END;

  SELECT count(*) INTO v_n FROM public.chat_messages WHERE call_invite_id = v_inv;
  r := r || CASE WHEN v_card IS NOT NULL AND v_n = 0
    THEN E'\n✅ 9. Cartão do convite de call também sumiu para B'
    WHEN v_card IS NULL THEN E'\n❌ 9. O trigger não criou o cartão do convite (teste inconclusivo)'
    ELSE E'\n❌ 9. B ainda vê o cartão do convite' END;

  SELECT count(*) INTO v_n FROM public.call_invites WHERE id = v_inv AND status = 'pendente';
  r := r || CASE WHEN v_n = 1
    THEN E'\n✅ 10. O convite de call em si continua (pendente, visível para B)'
    ELSE E'\n❌ 10. O convite de call sumiu ou mudou' END;

  SELECT count(*) INTO v_n FROM public.get_chat_conversations() WHERE partner_id = v_a;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 11. A conversa sumiu da lista de B (get_chat_conversations)'
    ELSE E'\n❌ 11. A conversa ainda aparece na lista de B' END;

  RESET ROLE;

  -- =========================================================
  -- Conta A continua vendo tudo
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_n FROM public.chat_messages
  WHERE (sender_id = v_a AND recipient_id = v_b) OR (sender_id = v_b AND recipient_id = v_a);
  r := r || CASE WHEN v_n = v_a_total
    THEN E'\n✅ 12. A continua lendo todas as ' || v_n || ' mensagens'
    ELSE E'\n❌ 12. A agora lê ' || v_n || ' de ' || v_a_total || ' mensagens' END;

  SELECT count(*) INTO v_n FROM public.chat_reads WHERE user_id = v_b;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 13. A não lê a linha de B (não sabe que B apagou)'
    ELSE E'\n❌ 13. A LEU a linha de B em chat_reads' END;

  RESET ROLE;

  -- =========================================================
  -- Mensagem nova depois de apagar
  -- =========================================================
  -- (como postgres) empurra o "antes" para trás — ver o cabeçalho
  UPDATE public.chat_reads SET cleared_at = now() - interval '1 second'
  WHERE user_id = v_b AND partner_id = v_a;
  UPDATE public.chat_messages SET created_at = now() - interval '2 seconds'
  WHERE id IN (v_m1, v_m2, v_card);

  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    INSERT INTO public.chat_messages (sender_id, recipient_id, body)
    VALUES (v_a, v_b, 'Mensagem nova (teste)') RETURNING id INTO v_new;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 14. A não conseguiu mandar a mensagem nova (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  RESET ROLE;

  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*), max(id) INTO v_n, v_last FROM public.chat_messages
  WHERE (sender_id = v_a AND recipient_id = v_b) OR (sender_id = v_b AND recipient_id = v_a);
  r := r || CASE WHEN v_new IS NOT NULL AND v_n = 1 AND v_last = v_new
    THEN E'\n✅ 14. B vê só a mensagem nova (1 mensagem)'
    ELSE E'\n❌ 14. B vê ' || v_n || ' mensagem(ns) depois da nova' END;

  SELECT unread_count, last_message_id INTO v_unread, v_last
  FROM public.get_chat_conversations() WHERE partner_id = v_a;
  r := r || CASE WHEN v_last = v_new AND v_unread = 1
    THEN E'\n✅ 15. A conversa voltou para a lista de B com 1 não lida'
    ELSE E'\n❌ 15. Lista de B: última = ' || coalesce(v_last::text, 'nenhuma')
      || ', não lidas = ' || coalesce(v_unread::text, '-') || ' (esperado: a nova e 1)' END;

  RESET ROLE;

  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_n FROM public.chat_messages
  WHERE (sender_id = v_a AND recipient_id = v_b) OR (sender_id = v_b AND recipient_id = v_a);
  r := r || CASE WHEN v_n = v_a_total + 1
    THEN E'\n✅ 16. A continua vendo tudo + a nova (' || v_n || ')'
    ELSE E'\n❌ 16. A vê ' || v_n || ' (esperado ' || (v_a_total + 1) || ')' END;

  RESET ROLE;
  -- Erro proposital: desfaz TUDO o que este bloco fez e mostra o resultado
  RAISE EXCEPTION 'RESULTADO DO TESTE (nada foi gravado — este erro é proposital):%', r;
END;
$teste$;

ROLLBACK;
