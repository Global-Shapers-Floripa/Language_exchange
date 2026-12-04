-- TESTE DE BRECHAS de "Não pratiquei" e "Editar sessão" — rodar DEPOIS de
-- aplicar as migrations 20261213120000_call_outcomes.sql e
-- 20261213120100_session_edit.sql
--
-- Simula usuários comuns (SET LOCAL ROLE authenticated + JWT falso via
-- set_config) e tenta as brechas. NADA fica gravado: o bloco termina com um
-- erro de propósito, que desfaz tudo — e o resultado aparece na mensagem
-- desse erro ("RESULTADO DO TESTE ..."). ✅ = comportamento certo, ❌ = problema.
--
-- Contas: A e B = as duas contas aprovadas do hub E2E-TEST (as da suíte
-- Playwright), conectadas entre si. Dentro do teste são criadas (e depois
-- desfeitas) duas contas fictícias (e-mail @example.invalid, hub E2E-TEST):
-- C, aprovada e de fora de tudo, e D, admin.
--
-- Parte 1 (call_outcomes) — convites A→B:
--   v_past    confirmado, já terminou ontem
--   v_future  confirmado, daqui a 2 dias
--   v_now     confirmado, começou há 10 min e ainda não terminou (30 min)
-- Parte 2 (sessions) — sessões de A com B:
--   s_priv  privada · s_pub  pública (com 1 curtida de B) · s_pend  aguardando

BEGIN;

DO $teste$
DECLARE
  v_a uuid;                          -- conta E2E 1 (aprovada)
  v_b uuid;                          -- conta E2E 2 (aprovada, conectada com A)
  v_c uuid := gen_random_uuid();     -- aprovada, fora da call e da sessão
  v_d uuid := gen_random_uuid();     -- admin
  v_past uuid;
  v_future uuid;
  v_now uuid;
  s_priv uuid;
  s_pub uuid;
  s_pend uuid;
  v_n integer;
  v_status text;
  v_text text;
  v_photo text := 'https://ndiadfadpicgppzvlynk.supabase.co/storage/v1/object/public/session-proofs/sessions/session_';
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

  INSERT INTO auth.users (id, aud, role, email) VALUES
    (v_c, 'authenticated', 'authenticated', 'teste-fora-' || v_c || '@example.invalid'),
    (v_d, 'authenticated', 'authenticated', 'teste-admin-' || v_d || '@example.invalid');
  INSERT INTO public.profiles (id, full_name, hub, is_approved) VALUES
    (v_c, 'Teste fora', 'E2E-TEST', true),
    (v_d, 'Teste admin', 'E2E-TEST', true);
  UPDATE public.profiles SET is_admin = true, is_approved = true WHERE id = v_d;
  UPDATE public.profiles SET is_approved = true WHERE id = v_c;

  INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, status, chosen_time, duration_minutes)
  VALUES (v_a, v_b, ARRAY[date_trunc('minute', now()) - interval '1 day'], 'confirmado',
          date_trunc('minute', now()) - interval '1 day', 30)
  RETURNING id INTO v_past;
  INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, status, chosen_time, duration_minutes)
  VALUES (v_a, v_b, ARRAY[date_trunc('minute', now()) + interval '2 days'], 'confirmado',
          date_trunc('minute', now()) + interval '2 days', 30)
  RETURNING id INTO v_future;
  INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, status, chosen_time, duration_minutes)
  VALUES (v_a, v_b, ARRAY[date_trunc('minute', now()) - interval '10 minutes'], 'confirmado',
          date_trunc('minute', now()) - interval '10 minutes', 30)
  RETURNING id INTO v_now;

  INSERT INTO public.sessions (user_id, partner_id, date, duration, languages, notes, status)
  VALUES (v_a, v_b, '2026-11-20', 45, 'pt', 'teste brechas privada', 'privada')
  RETURNING id INTO s_priv;
  INSERT INTO public.sessions (user_id, partner_id, date, duration, languages, notes, status)
  VALUES (v_a, v_b, '2026-11-21', 45, 'pt', 'teste brechas publica', 'publica')
  RETURNING id INTO s_pub;
  INSERT INTO public.sessions (user_id, partner_id, date, duration, languages, notes, status)
  VALUES (v_a, v_b, '2026-11-22', 45, 'pt', 'teste brechas aguardando', 'pendente_aprovacao')
  RETURNING id INTO s_pend;
  INSERT INTO public.session_reactions (session_id, user_id) VALUES (s_pub, v_b);


  -- #########################################################
  -- PARTE 1 — NÃO PRATIQUEI (call_outcomes)
  -- #########################################################

  -- ===== Anônimo =====
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;

  BEGIN
    PERFORM 1 FROM public.call_outcomes;
    r := r || E'\n❌ 1. Anônimo conseguiu ler call_outcomes';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 1. Anônimo não lê call_outcomes (' || SQLSTATE || ')';
  END;

  RESET ROLE;

  -- ===== C (fora da call) =====
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    INSERT INTO public.call_outcomes (call_id, user_id, reason) VALUES (v_past, v_c, 'eu_nao_pude');
    r := r || E'\n❌ 2. Não-participante GRAVOU resposta numa call dos outros';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 2. Não-participante não grava resposta (42501)'
      ELSE E'\n❌ 2. Não-participante barrado com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  RESET ROLE;

  -- ===== A (participante) =====
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    INSERT INTO public.call_outcomes (call_id, user_id, reason) VALUES (v_future, v_a, 'remarcamos');
    r := r || E'\n❌ 3. Respondeu ANTES da call';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 3. Não responde antes da call (42501)'
      ELSE E'\n❌ 3. Antes da call barrado com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  BEGIN
    INSERT INTO public.call_outcomes (call_id, user_id, reason) VALUES (v_now, v_a, 'remarcamos');
    r := r || E'\n❌ 4. Respondeu com a call AINDA ACONTECENDO';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 4. Não responde durante a call (42501)'
      ELSE E'\n❌ 4. Durante a call barrado com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  BEGIN
    INSERT INTO public.call_outcomes (call_id, user_id, reason) VALUES (v_past, v_b, 'outro_nao_apareceu');
    r := r || E'\n❌ 5. A gravou resposta EM NOME DE B';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 5. Não grava resposta em nome da outra pessoa (42501)'
      ELSE E'\n❌ 5. Em nome de outra pessoa barrado com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  BEGIN
    INSERT INTO public.call_outcomes (call_id, user_id, reason, created_at)
    VALUES (v_past, v_a, 'eu_nao_pude', now() - interval '1 year');
    r := r || E'\n❌ 6. Gravou created_at escolhido pelo cliente';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 6. Não escolhe created_at (sem permissão na coluna)'
      ELSE E'\n❌ 6. created_at barrado com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  BEGIN
    INSERT INTO public.call_outcomes (call_id, user_id, reason, reason_text)
    VALUES (v_past, v_a, 'eu_nao_pude', 'texto fora do Outro');
    r := r || E'\n❌ 7. Aceitou texto com motivo diferente de "Outro"';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '23514'
      THEN E'\n✅ 7. Texto só com motivo "Outro" (CHECK)'
      ELSE E'\n❌ 7. Texto fora do Outro barrado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    INSERT INTO public.call_outcomes (call_id, user_id, reason, reason_text)
    VALUES (v_past, v_a, 'outro', repeat('a', 301));
    r := r || E'\n❌ 8. Aceitou texto com mais de 300 caracteres';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '23514'
      THEN E'\n✅ 8. Texto com mais de 300 caracteres recusado (CHECK)'
      ELSE E'\n❌ 8. Texto longo barrado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    INSERT INTO public.call_outcomes (call_id, user_id, reason) VALUES (v_past, v_a, 'motivo_inventado');
    r := r || E'\n❌ 9. Aceitou motivo fora da lista';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '23514'
      THEN E'\n✅ 9. Motivo fora da lista recusado (CHECK)'
      ELSE E'\n❌ 9. Motivo inventado barrado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    INSERT INTO public.call_outcomes (call_id, user_id, reason, reason_text)
    VALUES (v_past, v_a, 'outro', 'A internet caiu dos dois lados');
    r := r || E'\n✅ 10. Participante A respondeu depois da call';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 10. Participante A NÃO conseguiu responder (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  BEGIN
    INSERT INTO public.call_outcomes (call_id, user_id, reason) VALUES (v_past, v_a, 'remarcamos');
    r := r || E'\n❌ 11. A respondeu DUAS VEZES';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '23505'
      THEN E'\n✅ 11. Não responde duas vezes (23505)'
      ELSE E'\n❌ 11. Segunda resposta barrada com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    UPDATE public.call_outcomes SET reason = 'remarcamos' WHERE call_id = v_past;
    r := r || E'\n❌ 12. UPDATE da resposta FUNCIONOU';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 12. Resposta não pode ser alterada (' || SQLSTATE || ')';
  END;

  BEGIN
    DELETE FROM public.call_outcomes WHERE call_id = v_past;
    r := r || E'\n❌ 13. DELETE da resposta FUNCIONOU';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 13. Resposta não pode ser apagada (' || SQLSTATE || ')';
  END;

  SELECT count(*) INTO v_n FROM public.call_outcomes WHERE call_id = v_past;
  r := r || CASE WHEN v_n = 1
    THEN E'\n✅ 14. A lê a própria resposta'
    ELSE E'\n❌ 14. A vê ' || v_n || ' respostas (esperado 1)' END;

  RESET ROLE;

  -- ===== B (a outra participante) =====
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_n FROM public.call_outcomes WHERE call_id = v_past;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 15. B não lê a resposta de A'
    ELSE E'\n❌ 15. B LEU a resposta de A' END;

  BEGIN
    INSERT INTO public.call_outcomes (call_id, user_id, reason) VALUES (v_past, v_b, 'outro_nao_apareceu');
    r := r || E'\n✅ 16. B também responde (a resposta de A não bloqueia a de B)';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 16. B NÃO conseguiu responder (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  RESET ROLE;

  -- ===== C e D leem =====
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.call_outcomes WHERE call_id = v_past;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 17. Pessoa de fora não lê respostas'
    ELSE E'\n❌ 17. Pessoa de fora LEU ' || v_n || ' respostas' END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.call_outcomes WHERE call_id = v_past;
  r := r || CASE WHEN v_n = 2
    THEN E'\n✅ 18. Admin lê as duas respostas'
    ELSE E'\n❌ 18. Admin vê ' || v_n || ' respostas (esperado 2)' END;
  RESET ROLE;


  -- #########################################################
  -- PARTE 2 — EDITAR SESSÃO (sessions)
  -- #########################################################

  -- ===== B (parceiro) tenta editar a sessão de A =====
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    UPDATE public.sessions SET notes = 'editada pelo parceiro', duration = 999
    WHERE id IN (s_priv, s_pub, s_pend);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 19. Parceiro não edita a sessão do outro (0 linhas)'
      ELSE E'\n❌ 19. Parceiro EDITOU ' || v_n || ' sessões do outro' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 19. Parceiro não edita a sessão do outro (' || SQLSTATE || ')';
  END;

  RESET ROLE;

  -- ===== C (de fora) =====
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    UPDATE public.sessions SET notes = 'editada por estranho' WHERE id IN (s_priv, s_pub, s_pend);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 20. Pessoa de fora não edita sessão (0 linhas)'
      ELSE E'\n❌ 20. Pessoa de fora EDITOU ' || v_n || ' sessões' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 20. Pessoa de fora não edita sessão (' || SQLSTATE || ')';
  END;

  RESET ROLE;

  -- ===== A (dona) =====
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    UPDATE public.sessions SET partner_id = v_c WHERE id = s_priv;
    r := r || E'\n❌ 21. Dona TROCOU o parceiro';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 21. Não troca o parceiro (42501)'
      ELSE E'\n❌ 21. Troca de parceiro barrada com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    UPDATE public.sessions SET user_id = v_b WHERE id = s_priv;
    r := r || E'\n❌ 22. Dona passou a sessão para outra pessoa';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 22. Não troca o dono (42501)'
      ELSE E'\n❌ 22. Troca de dono barrada com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    UPDATE public.sessions SET created_at = now() - interval '5 years' WHERE id = s_priv;
    r := r || E'\n❌ 23. Dona mudou created_at';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 23. Coluna fora da lista (created_at) não muda (42501)'
      ELSE E'\n❌ 23. created_at barrado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    UPDATE public.sessions SET status = 'publica' WHERE id = s_priv;
    r := r || E'\n❌ 24. Dona tornou a sessão PÚBLICA sem o parceiro';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 24. Privada não vira pública sem o parceiro (42501)'
      ELSE E'\n❌ 24. Privada→pública barrada com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    UPDATE public.sessions
    SET date = '2026-11-25', duration = 50, languages = 'pt, en', notes = 'editada', session_photo_url = v_photo || v_a || '_1_abc.jpg'
    WHERE id = s_priv;
    SELECT status INTO v_status FROM public.sessions WHERE id = s_priv;
    r := r || CASE WHEN v_status = 'privada'
      THEN E'\n✅ 25. Dona editou a sessão privada (continua privada)'
      ELSE E'\n❌ 25. Privada editada ficou com status ' || coalesce(v_status, 'NULL') END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 25. Dona NÃO conseguiu editar a privada (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  BEGIN
    UPDATE public.sessions SET session_photo_url = 'https://evil.example.com/x.jpg' WHERE id = s_priv;
    r := r || E'\n❌ 26. Aceitou foto de fora do Storage';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '23514'
      THEN E'\n✅ 26. Foto de fora do Storage recusada (CHECK de URL)'
      ELSE E'\n❌ 26. Foto de fora barrada com erro inesperado (' || SQLSTATE || ')' END;
  END;

  -- Pública: o cliente manda status 'publica' de propósito, o banco tem que
  -- trocar para 'pendente_aprovacao' sozinho
  BEGIN
    UPDATE public.sessions SET notes = 'pública editada', status = 'publica' WHERE id = s_pub;
    SELECT status INTO v_status FROM public.sessions WHERE id = s_pub;
    r := r || CASE WHEN v_status = 'pendente_aprovacao'
      THEN E'\n✅ 27. Pública editada voltou para aguardando aprovação (forçado no servidor)'
      ELSE E'\n❌ 27. Pública editada ficou com status ' || coalesce(v_status, 'NULL') END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 27. Dona NÃO conseguiu editar a pública (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  RESET ROLE;
  -- Parceiro "aprovou" de novo — e a sessão passa a TER foto, senão o teste
  -- 28 tiraria uma foto que não existe (NULL → NULL não é mudança)
  UPDATE public.sessions
  SET status = 'publica', session_photo_url = v_photo || v_a || '_2_def.jpg'
  WHERE id = s_pub;
  SET LOCAL ROLE authenticated;

  BEGIN
    UPDATE public.sessions SET session_photo_url = NULL WHERE id = s_pub;
    SELECT status INTO v_status FROM public.sessions WHERE id = s_pub;
    r := r || CASE WHEN v_status = 'pendente_aprovacao'
      THEN E'\n✅ 28. Remover a foto de uma pública também volta para aguardando'
      ELSE E'\n❌ 28. Pública sem foto ficou com status ' || coalesce(v_status, 'NULL') END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 28. Remover foto da pública falhou (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  RESET ROLE;
  UPDATE public.sessions SET status = 'publica' WHERE id = s_pub;
  SET LOCAL ROLE authenticated;

  -- Descrição apagada (texto → NULL) também é mudança visível
  BEGIN
    UPDATE public.sessions SET notes = NULL WHERE id = s_pub;
    SELECT status INTO v_status FROM public.sessions WHERE id = s_pub;
    r := r || CASE WHEN v_status = 'pendente_aprovacao'
      THEN E'\n✅ 28b. Apagar a descrição de uma pública também volta para aguardando'
      ELSE E'\n❌ 28b. Pública sem descrição ficou com status ' || coalesce(v_status, 'NULL') END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 28b. Apagar descrição da pública falhou (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  RESET ROLE;
  UPDATE public.sessions SET status = 'publica' WHERE id = s_pub;
  SET LOCAL ROLE authenticated;

  BEGIN
    UPDATE public.sessions SET status = 'publica' WHERE id = s_pub;   -- nada visível mudou
    SELECT status INTO v_status FROM public.sessions WHERE id = s_pub;
    r := r || CASE WHEN v_status = 'publica'
      THEN E'\n✅ 29. Salvar sem mudar nada visível mantém pública'
      ELSE E'\n❌ 29. Salvar sem mudança deixou status ' || coalesce(v_status, 'NULL') END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 29. Salvar sem mudança falhou (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  BEGIN
    UPDATE public.sessions SET status = 'privada', notes = 'agora privada' WHERE id = s_pub;
    SELECT status INTO v_status FROM public.sessions WHERE id = s_pub;
    r := r || CASE WHEN v_status = 'privada'
      THEN E'\n✅ 30. Pública → privada direto, sem aprovação'
      ELSE E'\n❌ 30. Pública → privada ficou ' || coalesce(v_status, 'NULL') END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 30. Pública → privada falhou (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  BEGIN
    UPDATE public.sessions SET duration = 60, notes = 'aguardando editada' WHERE id = s_pend;
    SELECT status INTO v_status FROM public.sessions WHERE id = s_pend;
    r := r || CASE WHEN v_status = 'pendente_aprovacao'
      THEN E'\n✅ 31. Aguardando editada continua aguardando'
      ELSE E'\n❌ 31. Aguardando editada ficou ' || coalesce(v_status, 'NULL') END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 31. Editar aguardando falhou (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  RESET ROLE;

  -- Curtida continua lá (conferido como postgres)
  SELECT count(*) INTO v_n FROM public.session_reactions WHERE session_id = s_pub AND user_id = v_b;
  r := r || CASE WHEN v_n = 1
    THEN E'\n✅ 32. Curtida da sessão continua depois das edições'
    ELSE E'\n❌ 32. Curtida SUMIU' END;

  -- Nada mudou nas sessões que o parceiro e a pessoa de fora tentaram editar
  SELECT notes INTO v_text FROM public.sessions WHERE id = s_pend;
  r := r || CASE WHEN v_text = 'aguardando editada'
    THEN E'\n✅ 33. Só as edições da dona ficaram (nenhum rastro do parceiro/estranho)'
    ELSE E'\n❌ 33. Nota inesperada: ' || coalesce(v_text, 'NULL') END;

  -- Erro proposital: desfaz TUDO o que este bloco fez e mostra o resultado
  RAISE EXCEPTION 'RESULTADO DO TESTE (nada foi gravado — este erro é proposital):%', r;
END;
$teste$;

ROLLBACK;
