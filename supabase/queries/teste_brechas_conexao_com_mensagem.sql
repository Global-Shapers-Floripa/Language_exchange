-- TESTE DE BRECHAS do pedido de conexão com mensagem — rodar DEPOIS de
-- aplicar a migration 20261216120000_connection_request_message.sql
-- (funciona com ou sem a 20261216120100 aplicada).
--
-- Simula usuários comuns (SET LOCAL ROLE authenticated + JWT falso via
-- set_config) e tenta as brechas. NADA fica gravado: o bloco termina com um
-- erro de propósito, que desfaz tudo — e o resultado aparece na mensagem
-- desse erro ("RESULTADO DO TESTE ..."). ✅ = comportamento certo, ❌ = problema.
-- Nenhum push nem e-mail sai: as contas fictícias não têm push_subscriptions
-- e tudo é desfeito no final.
--
-- Contas: A e B = as duas contas aprovadas do hub E2E-TEST (as da suíte
-- Playwright), conectadas entre si. Dentro do teste são criadas (e depois
-- desfeitas) contas fictícias do hub E2E-TEST (e-mail @example.invalid):
--   C  pede conexão para D (que bloqueia) e para E ("Agora não")
--   D, E  recebem os pedidos de C
--   X  curiosa: tenta ler e mexer nos pedidos dos outros
--   F  manda 10 pedidos (T1..T10) e tenta o 11º (T11)
--   ADM  admin (lê profile_contacts)

BEGIN;

DO $teste$
DECLARE
  v_a uuid;
  v_b uuid;
  v_c uuid := gen_random_uuid();
  v_d uuid := gen_random_uuid();
  v_e uuid := gen_random_uuid();
  v_x uuid := gen_random_uuid();
  v_f uuid := gen_random_uuid();
  v_adm uuid := gen_random_uuid();
  v_t uuid[] := ARRAY[]::uuid[];
  v_id uuid;
  v_req_cd uuid;
  v_req_ce uuid;
  v_req_ft1 uuid;
  v_res jsonb;
  v_row_d jsonb;
  v_row_e jsonb;
  v_code_d text;
  v_code_e text;
  v_n integer;
  v_txt text;
  v_bool boolean;
  v_ok_msg text := 'Oi! Quero praticar inglês e posso te ajudar com português.';
  r text := '';
  i integer;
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

  FOR i IN 1..11 LOOP
    v_t := v_t || gen_random_uuid();
  END LOOP;

  INSERT INTO auth.users (id, aud, role, email)
  SELECT u, 'authenticated', 'authenticated', 'teste-conexao-' || u || '@example.invalid'
  FROM unnest(ARRAY[v_c, v_d, v_e, v_x, v_f, v_adm] || v_t) AS u;

  INSERT INTO public.profiles (id, full_name, hub, is_approved)
  SELECT u, 'Teste conexão', 'E2E-TEST', true
  FROM unnest(ARRAY[v_c, v_d, v_e, v_x, v_f, v_adm] || v_t) AS u;
  UPDATE public.profiles SET is_admin = true WHERE id = v_adm;

  -- Contato de A e B (para ver se A, conectada, ainda consegue ler o de B)
  INSERT INTO public.profile_contacts (user_id, phone)
  VALUES (v_a, '+55 48 90000-0001'), (v_b, '+55 48 90000-0000')
  ON CONFLICT (user_id) DO NOTHING;

  -- =========================================================
  -- Como C: mensagem obrigatória
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.send_connection_request(v_d, NULL);
    r := r || E'\n❌ 1. Pedido SEM mensagem foi aceito';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CR422'
      THEN E'\n✅ 1. Pedido sem mensagem recusado (CR422)'
      ELSE E'\n❌ 1. Sem mensagem: erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  BEGIN
    PERFORM public.send_connection_request(v_d, '   oi, tudo bem?    ');
    r := r || E'\n❌ 2. Mensagem com menos de 20 caracteres foi aceita';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CR422'
      THEN E'\n✅ 2. Mensagem com menos de 20 caracteres recusada (CR422)'
      ELSE E'\n❌ 2. Mensagem curta: erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    PERFORM public.send_connection_request(v_d, repeat('a', 301));
    r := r || E'\n❌ 3. Mensagem com mais de 300 caracteres foi aceita';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CR422'
      THEN E'\n✅ 3. Mensagem com mais de 300 caracteres recusada (CR422)'
      ELSE E'\n❌ 3. Mensagem longa: erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    INSERT INTO public.connection_requests (sender_id, receiver_id, status)
    VALUES (v_c, v_d, 'pendente');
    r := r || E'\n❌ 4. INSERT direto (sem passar pela função) foi aceito';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 4. INSERT direto em connection_requests recusado (42501)'
      ELSE E'\n❌ 4. INSERT direto: erro inesperado (' || SQLSTATE || ')' END;
  END;

  v_res := public.send_connection_request(v_d, v_ok_msg);
  v_req_cd := (v_res->'request'->>'id')::uuid;
  v_res := public.send_connection_request(v_e, v_ok_msg);
  v_req_ce := (v_res->'request'->>'id')::uuid;
  r := r || CASE WHEN v_req_cd IS NOT NULL AND v_req_ce IS NOT NULL
    THEN E'\n✅ 5. Pedido com mensagem válida é criado'
    ELSE E'\n❌ 5. Pedido válido não foi criado' END;

  BEGIN
    INSERT INTO public.chat_messages (sender_id, recipient_id, body)
    VALUES (v_c, v_d, 'Oi de novo, você viu meu pedido?');
    r := r || E'\n❌ 6. Quem pediu mandou mensagem no chat antes do aceite';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 6. Quem pediu não manda mensagem no chat antes do aceite (42501)'
      ELSE E'\n❌ 6. Chat antes do aceite: erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    UPDATE public.connection_requests SET status = 'aceito' WHERE id = v_req_cd;
    r := r || E'\n❌ 7. Quem pediu aceitou o próprio pedido';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 7. Quem pediu não aceita o próprio pedido (42501)'
      ELSE E'\n❌ 7. Erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    UPDATE public.connection_requests SET status = 'expirado' WHERE id = v_req_cd;
    r := r || E'\n❌ 8. Quem pediu marcou o pedido como expirado';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 8. Quem pediu não marca como expirado (42501)'
      ELSE E'\n❌ 8. Erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    UPDATE public.connection_requests SET message = 'Mensagem trocada depois de enviada' WHERE id = v_req_cd;
    r := r || E'\n❌ 9. Quem pediu trocou a mensagem direto';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 9. Mensagem não pode ser trocada pelo site (42501)'
      ELSE E'\n❌ 9. Erro inesperado (' || SQLSTATE || ')' END;
  END;

  -- =========================================================
  -- Como X (curiosa, não participa de nada)
  -- =========================================================
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_x, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_n FROM public.connection_requests WHERE id IN (v_req_cd, v_req_ce);
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 10. Usuário comum não lê pedidos (nem a mensagem) de outras pessoas'
    ELSE E'\n❌ 10. X leu ' || v_n || ' pedido(s) de outras pessoas' END;

  UPDATE public.connection_requests SET status = 'aceito' WHERE id = v_req_cd;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 11. Usuário comum não muda status de pedido que não é dele'
    ELSE E'\n❌ 11. X mudou o status de um pedido de outras pessoas' END;

  BEGIN
    PERFORM public.decline_connection_request(v_req_cd, true);
    r := r || E'\n❌ 12. X recusou/bloqueou um pedido que não é dela';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 12. Usuário comum não recusa pedido que não é dele (42501)'
      ELSE E'\n❌ 12. Erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    SELECT count(*) INTO v_n FROM public.connection_blocks;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 13. Usuário comum não lê connection_blocks'
      ELSE E'\n❌ 13. X leu ' || v_n || ' bloqueio(s)' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 13. Usuário comum não lê connection_blocks (42501)'
      ELSE E'\n❌ 13. Erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    INSERT INTO public.connection_request_sends (sender_id) VALUES (v_x);
    r := r || E'\n❌ 14. X escreveu no contador do limite diário';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 14. Usuário comum não mexe no contador do limite (42501)'
      ELSE E'\n❌ 14. Erro inesperado (' || SQLSTATE || ')' END;
  END;

  -- =========================================================
  -- Como D (recebeu): não recusa por UPDATE direto; bloqueia pela função
  -- =========================================================
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    UPDATE public.connection_requests SET status = 'expirado' WHERE id = v_req_cd;
    r := r || E'\n❌ 15. Quem recebeu marcou o pedido como expirado';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 15. Quem recebeu não marca como expirado (42501)'
      ELSE E'\n❌ 15. Erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    UPDATE public.connection_requests SET status = 'rejeitado' WHERE id = v_req_cd;
    r := r || E'\n❌ 16. Recusa por UPDATE direto foi aceita (fura o fluxo da função)';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 16. Recusa só pela função, não por UPDATE direto (42501)'
      ELSE E'\n❌ 16. Erro inesperado (' || SQLSTATE || ')' END;
  END;

  DELETE FROM public.connection_requests WHERE id = v_req_cd;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 17. Quem recebeu não apaga o pedido pendente (recusa é pela função)'
    ELSE E'\n❌ 17. Quem recebeu apagou o pedido pendente' END;

  PERFORM public.decline_connection_request(v_req_cd, true);

  -- Como E: "Agora não"
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_e, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.decline_connection_request(v_req_ce, false);

  -- =========================================================
  -- Como C de novo: as duas recusas parecem iguais?
  -- =========================================================
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- Tudo o que C vê da linha, tirando o que naturalmente muda de uma para
  -- outra (id, quem recebeu, horários)
  SELECT to_jsonb(cr) - ARRAY['id', 'receiver_id', 'created_at', 'closed_at', 'accepted_at']
         || jsonb_build_object('tem_closed_at', cr.closed_at IS NOT NULL)
    INTO v_row_d
  FROM public.connection_requests cr WHERE cr.id = v_req_cd;
  SELECT to_jsonb(cr) - ARRAY['id', 'receiver_id', 'created_at', 'closed_at', 'accepted_at']
         || jsonb_build_object('tem_closed_at', cr.closed_at IS NOT NULL)
    INTO v_row_e
  FROM public.connection_requests cr WHERE cr.id = v_req_ce;

  BEGIN
    PERFORM public.send_connection_request(v_d, v_ok_msg);
    v_code_d := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_code_d := SQLSTATE;
  END;
  BEGIN
    PERFORM public.send_connection_request(v_e, v_ok_msg);
    v_code_e := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_code_e := SQLSTATE;
  END;

  r := r || CASE WHEN v_code_d = 'CR423'
    THEN E'\n✅ 18. Quem foi bloqueado não consegue pedir de novo (CR423)'
    ELSE E'\n❌ 18. Bloqueado pediu de novo / erro inesperado (' || v_code_d || ')' END;
  r := r || CASE WHEN v_code_e = 'CR423'
    THEN E'\n✅ 19. "Agora não": não dá para pedir de novo antes de 30 dias (CR423)'
    ELSE E'\n❌ 19. "Agora não" pediu de novo antes de 30 dias (' || v_code_e || ')' END;
  r := r || CASE WHEN v_row_d IS NOT NULL AND v_row_d = v_row_e AND v_row_d->>'status' = 'rejeitado'
                      AND v_code_d = v_code_e
                      AND public.can_send_connection_request(v_d) = public.can_send_connection_request(v_e)
    THEN E'\n✅ 20. Quem pediu vê as duas recusas iguais (status, dados, erro e botão)'
    ELSE E'\n❌ 20. As recusas são diferentes para quem pediu: ' || COALESCE(v_row_d::text, 'NULL') || ' x ' || COALESCE(v_row_e::text, 'NULL') END;

  BEGIN
    DELETE FROM public.connection_requests WHERE id = v_req_ce;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 21. Quem pediu não apaga a recusa (para furar os 30 dias)'
      ELSE E'\n❌ 21. Quem pediu apagou o pedido recusado' END;
  END;

  -- 31 dias depois: "Agora não" libera, bloqueio continua
  RESET ROLE;
  UPDATE public.connection_requests SET closed_at = now() - interval '31 days'
  WHERE id IN (v_req_cd, v_req_ce);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.send_connection_request(v_d, v_ok_msg);
    r := r || E'\n❌ 22. Bloqueado pediu de novo depois de 30 dias';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CR423'
      THEN E'\n✅ 22. Bloqueio continua valendo depois de 30 dias (CR423)'
      ELSE E'\n❌ 22. Erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    v_res := public.send_connection_request(v_e, v_ok_msg);
    r := r || CASE WHEN (v_res->'request'->>'id')::uuid = v_req_ce AND v_res->'request'->>'status' = 'pendente'
      THEN E'\n✅ 23. "Agora não": depois de 30 dias pode pedir de novo (mesma linha reaproveitada)'
      ELSE E'\n❌ 23. Pedido depois de 30 dias não reaproveitou a linha' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 23. "Agora não" não liberou depois de 30 dias (' || SQLSTATE || ')';
  END;

  -- =========================================================
  -- Como F: limite de 10 pedidos em 24 horas
  -- =========================================================
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_f, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  FOR i IN 1..10 LOOP
    v_res := public.send_connection_request(v_t[i], v_ok_msg);
    IF i = 1 THEN v_req_ft1 := (v_res->'request'->>'id')::uuid; END IF;
  END LOOP;

  BEGIN
    PERFORM public.send_connection_request(v_t[11], v_ok_msg);
    r := r || E'\n❌ 24. 11º pedido em 24 horas foi aceito';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CR429'
      THEN E'\n✅ 24. 11º pedido em 24 horas recusado (CR429)'
      ELSE E'\n❌ 24. 11º pedido: erro inesperado (' || SQLSTATE || ')' END;
  END;

  -- Cancelar não devolve a vaga
  DELETE FROM public.connection_requests WHERE id = v_req_ft1;
  BEGIN
    PERFORM public.send_connection_request(v_t[1], v_ok_msg);
    r := r || E'\n❌ 25. Cancelar e pedir de novo furou o limite diário';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CR429'
      THEN E'\n✅ 25. Cancelar e pedir de novo não fura o limite (CR429)'
      ELSE E'\n❌ 25. Erro inesperado (' || SQLSTATE || ')' END;
  END;

  -- =========================================================
  -- Aceite: a mensagem vira a 1ª do chat
  -- =========================================================
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_t[2], 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  UPDATE public.connection_requests SET status = 'aceito'
  WHERE sender_id = v_f AND receiver_id = v_t[2];
  SELECT body INTO v_txt FROM public.chat_messages
  WHERE sender_id = v_f AND recipient_id = v_t[2] ORDER BY id LIMIT 1;
  r := r || CASE WHEN v_txt = v_ok_msg
    THEN E'\n✅ 26. Ao aceitar, a mensagem do pedido vira a 1ª mensagem do chat (de quem pediu)'
    ELSE E'\n❌ 26. A mensagem do pedido não apareceu no chat' END;

  -- Match mútuo: T3 pede para F, que já tinha pedido para T3
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_t[3], 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  v_res := public.send_connection_request(v_f, 'Que legal, eu também queria falar com você!');
  SELECT count(*) INTO v_n FROM public.chat_messages
  WHERE (sender_id = v_f AND recipient_id = v_t[3]) OR (sender_id = v_t[3] AND recipient_id = v_f);
  r := r || CASE WHEN (v_res->>'mutual')::boolean AND v_res->'request'->>'status' = 'aceito' AND v_n = 2
    THEN E'\n✅ 27. Match mútuo aceita e as duas mensagens entram no chat'
    ELSE E'\n❌ 27. Match mútuo: ' || COALESCE(v_res::text, 'NULL') || ' / mensagens no chat: ' || v_n END;

  -- =========================================================
  -- profile_contacts: conexão aceita não lê; admin lê
  -- =========================================================
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_n FROM public.profile_contacts WHERE user_id = v_b;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 28. Conexão aceita NÃO lê profile_contacts da outra pessoa'
    ELSE E'\n❌ 28. A (conectada) leu o contato de B' END;

  SELECT count(*) INTO v_n FROM public.profile_contacts WHERE user_id = v_a;
  r := r || CASE WHEN v_n = 1
    THEN E'\n✅ 29. A pessoa continua lendo o próprio contato'
    ELSE E'\n❌ 29. A não leu o próprio contato (' || v_n || ')' END;

  RESET ROLE;
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_adm, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_n FROM public.profile_contacts WHERE user_id = v_b;
  r := r || CASE WHEN v_n = 1
    THEN E'\n✅ 30. Admin lê profile_contacts'
    ELSE E'\n❌ 30. Admin não leu o contato de B' END;

  -- =========================================================
  -- Visitante sem login
  -- =========================================================
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE anon;

  BEGIN
    PERFORM public.send_connection_request(v_a, v_ok_msg);
    r := r || E'\n❌ 31. Visitante sem login chamou send_connection_request';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 31. Visitante sem login não pede conexão (42501)'
      ELSE E'\n❌ 31. Erro inesperado (' || SQLSTATE || ')' END;
  END;

  RESET ROLE;
  -- Erro proposital: desfaz TUDO o que este bloco fez e mostra o resultado
  RAISE EXCEPTION 'RESULTADO DO TESTE (nada foi gravado — este erro é proposital):%', r;
END;
$teste$;

ROLLBACK;
