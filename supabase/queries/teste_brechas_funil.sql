-- TESTE DE BRECHAS da aba Funil — rodar DEPOIS de aplicar a migration
-- 20261218120000_admin_funnel.sql
--
-- Simula usuários (SET LOCAL ROLE + JWT falso via set_config) e tenta as
-- brechas. NADA fica gravado: o bloco termina com um erro de propósito, que
-- desfaz tudo — e o resultado aparece na mensagem desse erro
-- ("RESULTADO DO TESTE ..."). ✅ = comportamento certo, ❌ = problema.
--
-- Contas: A = uma conta aprovada do hub E2E-TEST (da suíte Playwright);
-- ADM = o primeiro admin encontrado. Dentro do teste é criada (e depois
-- desfeita) uma conta fictícia pendente C, do hub E2E-TEST
-- (e-mail @example.invalid).

BEGIN;

DO $teste$
DECLARE
  v_a uuid;
  v_adm uuid;
  v_c uuid := gen_random_uuid();
  v_n integer;
  v_ts timestamptz;
  v_json jsonb;
  r text := '';
BEGIN
  -- =========================================================
  -- Preparação (como postgres)
  -- =========================================================
  SELECT id INTO v_a FROM public.profiles
  WHERE hub = 'E2E-TEST' AND is_approved AND NOT COALESCE(is_admin, false)
  ORDER BY created_at LIMIT 1;
  SELECT id INTO v_adm FROM public.profiles WHERE is_admin = true LIMIT 1;
  IF v_a IS NULL OR v_adm IS NULL THEN
    RAISE EXCEPTION 'Preciso de 1 perfil aprovado no hub E2E-TEST e de 1 admin para testar.';
  END IF;

  INSERT INTO auth.users (id, aud, role, email) VALUES
    (v_c, 'authenticated', 'authenticated', 'teste-funil-c-' || v_c || '@example.invalid');
  INSERT INTO public.profiles (id, full_name, hub, is_approved) VALUES
    (v_c, 'Teste funil pendente', 'E2E-TEST', false);

  DELETE FROM public.user_last_seen WHERE user_id = v_a;

  -- =========================================================
  -- Como A (aprovada, não admin)
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  PERFORM public.touch_last_seen();
  RESET ROLE;
  SELECT last_seen_at INTO v_ts FROM public.user_last_seen WHERE user_id = v_a;
  r := r || CASE WHEN v_ts IS NOT NULL
    THEN E'\n✅ 1. touch_last_seen() grava o acesso de uma pessoa aprovada'
    ELSE E'\n❌ 1. touch_last_seen() não gravou nada para a pessoa aprovada' END;

  -- Throttle: acesso há 1 h não é regravado; há 13 h é
  UPDATE public.user_last_seen SET last_seen_at = now() - interval '1 hour' WHERE user_id = v_a;
  SET LOCAL ROLE authenticated;
  PERFORM public.touch_last_seen();
  RESET ROLE;
  SELECT last_seen_at INTO v_ts FROM public.user_last_seen WHERE user_id = v_a;
  r := r || CASE WHEN v_ts = now() - interval '1 hour'
    THEN E'\n✅ 2. Acesso de 1 h atrás não é regravado (limite de 12 h)'
    ELSE E'\n❌ 2. Acesso de 1 h atrás foi regravado' END;

  UPDATE public.user_last_seen SET last_seen_at = now() - interval '13 hours' WHERE user_id = v_a;
  SET LOCAL ROLE authenticated;
  PERFORM public.touch_last_seen();
  RESET ROLE;
  SELECT last_seen_at INTO v_ts FROM public.user_last_seen WHERE user_id = v_a;
  r := r || CASE WHEN v_ts = now()
    THEN E'\n✅ 3. Acesso de 13 h atrás é atualizado'
    ELSE E'\n❌ 3. Acesso de 13 h atrás não foi atualizado' END;

  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_n FROM public.user_last_seen;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 4. Pessoa comum não lê user_last_seen (nem a própria linha)'
    ELSE E'\n❌ 4. Pessoa comum leu ' || v_n || ' linha(s) de user_last_seen' END;

  BEGIN
    INSERT INTO public.user_last_seen (user_id, last_seen_at) VALUES (v_a, now() + interval '1 year');
    r := r || E'\n❌ 5. INSERT direto em user_last_seen foi aceito';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 5. INSERT direto em user_last_seen recusado (42501)'
      ELSE E'\n❌ 5. INSERT direto recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    UPDATE public.user_last_seen SET last_seen_at = now() + interval '1 year' WHERE user_id = v_a;
    r := r || E'\n❌ 6. UPDATE direto em user_last_seen foi aceito';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 6. UPDATE direto em user_last_seen recusado (42501)'
      ELSE E'\n❌ 6. UPDATE direto recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    DELETE FROM public.user_last_seen WHERE user_id = v_a;
    r := r || E'\n❌ 7. DELETE direto em user_last_seen foi aceito';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 7. DELETE direto em user_last_seen recusado (42501)'
      ELSE E'\n❌ 7. DELETE direto recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    v_json := public.admin_funnel_stats(NULL);
    r := r || E'\n❌ 8. Pessoa comum chamou admin_funnel_stats';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 8. Pessoa comum não chama admin_funnel_stats (42501)'
      ELSE E'\n❌ 8. admin_funnel_stats recusou com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    SELECT count(*) INTO v_n FROM public.admin_funnel_people('profile_complete', NULL);
    r := r || E'\n❌ 9. Pessoa comum chamou admin_funnel_people';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 9. Pessoa comum não chama admin_funnel_people (42501)'
      ELSE E'\n❌ 9. admin_funnel_people recusou com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    SELECT count(*) INTO v_n FROM public.admin_funnel_flags(NULL);
    r := r || E'\n❌ 10. Pessoa comum chamou a função interna admin_funnel_flags';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 10. Pessoa comum não chama admin_funnel_flags (42501)'
      ELSE E'\n❌ 10. admin_funnel_flags recusou com erro inesperado (' || SQLSTATE || ')' END;
  END;

  RESET ROLE;

  -- =========================================================
  -- Como C (pendente de aprovação)
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.touch_last_seen();
  RESET ROLE;

  SELECT count(*) INTO v_n FROM public.user_last_seen WHERE user_id = v_c;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 11. Conta pendente não grava último acesso'
    ELSE E'\n❌ 11. Conta pendente gravou último acesso' END;

  -- =========================================================
  -- Como admin
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_adm, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    v_json := public.admin_funnel_stats(NULL);
    r := r || CASE WHEN v_json ? 'steps' AND v_json ? 'requests'
                    AND v_json ? 'calls' AND v_json ? 'activity'
      THEN E'\n✅ 12. Admin recebe os números do funil (cadastraram: '
           || (v_json -> 'steps' ->> 'signed_up') || ')'
      ELSE E'\n❌ 12. admin_funnel_stats devolveu um JSON incompleto' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 12. admin_funnel_stats falhou para o admin (' || SQLSTATE || ': ' || SQLERRM || ')';
  END;

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.admin_funnel_people('confirmed', NULL) f
    WHERE f.hub = 'E2E-TEST';
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 13. Lista de quem parou não inclui contas E2E-TEST (a pendente C de teste ficou de fora)'
      ELSE E'\n❌ 13. Lista de quem parou trouxe ' || v_n || ' conta(s) E2E-TEST' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 13. admin_funnel_people falhou para o admin (' || SQLSTATE || ': ' || SQLERRM || ')';
  END;

  BEGIN
    SELECT count(*) INTO v_n FROM public.admin_funnel_people('signed_up', NULL);
    r := r || E'\n❌ 14. Etapa inválida foi aceita';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '22023'
      THEN E'\n✅ 14. Etapa inválida recusada (22023)'
      ELSE E'\n❌ 14. Etapa inválida recusada com erro inesperado (' || SQLSTATE || ')' END;
  END;

  SELECT count(*) INTO v_n FROM public.user_last_seen WHERE user_id = v_a;
  r := r || CASE WHEN v_n = 1
    THEN E'\n✅ 15. Admin lê user_last_seen'
    ELSE E'\n❌ 15. Admin não leu user_last_seen' END;

  RESET ROLE;

  -- =========================================================
  -- Como visitante sem login (anon)
  -- =========================================================
  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE anon;

  BEGIN
    PERFORM public.touch_last_seen();
    r := r || E'\n❌ 16. Visitante sem login chamou touch_last_seen';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 16. Visitante sem login não chama touch_last_seen (42501)'
      ELSE E'\n❌ 16. Visitante recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    v_json := public.admin_funnel_stats(NULL);
    r := r || E'\n❌ 17. Visitante sem login chamou admin_funnel_stats';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 17. Visitante sem login não chama admin_funnel_stats (42501)'
      ELSE E'\n❌ 17. Visitante recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    SELECT count(*) INTO v_n FROM public.user_last_seen;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 18. Visitante sem login não lê user_last_seen'
      ELSE E'\n❌ 18. Visitante leu ' || v_n || ' linha(s) de user_last_seen' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 18. Visitante sem login não lê user_last_seen (42501)'
      ELSE E'\n❌ 18. Leitura do visitante falhou com erro inesperado (' || SQLSTATE || ')' END;
  END;

  RESET ROLE;
  -- Erro proposital: desfaz TUDO o que este bloco fez e mostra o resultado
  RAISE EXCEPTION 'RESULTADO DO TESTE (nada foi gravado — este erro é proposital):%', r;
END;
$teste$;

ROLLBACK;
