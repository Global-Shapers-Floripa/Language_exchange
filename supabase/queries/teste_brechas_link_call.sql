-- TESTE DE BRECHAS do link da call — rodar DEPOIS de aplicar a migration
-- 20261211120000_call_meeting_link.sql
--
-- Simula usuários comuns (SET LOCAL ROLE authenticated + JWT falso via
-- set_config) e tenta as brechas. NADA fica gravado: o bloco termina com um
-- erro de propósito, que desfaz tudo — e o resultado aparece na mensagem
-- desse erro ("RESULTADO DO TESTE ..."). ✅ = comportamento certo, ❌ = problema.
--
-- Contas: A e B = as duas contas aprovadas do hub E2E-TEST (as da suíte
-- Playwright), conectadas entre si. Dentro do teste é criada (e depois
-- desfeita) uma conta aprovada C, de fora do convite (e-mail
-- @example.invalid, hub E2E-TEST), e quatro convites A→B:
--   v_ok    confirmado, daqui a 2 dias, sem link
--   v_zoom  confirmado, daqui a 3 dias, sem link (testa subdomínio do Zoom)
--   v_pend  pendente
--   v_past  confirmado, mas já terminou

BEGIN;

DO $teste$
DECLARE
  v_a uuid;                          -- conta E2E 1 (aprovada)
  v_b uuid;                          -- conta E2E 2 (aprovada, conectada com A)
  v_c uuid := gen_random_uuid();     -- conta aprovada fictícia, fora do convite
  v_ok uuid;
  v_zoom uuid;
  v_pend uuid;
  v_past uuid;
  v_t_ok timestamptz := date_trunc('minute', now()) + interval '2 days';
  v_t_zoom timestamptz := date_trunc('minute', now()) + interval '3 days';
  v_t_pend timestamptz := date_trunc('minute', now()) + interval '4 days';
  v_t_past timestamptz := date_trunc('minute', now()) - interval '1 day';
  v_before public.call_invites;
  v_after public.call_invites;
  v_n integer;
  v_link text;
  v_i integer := 0;
  r text := '';
  v_invalid text[] := ARRAY[
    'javascript:alert(1)',
    'http://meet.google.com/abc-defg-hij',
    'https://evil.example.com/abc',
    'https://meet.google.com.evil.example.com/abc',
    'https://evilzoom.us/j/1',
    'https://meet.google.com@evil.example.com/abc',
    'https://meet.google.com/abc def',
    'https://meet.google.com/"><script>',
    'https://meet.google.com/' || repeat('a', 500),
    ''
  ];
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
    (v_c, 'authenticated', 'authenticated', 'teste-forado-convite-' || v_c || '@example.invalid');
  INSERT INTO public.profiles (id, full_name, hub, is_approved) VALUES
    (v_c, 'Teste fora do convite', 'E2E-TEST', true);

  -- Um convite pendente do par A/B que já exista impediria v_pend (índice
  -- de 1 pendente por par) — some só dentro desta transação
  DELETE FROM public.call_invites
  WHERE status = 'pendente'
    AND LEAST(sender_id, receiver_id) = LEAST(v_a, v_b)
    AND GREATEST(sender_id, receiver_id) = GREATEST(v_a, v_b);

  INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, status, chosen_time, updated_at)
  VALUES (v_a, v_b, ARRAY[v_t_ok], 'confirmado', v_t_ok, now() - interval '1 hour')
  RETURNING id INTO v_ok;
  INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, status, chosen_time)
  VALUES (v_a, v_b, ARRAY[v_t_zoom], 'confirmado', v_t_zoom)
  RETURNING id INTO v_zoom;
  INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, status)
  VALUES (v_a, v_b, ARRAY[v_t_pend], 'pendente')
  RETURNING id INTO v_pend;
  INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, status, chosen_time)
  VALUES (v_a, v_b, ARRAY[v_t_past], 'confirmado', v_t_past)
  RETURNING id INTO v_past;

  SELECT * INTO v_before FROM public.call_invites WHERE id = v_ok;

  -- =========================================================
  -- Anônimo (sem login)
  -- =========================================================
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;

  BEGIN
    PERFORM public.set_call_meeting_link(v_ok, 'https://meet.google.com/abc-defg-hij');
    r := r || E'\n❌ 1. Anônimo conseguiu chamar a função';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 1. Anônimo não executa a função (sem permissão)'
      ELSE E'\n❌ 1. Anônimo barrado, mas com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  RESET ROLE;

  -- =========================================================
  -- Conta C (fora do convite)
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.set_call_meeting_link(v_ok, 'https://meet.google.com/abc-defg-hij');
    r := r || E'\n❌ 2. Pessoa de fora gravou link na call dos outros';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CL403'
      THEN E'\n✅ 2. Pessoa de fora não grava link (CL403)'
      ELSE E'\n❌ 2. Pessoa de fora barrada com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  RESET ROLE;

  -- =========================================================
  -- Conta A (participante)
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- UPDATE direto continua sem policy: nada muda
  BEGIN
    UPDATE public.call_invites SET meeting_link = 'https://meet.google.com/abc-defg-hij' WHERE id = v_ok;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 3. UPDATE direto do link bloqueado (0 linhas)'
      ELSE E'\n❌ 3. UPDATE direto do link FUNCIONOU' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 3. UPDATE direto do link bloqueado (' || SQLERRM || ')';
  END;

  BEGIN
    UPDATE public.call_invites
    SET status = 'cancelado', chosen_time = NULL, receiver_id = v_c
    WHERE id = v_ok;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 4. UPDATE direto de status/horário/participante bloqueado (0 linhas)'
      ELSE E'\n❌ 4. UPDATE direto de status/horário/participante FUNCIONOU' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 4. UPDATE direto de status/horário/participante bloqueado (' || SQLERRM || ')';
  END;

  -- Links inválidos
  FOREACH v_link IN ARRAY v_invalid LOOP
    v_i := v_i + 1;
    BEGIN
      PERFORM public.set_call_meeting_link(v_ok, v_link);
      r := r || E'\n❌ 5.' || v_i || '. Link inválido ACEITO: ' || left(v_link, 60);
    EXCEPTION WHEN OTHERS THEN
      r := r || CASE WHEN SQLSTATE = 'CL422'
        THEN E'\n✅ 5.' || v_i || '. Link inválido recusado: ' || left(v_link, 60)
        ELSE E'\n❌ 5.' || v_i || '. Link inválido recusado com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
    END;
  END LOOP;

  BEGIN
    PERFORM public.set_call_meeting_link(v_ok, NULL);
    r := r || E'\n❌ 6. Link NULL aceito';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CL422'
      THEN E'\n✅ 6. Link NULL recusado (CL422)'
      ELSE E'\n❌ 6. Link NULL recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  -- Convite pendente e call que já terminou
  BEGIN
    PERFORM public.set_call_meeting_link(v_pend, 'https://meet.google.com/abc-defg-hij');
    r := r || E'\n❌ 7. Link gravado em convite PENDENTE';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CL410'
      THEN E'\n✅ 7. Convite pendente não aceita link por aqui (CL410)'
      ELSE E'\n❌ 7. Pendente recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    PERFORM public.set_call_meeting_link(v_past, 'https://meet.google.com/abc-defg-hij');
    r := r || E'\n❌ 8. Link gravado em call que JÁ TERMINOU';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CL410'
      THEN E'\n✅ 8. Call que já terminou não aceita link (CL410)'
      ELSE E'\n❌ 8. Call terminada recusada com erro inesperado (' || SQLSTATE || ')' END;
  END;

  -- Subdomínio do Zoom com parâmetros
  BEGIN
    PERFORM public.set_call_meeting_link(v_zoom, '  https://us02web.zoom.us/j/123456789?pwd=abc  ');
    SELECT meeting_link INTO v_link FROM public.call_invites WHERE id = v_zoom;
    r := r || CASE WHEN v_link = 'https://us02web.zoom.us/j/123456789?pwd=abc'
      THEN E'\n✅ 9. Link do Zoom (subdomínio) aceito, sem os espaços'
      ELSE E'\n❌ 9. Link do Zoom gravado diferente: ' || coalesce(v_link, 'NULL') END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 9. Link do Zoom recusado (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  RESET ROLE;

  -- =========================================================
  -- Conta B (a outra participante) grava o link da call v_ok
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    SELECT * INTO v_after FROM public.set_call_meeting_link(v_ok, 'https://meet.google.com/abc-defg-hij');
    r := r || CASE WHEN v_after.meeting_link = 'https://meet.google.com/abc-defg-hij'
      THEN E'\n✅ 10. Participante B gravou o link do Meet'
      ELSE E'\n❌ 10. Função não devolveu o link gravado' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 10. Participante B NÃO conseguiu gravar (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  RESET ROLE;

  -- Só o link mudou (conferido como postgres, linha inteira)
  SELECT * INTO v_after FROM public.call_invites WHERE id = v_ok;
  r := r || CASE WHEN (to_jsonb(v_after) - 'meeting_link') = (to_jsonb(v_before) - 'meeting_link')
    THEN E'\n✅ 11. Só meeting_link mudou (status, horário, participantes e updated_at iguais)'
    ELSE E'\n❌ 11. Outras colunas mudaram: ' || ((to_jsonb(v_after) - 'meeting_link')::text) END;

  -- =========================================================
  -- Conta A tenta sobrescrever o link que B gravou
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.set_call_meeting_link(v_ok, 'https://meet.jit.si/OutraSala');
    r := r || E'\n❌ 12. Link já gravado foi SOBRESCRITO';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CL409'
      THEN E'\n✅ 12. Link já gravado não é sobrescrito (CL409)'
      ELSE E'\n❌ 12. Sobrescrever recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  RESET ROLE;

  -- =========================================================
  -- Conexão desfeita: nada de gravar link
  -- =========================================================
  DELETE FROM public.connection_requests
  WHERE status = 'aceito'
    AND ((sender_id = v_a AND receiver_id = v_b) OR (sender_id = v_b AND receiver_id = v_a));
  UPDATE public.call_invites SET meeting_link = NULL WHERE id = v_zoom;

  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.set_call_meeting_link(v_zoom, 'https://meet.jit.si/LanguageExchangeGSF-abc');
    r := r || E'\n❌ 13. Link gravado sem conexão aceita';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 13. Sem conexão aceita não grava link (42501)'
      ELSE E'\n❌ 13. Sem conexão recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  RESET ROLE;
  -- Erro proposital: desfaz TUDO o que este bloco fez e mostra o resultado
  RAISE EXCEPTION 'RESULTADO DO TESTE (nada foi gravado — este erro é proposital):%', r;
END;
$teste$;

ROLLBACK;
