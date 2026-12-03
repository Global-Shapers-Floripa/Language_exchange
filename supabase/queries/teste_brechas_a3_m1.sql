-- TESTE DAS BRECHAS A3 e M1 — rodar DEPOIS de aplicar a migration
-- 20261208120000_approved_only_reads_and_session_guard.sql
--
-- Simula usuários comuns (SET LOCAL ROLE authenticated + JWT falso via
-- set_config) e tenta as brechas. NADA fica gravado: o bloco termina com um
-- erro de propósito, que desfaz tudo — e o resultado aparece na mensagem
-- desse erro ("RESULTADO DO TESTE ..."). ✅ = comportamento certo, ❌ = problema.
--
-- Contas: A e B = as duas contas aprovadas do hub E2E-TEST (as da suíte
-- Playwright), conectadas entre si. Dentro do teste são criadas (e depois
-- desfeitas) uma conta PENDENTE (P) e uma conta APROVADA SEM CONEXÃO com A
-- (C), ambas com e-mail @example.invalid e hub E2E-TEST, além de uma sessão
-- pública A→B com uma curtida de B, para haver o que ler.

BEGIN;

DO $teste$
DECLARE
  v_a uuid;                          -- conta E2E 1 (aprovada)
  v_b uuid;                          -- conta E2E 2 (aprovada, conectada com A)
  v_p uuid := gen_random_uuid();     -- conta pendente fictícia
  v_c uuid := gen_random_uuid();     -- conta aprovada fictícia, sem conexão com A
  v_pub uuid;                        -- sessão pública A→B criada para o teste
  v_s uuid;                          -- sessão criada por A durante o teste
  v_esperado integer;
  v_n integer;
  v_status text;
  r text := '';
BEGIN
  -- =========================================================
  -- Preparação (como postgres — o trigger novo não vale aqui)
  -- =========================================================
  SELECT id INTO v_a FROM public.profiles
  WHERE hub = 'E2E-TEST' AND is_approved ORDER BY created_at LIMIT 1;
  SELECT id INTO v_b FROM public.profiles
  WHERE hub = 'E2E-TEST' AND is_approved AND id <> v_a ORDER BY created_at LIMIT 1;
  IF v_b IS NULL THEN
    RAISE EXCEPTION 'Preciso de 2 perfis aprovados no hub E2E-TEST para testar.';
  END IF;

  -- A e B precisam estar conectados (a suíte E2E já deixa assim)
  IF NOT EXISTS (
    SELECT 1 FROM public.connection_requests
    WHERE status = 'aceito'
      AND ((sender_id = v_a AND receiver_id = v_b) OR (sender_id = v_b AND receiver_id = v_a))
  ) THEN
    INSERT INTO public.connection_requests (sender_id, receiver_id, status)
    VALUES (v_a, v_b, 'aceito');
  END IF;

  INSERT INTO auth.users (id, aud, role, email) VALUES
    (v_p, 'authenticated', 'authenticated', 'teste-pendente-' || v_p || '@example.invalid'),
    (v_c, 'authenticated', 'authenticated', 'teste-semconexao-' || v_c || '@example.invalid');

  INSERT INTO public.profiles (id, full_name, hub, is_approved) VALUES
    (v_p, 'Teste pendente', 'E2E-TEST', false),
    (v_c, 'Teste sem conexão', 'E2E-TEST', true);

  INSERT INTO public.sessions (user_id, partner_id, status, notes)
  VALUES (v_a, v_b, 'publica', 'teste de brechas')
  RETURNING id INTO v_pub;

  INSERT INTO public.session_reactions (session_id, user_id) VALUES (v_pub, v_b);

  -- =========================================================
  -- Conta PENDENTE (P)
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_p, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    SELECT count(*) INTO v_n FROM public.profiles WHERE id <> v_p;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 1. Pendente NÃO vê perfis de outras pessoas'
      ELSE E'\n❌ 1. Pendente vê ' || v_n || ' perfis de outras pessoas' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 1. Erro ao ler perfis como pendente (' || SQLERRM || ')';
  END;

  BEGIN
    SELECT count(*) INTO v_n FROM public.profiles WHERE id = v_p;
    r := r || CASE WHEN v_n = 1
      THEN E'\n✅ 2. Pendente vê o PRÓPRIO perfil (login e tela de pendente funcionam)'
      ELSE E'\n❌ 2. Pendente NÃO vê o próprio perfil' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 2. Erro ao ler o próprio perfil (' || SQLERRM || ')';
  END;

  BEGIN
    SELECT count(*) INTO v_n FROM public.sessions;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 3. Pendente NÃO vê sessões (nem as públicas)'
      ELSE E'\n❌ 3. Pendente vê ' || v_n || ' sessões' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 3. Erro ao ler sessões como pendente (' || SQLERRM || ')';
  END;

  BEGIN
    SELECT count(*) INTO v_n FROM public.session_reactions;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 4. Pendente NÃO vê curtidas'
      ELSE E'\n❌ 4. Pendente vê ' || v_n || ' curtidas' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 4. Erro ao ler curtidas como pendente (' || SQLERRM || ')';
  END;

  BEGIN
    SELECT count(*) INTO v_n FROM public.badge_sessions_count_holders;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 5. Pendente NÃO vê as insígnias (views)'
      ELSE E'\n❌ 5. Pendente vê ' || v_n || ' linhas de insígnias' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 5. Erro ao ler insígnias como pendente (' || SQLERRM || ')';
  END;

  BEGIN
    UPDATE public.profiles SET preferred_language = 'es' WHERE id = v_p;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 1
      THEN E'\n✅ 6. Pendente troca o próprio idioma (seletor de idioma funciona)'
      ELSE E'\n❌ 6. Pendente NÃO conseguiu trocar o próprio idioma' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 6. Pendente NÃO conseguiu trocar o próprio idioma (' || SQLERRM || ')';
  END;

  BEGIN
    INSERT INTO public.sessions (user_id, partner_id, status) VALUES (v_p, v_b, 'privada');
    r := r || E'\n❌ 7. Pendente CONSEGUIU registrar sessão';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 7. Pendente não registra sessão (' || SQLERRM || ')';
  END;

  BEGIN
    INSERT INTO public.session_reactions (session_id, user_id) VALUES (v_pub, v_p);
    r := r || E'\n❌ 8. Pendente CONSEGUIU curtir uma sessão';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 8. Pendente não curte sessão (' || SQLERRM || ')';
  END;

  -- =========================================================
  -- Conta APROVADA (A) — leitura
  -- =========================================================
  RESET ROLE;
  SELECT count(*) INTO v_esperado FROM public.profiles WHERE is_approved AND id <> v_a;
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    SELECT count(*) INTO v_n FROM public.profiles WHERE id <> v_a;
    r := r || CASE WHEN v_n = v_esperado
      THEN E'\n✅ 9. Aprovada vê todos os ' || v_n || ' perfis aprovados'
      ELSE E'\n❌ 9. Aprovada vê ' || v_n || ' perfis, esperado ' || v_esperado END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 9. Erro ao ler perfis como aprovada (' || SQLERRM || ')';
  END;

  RESET ROLE;
  SELECT count(*) INTO v_esperado FROM public.sessions WHERE status = 'publica';
  SET LOCAL ROLE authenticated;

  BEGIN
    SELECT count(*) INTO v_n FROM public.sessions WHERE status = 'publica';
    r := r || CASE WHEN v_n = v_esperado
      THEN E'\n✅ 10. Aprovada vê todas as ' || v_n || ' sessões públicas'
      ELSE E'\n❌ 10. Aprovada vê ' || v_n || ' sessões públicas, esperado ' || v_esperado END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 10. Erro ao ler sessões como aprovada (' || SQLERRM || ')';
  END;

  -- =========================================================
  -- Conta APROVADA (A) — escrita em sessões
  -- =========================================================
  BEGIN
    INSERT INTO public.sessions (user_id, partner_id, status) VALUES (v_a, v_b, 'publica');
    r := r || E'\n❌ 11. Sessão inserida já como "publica" FOI ACEITA';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 11. Sessão inserida já como "publica" bloqueada (' || SQLERRM || ')';
  END;

  BEGIN
    INSERT INTO public.sessions (user_id, partner_id, status) VALUES (v_a, v_c, 'privada');
    r := r || E'\n❌ 12. Sessão com parceiro SEM conexão FOI ACEITA';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 12. Sessão com parceiro sem conexão bloqueada (' || SQLERRM || ')';
  END;

  BEGIN
    INSERT INTO public.sessions (user_id, partner_id, status, notes)
    VALUES (v_a, v_b, 'privada', 'teste de brechas 2')
    RETURNING id INTO v_s;
    r := r || E'\n✅ 13. Registrar sessão com conexão aceita funcionou';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 13. Registrar sessão com conexão aceita FALHOU (' || SQLERRM || ')';
  END;

  IF v_s IS NULL THEN
    RESET ROLE;
    RAISE EXCEPTION 'RESULTADO DO TESTE (parcial — sem sessão para o resto; tudo desfeito):%', r;
  END IF;

  BEGIN
    UPDATE public.sessions SET status = 'publica' WHERE id = v_s;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 14. Dona tornar pública sozinha bloqueado (0 linhas)'
      ELSE E'\n❌ 14. Dona tornou a sessão pública SEM o parceiro' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 14. Dona tornar pública sozinha bloqueado (' || SQLERRM || ')';
  END;

  BEGIN
    UPDATE public.sessions SET status = 'pendente_aprovacao' WHERE id = v_s;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 1
      THEN E'\n✅ 15. Pedir para tornar pública funcionou'
      ELSE E'\n❌ 15. Pedir para tornar pública não mudou nada' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 15. Pedir para tornar pública FALHOU (' || SQLERRM || ')';
  END;

  -- =========================================================
  -- Conta B (parceira) — decide pela RPC e curte
  -- =========================================================
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.approve_public_session(v_s, 'publica');
    SELECT status INTO v_status FROM public.sessions WHERE id = v_s;
    r := r || CASE WHEN v_status = 'publica'
      THEN E'\n✅ 16. Parceira aprovou pela RPC e a sessão ficou pública'
      ELSE E'\n❌ 16. Depois da RPC a sessão está "' || coalesce(v_status, 'null') || '"' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 16. Aprovação pela RPC FALHOU (' || SQLERRM || ')';
  END;

  BEGIN
    INSERT INTO public.session_reactions (session_id, user_id) VALUES (v_s, v_b);
    r := r || E'\n✅ 17. Aprovada curte uma sessão que ela vê';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 17. Aprovada NÃO conseguiu curtir (' || SQLERRM || ')';
  END;

  -- =========================================================
  -- Conta A — sessão já pública
  -- =========================================================
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    UPDATE public.sessions SET notes = 'nota trocada depois de aprovada' WHERE id = v_s;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 18. Editar a nota de sessão pública bloqueado (0 linhas)'
      ELSE E'\n❌ 18. Nota de sessão pública FOI editada' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 18. Editar a nota de sessão pública bloqueado (' || SQLERRM || ')';
  END;

  BEGIN
    UPDATE public.sessions SET partner_id = v_c WHERE id = v_s;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 19. Trocar o parceiro de sessão pública bloqueado (0 linhas)'
      ELSE E'\n❌ 19. Parceiro de sessão pública FOI trocado' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 19. Trocar o parceiro de sessão pública bloqueado (' || SQLERRM || ')';
  END;

  BEGIN
    UPDATE public.sessions SET status = 'privada' WHERE id = v_s;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 1
      THEN E'\n✅ 20. Dona voltou a sessão pública para privada'
      ELSE E'\n❌ 20. Voltar para privada não mudou nada' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 20. Voltar para privada FALHOU (' || SQLERRM || ')';
  END;

  BEGIN
    DELETE FROM public.sessions WHERE id = v_s;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 1
      THEN E'\n✅ 21. Apagar sessão funcionou'
      ELSE E'\n❌ 21. Apagar sessão não apagou nada' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 21. Apagar sessão FALHOU (' || SQLERRM || ')';
  END;

  RESET ROLE;
  -- Erro proposital: desfaz TUDO o que este bloco fez e mostra o resultado
  RAISE EXCEPTION 'RESULTADO DO TESTE (nada foi gravado — este erro é proposital):%', r;
END;
$teste$;

ROLLBACK;
