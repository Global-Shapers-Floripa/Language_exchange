-- TESTE DE BRECHAS de "trocar o link da call" + link ao propor horário —
-- rodar DEPOIS de aplicar a migration 20261215120000_call_meeting_link_change.sql
--
-- Simula usuários comuns (SET LOCAL ROLE authenticated + JWT falso via
-- set_config) e tenta as brechas. NADA fica gravado: o bloco termina com um
-- erro de propósito, que desfaz tudo — e o resultado aparece na mensagem
-- desse erro ("RESULTADO DO TESTE ..."). ✅ = comportamento certo, ❌ = problema.
--
-- Contas: A e B = as duas contas aprovadas do hub E2E-TEST (as da suíte
-- Playwright), conectadas entre si. Dentro do teste é criada (e depois
-- desfeita) uma conta aprovada C, de fora do convite (e-mail
-- @example.invalid, hub E2E-TEST), e cinco convites A→B:
--   v_ok      confirmado, daqui a 2 dias, JÁ COM link do Meet
--   v_legacy  confirmado, daqui a 3 dias, com link antigo fora da regra
--             (https://example.com/...) — convite antigo continua valendo
--   v_pend    pendente
--   v_cancel  cancelado (horário no futuro)
--   v_past    confirmado, mas já terminou

BEGIN;

DO $teste$
DECLARE
  v_a uuid;                          -- conta E2E 1 (aprovada)
  v_b uuid;                          -- conta E2E 2 (aprovada, conectada com A)
  v_c uuid := gen_random_uuid();     -- conta aprovada fictícia, fora do convite
  v_ok uuid;
  v_legacy uuid;
  v_pend uuid;
  v_cancel uuid;
  v_past uuid;
  v_new uuid;
  v_t_ok timestamptz := date_trunc('minute', now()) + interval '2 days';
  v_t_legacy timestamptz := date_trunc('minute', now()) + interval '3 days';
  v_t_pend timestamptz := date_trunc('minute', now()) + interval '4 days';
  v_t_cancel timestamptz := date_trunc('minute', now()) + interval '5 days';
  v_t_past timestamptz := date_trunc('minute', now()) - interval '1 day';
  v_link_ok text := 'https://meet.google.com/abc-defg-hij';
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

  INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, status, chosen_time, meeting_link, updated_at)
  VALUES (v_a, v_b, ARRAY[v_t_ok], 'confirmado', v_t_ok, v_link_ok, now() - interval '1 hour')
  RETURNING id INTO v_ok;
  INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, status, chosen_time, meeting_link, updated_at)
  VALUES (v_a, v_b, ARRAY[v_t_legacy], 'confirmado', v_t_legacy, 'https://example.com/sala-antiga', now() - interval '2 hours')
  RETURNING id INTO v_legacy;
  INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, status)
  VALUES (v_a, v_b, ARRAY[v_t_pend], 'pendente')
  RETURNING id INTO v_pend;
  INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, status, cancelled_by, meeting_link)
  VALUES (v_a, v_b, ARRAY[v_t_cancel], 'cancelado', v_a, v_link_ok)
  RETURNING id INTO v_cancel;
  INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, status, chosen_time, meeting_link)
  VALUES (v_a, v_b, ARRAY[v_t_past], 'confirmado', v_t_past, v_link_ok)
  RETURNING id INTO v_past;

  SELECT * INTO v_before FROM public.call_invites WHERE id = v_ok;

  -- =========================================================
  -- Anônimo (sem login)
  -- =========================================================
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;

  BEGIN
    PERFORM public.set_call_meeting_link(v_ok, 'https://meet.jit.si/OutraSala');
    r := r || E'\n❌ 1. Anônimo conseguiu chamar a função';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 1. Anônimo não executa a função (sem permissão)'
      ELSE E'\n❌ 1. Anônimo barrado, mas com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  RESET ROLE;

  -- =========================================================
  -- Conta C (fora do convite) tenta trocar o link de A/B
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.set_call_meeting_link(v_ok, 'https://meet.jit.si/SalaDoIntruso');
    r := r || E'\n❌ 2. Pessoa de fora TROCOU o link da call dos outros';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CL403'
      THEN E'\n✅ 2. Pessoa de fora não troca o link (CL403)'
      ELSE E'\n❌ 2. Pessoa de fora barrada com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  RESET ROLE;

  -- =========================================================
  -- Conta B (participante) troca o link que já existia
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    SELECT * INTO v_after FROM public.set_call_meeting_link(v_ok, '  https://us02web.zoom.us/j/123456789?pwd=abc  ');
    r := r || CASE WHEN v_after.meeting_link = 'https://us02web.zoom.us/j/123456789?pwd=abc'
      THEN E'\n✅ 3. Participante B trocou o link (Zoom, sem os espaços)'
      ELSE E'\n❌ 3. Função não devolveu o link novo: ' || coalesce(v_after.meeting_link, 'NULL') END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 3. Participante B NÃO conseguiu trocar (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  RESET ROLE;

  -- =========================================================
  -- Conta A (a outra participante) troca de novo
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    SELECT * INTO v_after FROM public.set_call_meeting_link(v_ok, 'https://meet.jit.si/LanguageExchangeGSF-abc');
    r := r || CASE WHEN v_after.meeting_link = 'https://meet.jit.si/LanguageExchangeGSF-abc'
      THEN E'\n✅ 4. Participante A trocou o link de novo (Jitsi)'
      ELSE E'\n❌ 4. Função não devolveu o link novo: ' || coalesce(v_after.meeting_link, 'NULL') END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 4. Participante A NÃO conseguiu trocar (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  -- Links inválidos: recusados e o link gravado não muda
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
    r := r || E'\n❌ 6. Link NULL aceito (apagaria o link)';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CL422'
      THEN E'\n✅ 6. Link NULL recusado (CL422) — não dá para apagar o link'
      ELSE E'\n❌ 6. Link NULL recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  -- Calls não confirmadas / canceladas / terminadas
  BEGIN
    PERFORM public.set_call_meeting_link(v_pend, v_link_ok);
    r := r || E'\n❌ 7. Link gravado em convite PENDENTE (não confirmado)';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CL410'
      THEN E'\n✅ 7. Convite não confirmado não aceita link por aqui (CL410)'
      ELSE E'\n❌ 7. Pendente recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    PERFORM public.set_call_meeting_link(v_cancel, 'https://meet.jit.si/OutraSala');
    r := r || E'\n❌ 8. Link trocado em call CANCELADA';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CL410'
      THEN E'\n✅ 8. Call cancelada não troca link (CL410)'
      ELSE E'\n❌ 8. Cancelada recusada com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    PERFORM public.set_call_meeting_link(v_past, 'https://meet.jit.si/OutraSala');
    r := r || E'\n❌ 9. Link trocado em call que JÁ TERMINOU';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'CL410'
      THEN E'\n✅ 9. Call que já terminou não troca link (CL410)'
      ELSE E'\n❌ 9. Call terminada recusada com erro inesperado (' || SQLSTATE || ')' END;
  END;

  -- UPDATE direto continua sem policy: nada muda
  BEGIN
    UPDATE public.call_invites SET meeting_link = 'https://meet.jit.si/Direto' WHERE id = v_ok;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 10. UPDATE direto do link continua bloqueado (0 linhas)'
      ELSE E'\n❌ 10. UPDATE direto do link FUNCIONOU' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 10. UPDATE direto do link continua bloqueado (' || SQLERRM || ')';
  END;

  -- Convite antigo com link fora da regra: a participante troca por um válido
  BEGIN
    SELECT * INTO v_after FROM public.set_call_meeting_link(v_legacy, v_link_ok);
    r := r || CASE WHEN v_after.meeting_link = v_link_ok
      THEN E'\n✅ 11. Link antigo (fora da regra) trocado por um do Meet'
      ELSE E'\n❌ 11. Troca do link antigo devolveu: ' || coalesce(v_after.meeting_link, 'NULL') END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 11. Não trocou o link antigo (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  RESET ROLE;

  -- Só o link mudou (conferido como postgres, linha inteira) — inclusive
  -- updated_at, que o lembrete de 1 hora usa
  SELECT * INTO v_after FROM public.call_invites WHERE id = v_ok;
  r := r || CASE WHEN v_after.meeting_link = 'https://meet.jit.si/LanguageExchangeGSF-abc'
      AND (to_jsonb(v_after) - 'meeting_link') = (to_jsonb(v_before) - 'meeting_link')
    THEN E'\n✅ 12. Depois das trocas só meeting_link mudou (updated_at, status, horário, participantes iguais)'
    ELSE E'\n❌ 12. Outras colunas mudaram ou o link final está errado: ' || to_jsonb(v_after)::text END;
  r := r || CASE WHEN v_after.updated_at = v_before.updated_at
    THEN E'\n✅ 13. updated_at não mudou (lembrete de 1 hora preservado)'
    ELSE E'\n❌ 13. updated_at MUDOU: ' || v_before.updated_at || ' → ' || v_after.updated_at END;

  -- =========================================================
  -- "Propor horário": INSERT com link (policy de INSERT)
  -- =========================================================
  -- Libera o par para um convite pendente novo
  DELETE FROM public.call_invites WHERE id = v_pend;

  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  v_i := 0;
  FOREACH v_link IN ARRAY (v_invalid || ARRAY['https://example.com/sala']) LOOP
    v_i := v_i + 1;
    IF v_link = '' THEN CONTINUE; END IF;   -- o site manda NULL quando vazio
    BEGIN
      INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, meeting_link)
      VALUES (v_a, v_b, ARRAY[v_t_pend], v_link);
      r := r || E'\n❌ 14.' || v_i || '. Proposta com link inválido ACEITA: ' || left(v_link, 60);
    EXCEPTION WHEN OTHERS THEN
      r := r || CASE WHEN SQLSTATE IN ('42501', '23514')
        THEN E'\n✅ 14.' || v_i || '. Proposta com link inválido recusada: ' || left(v_link, 60)
        ELSE E'\n❌ 14.' || v_i || '. Proposta recusada com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
    END;
  END LOOP;

  BEGIN
    INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, meeting_link)
    VALUES (v_a, v_b, ARRAY[v_t_pend], 'https://teams.microsoft.com/l/meetup-join/abc')
    RETURNING id INTO v_new;
    r := r || E'\n✅ 15. Proposta com link do Teams aceita';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 15. Proposta com link válido recusada (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  RESET ROLE;
  DELETE FROM public.call_invites WHERE id = v_new;
  SET LOCAL ROLE authenticated;

  BEGIN
    INSERT INTO public.call_invites (sender_id, receiver_id, proposed_times, meeting_link)
    VALUES (v_a, v_b, ARRAY[v_t_pend], NULL);
    r := r || E'\n✅ 16. Proposta sem link continua aceita';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 16. Proposta sem link recusada (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  RESET ROLE;

  -- =========================================================
  -- Conexão desfeita: nada de trocar link
  -- =========================================================
  DELETE FROM public.connection_requests
  WHERE status = 'aceito'
    AND ((sender_id = v_a AND receiver_id = v_b) OR (sender_id = v_b AND receiver_id = v_a));

  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.set_call_meeting_link(v_ok, 'https://meet.jit.si/SemConexao');
    r := r || E'\n❌ 17. Link trocado sem conexão aceita';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 17. Sem conexão aceita não troca link (42501)'
      ELSE E'\n❌ 17. Sem conexão recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  RESET ROLE;
  -- Erro proposital: desfaz TUDO o que este bloco fez e mostra o resultado
  RAISE EXCEPTION 'RESULTADO DO TESTE (nada foi gravado — este erro é proposital):%', r;
END;
$teste$;

ROLLBACK;
