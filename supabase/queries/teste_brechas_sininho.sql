-- TESTE DE BRECHAS do sininho — rodar DEPOIS de aplicar a migration
-- 20261214120000_notifications_bell.sql
--
-- Simula usuários comuns (SET LOCAL ROLE authenticated + JWT falso via
-- set_config) e tenta as brechas. NADA fica gravado: o bloco termina com um
-- erro de propósito, que desfaz tudo — e o resultado aparece na mensagem
-- desse erro ("RESULTADO DO TESTE ..."). ✅ = comportamento certo, ❌ = problema.
--
-- Contas: A e B = as duas contas aprovadas do hub E2E-TEST (as da suíte
-- Playwright), conectadas entre si. Dentro do teste são criadas (e depois
-- desfeitas) duas contas fictícias do hub E2E-TEST (e-mail @example.invalid):
--   C  pendente de aprovação
--   D  aprovada, manda um pedido de conexão para A

BEGIN;

DO $teste$
DECLARE
  v_a uuid;
  v_b uuid;
  v_c uuid := gen_random_uuid();
  v_d uuid := gen_random_uuid();
  v_req uuid;
  v_sess uuid;
  v_seen_b timestamptz;
  v_seen_b_after timestamptz;
  v_seen timestamptz;
  v_n integer;
  v_ts timestamptz;
  v_txt text;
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
    (v_c, 'authenticated', 'authenticated', 'teste-sininho-c-' || v_c || '@example.invalid'),
    (v_d, 'authenticated', 'authenticated', 'teste-sininho-d-' || v_d || '@example.invalid');
  INSERT INTO public.profiles (id, full_name, hub, is_approved) VALUES
    (v_c, 'Teste sininho pendente', 'E2E-TEST', false),
    (v_d, 'Teste sininho aprovada', 'E2E-TEST', true);

  -- Linha de B com uma data antiga conhecida, para ver se A consegue mexer
  INSERT INTO public.notification_reads (user_id, seen_at)
  VALUES (v_b, now() - interval '3 days')
  ON CONFLICT (user_id) DO UPDATE SET seen_at = EXCLUDED.seen_at;
  SELECT seen_at INTO v_seen_b FROM public.notification_reads WHERE user_id = v_b;

  INSERT INTO public.connection_requests (sender_id, receiver_id, status)
  VALUES (v_d, v_a, 'pendente')
  RETURNING id INTO v_req;

  -- =========================================================
  -- Como A
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_n FROM public.notification_reads WHERE user_id <> v_a;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 1. A não lê o "visto" de outras pessoas'
    ELSE E'\n❌ 1. A leu ' || v_n || ' linha(s) de "visto" de outras pessoas' END;

  BEGIN
    UPDATE public.notification_reads SET seen_at = now() WHERE user_id = v_b;
    r := r || E'\n❌ 2. UPDATE direto em notification_reads foi aceito';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 2. UPDATE direto em notification_reads recusado (42501)'
      ELSE E'\n❌ 2. UPDATE direto recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    INSERT INTO public.notification_reads (user_id, seen_at) VALUES (v_d, now());
    r := r || E'\n❌ 3. INSERT direto em notification_reads foi aceito';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 3. INSERT direto em notification_reads recusado (42501)'
      ELSE E'\n❌ 3. INSERT direto recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    DELETE FROM public.notification_reads WHERE user_id = v_b;
    r := r || E'\n❌ 4. DELETE direto em notification_reads foi aceito';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 4. DELETE direto em notification_reads recusado (42501)'
      ELSE E'\n❌ 4. DELETE direto recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  v_seen := public.mark_notifications_seen();
  SELECT seen_at INTO v_ts FROM public.notification_reads WHERE user_id = v_a;
  r := r || CASE WHEN v_seen IS NOT NULL AND v_ts = v_seen
    THEN E'\n✅ 5. mark_notifications_seen grava o "visto" da própria pessoa'
    ELSE E'\n❌ 5. mark_notifications_seen não gravou o "visto" de A' END;

  -- Pedido de D para A: A aceita pelo caminho normal do site
  UPDATE public.connection_requests SET status = 'aceito' WHERE id = v_req;

  BEGIN
    UPDATE public.connection_requests SET accepted_at = now() - interval '1 year' WHERE id = v_req;
    r := r || E'\n❌ 6. A escreveu accepted_at direto';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 6. accepted_at não pode ser escrito pelo site (42501)'
      ELSE E'\n❌ 6. accepted_at recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  -- Sessão nova de A com B, tentando já vir "decidida"
  BEGIN
    INSERT INTO public.sessions (user_id, partner_id, date, duration, languages, status,
                                 public_decision, public_decided_at)
    VALUES (v_a, v_b, now(), 30, 'en', 'pendente_aprovacao', 'publica', now())
    RETURNING id INTO v_sess;
    SELECT public_decision, public_decided_at INTO v_txt, v_ts FROM public.sessions WHERE id = v_sess;
    r := r || CASE WHEN v_txt IS NULL AND v_ts IS NULL
      THEN E'\n✅ 7. INSERT do site não grava decisão pronta (zerada pelo trigger)'
      ELSE E'\n❌ 7. INSERT do site gravou public_decision/public_decided_at' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 7. INSERT do site com decisão pronta recusado (42501)'
      ELSE E'\n❌ 7. INSERT de sessão falhou com erro inesperado (' || SQLSTATE || ' ' || SQLERRM || ')' END;
  END;

  RESET ROLE;

  -- Se o teste 7 recusou o INSERT, cria a sessão pendente como postgres
  IF v_sess IS NULL THEN
    INSERT INTO public.sessions (user_id, partner_id, date, duration, languages, status)
    VALUES (v_a, v_b, now(), 30, 'en', 'pendente_aprovacao')
    RETURNING id INTO v_sess;
  END IF;

  SELECT accepted_at INTO v_ts FROM public.connection_requests WHERE id = v_req;
  r := r || CASE WHEN v_ts IS NOT NULL AND v_ts > now() - interval '1 minute'
    THEN E'\n✅ 8. Aceitar o pedido grava accepted_at sozinho'
    ELSE E'\n❌ 8. accepted_at não foi gravado ao aceitar' END;

  SELECT seen_at INTO v_seen_b_after FROM public.notification_reads WHERE user_id = v_b;
  r := r || CASE WHEN v_seen_b_after = v_seen_b
    THEN E'\n✅ 9. O "visto" de B continua intacto'
    ELSE E'\n❌ 9. O "visto" de B foi alterado por A' END;

  -- A (dona) tenta mexer na decisão da própria sessão
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    UPDATE public.sessions SET public_decided_at = now(), public_decision = 'publica' WHERE id = v_sess;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 10. Dona não altera a decisão (nenhuma linha)'
      ELSE E'\n❌ 10. Dona alterou public_decision/public_decided_at' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 10. Dona não altera a decisão (42501)'
      ELSE E'\n❌ 10. Alterar decisão recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  RESET ROLE;

  -- B (parceiro) aprova pela RPC
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.approve_public_session(v_sess, 'publica');
  RESET ROLE;

  SELECT public_decision, public_decided_at INTO v_txt, v_ts FROM public.sessions WHERE id = v_sess;
  r := r || CASE WHEN v_txt = 'publica' AND v_ts > now() - interval '1 minute'
    THEN E'\n✅ 11. Aprovar pela RPC grava decisão e data'
    ELSE E'\n❌ 11. A RPC não gravou public_decision/public_decided_at' END;

  -- =========================================================
  -- Conta pendente (C) e visitante sem login (anon)
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.mark_notifications_seen();
    r := r || E'\n❌ 12. Conta pendente marcou "visto"';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 12. Conta pendente não usa o sininho (42501)'
      ELSE E'\n❌ 12. Conta pendente recusada com erro inesperado (' || SQLSTATE || ')' END;
  END;

  RESET ROLE;

  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE anon;

  BEGIN
    PERFORM public.mark_notifications_seen();
    r := r || E'\n❌ 13. Visitante sem login chamou mark_notifications_seen';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 13. Visitante sem login não chama a função (42501)'
      ELSE E'\n❌ 13. Visitante recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    SELECT count(*) INTO v_n FROM public.notification_reads;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 14. Visitante sem login não lê notification_reads'
      ELSE E'\n❌ 14. Visitante leu ' || v_n || ' linha(s) de notification_reads' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 14. Visitante sem login não lê notification_reads (42501)'
      ELSE E'\n❌ 14. Leitura do visitante falhou com erro inesperado (' || SQLSTATE || ')' END;
  END;

  RESET ROLE;
  -- Erro proposital: desfaz TUDO o que este bloco fez e mostra o resultado
  RAISE EXCEPTION 'RESULTADO DO TESTE (nada foi gravado — este erro é proposital):%', r;
END;
$teste$;

ROLLBACK;
