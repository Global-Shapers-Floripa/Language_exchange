-- TESTE DE BRECHAS — rodar DEPOIS de aplicar a migration
-- 20261210120000_confirm_email_and_login_contact_email.sql
--
-- Simula usuários (SET LOCAL ROLE authenticated + JWT falso via set_config)
-- e tenta as brechas. NADA fica gravado: o bloco termina com um erro de
-- propósito, que desfaz tudo — e o resultado aparece na mensagem desse erro
-- ("RESULTADO DO TESTE ..."). ✅ = comportamento certo, ❌ = problema.
--
-- Contas: A = conta aprovada do hub E2E-TEST (a de login da suíte
-- Playwright); ADM = um admin de verdade (só faz o papel de "quem clica em
-- Aprovar"; nada dele muda). Dentro do teste são criados (e depois
-- desfeitos) cadastros fictícios direto em auth.users, com e-mail
-- @example.invalid, simulando o que o Supabase Auth faz num cadastro pelo
-- site — é o gatilho novo que cria os perfis.

BEGIN;

DO $teste$
DECLARE
  v_a uuid;                          -- conta E2E aprovada (usuário comum)
  v_adm uuid;                        -- um admin
  v_u uuid := gen_random_uuid();     -- cadastro NÃO confirmado pedindo para ser admin
  v_k uuid := gen_random_uuid();     -- cadastro confirmado com metadados inválidos
  v_m uuid := gen_random_uuid();     -- cadastro com full_name que não é texto
  v_x uuid := gen_random_uuid();     -- cadastro sem full_name (site antigo / painel)
  v_login_a text;
  v_login_k text;
  v_n integer;
  v_email text;
  v_link text;
  v_prof record;
  r text := '';
BEGIN
  -- =========================================================
  -- Preparação (como postgres)
  -- =========================================================
  SELECT id INTO v_a FROM public.profiles
  WHERE hub = 'E2E-TEST' AND is_approved ORDER BY created_at LIMIT 1;
  SELECT id INTO v_adm FROM public.profiles WHERE is_admin ORDER BY created_at LIMIT 1;
  IF v_a IS NULL OR v_adm IS NULL THEN
    RAISE EXCEPTION 'Preciso de 1 perfil aprovado no hub E2E-TEST e de 1 admin para testar.';
  END IF;
  SELECT email INTO v_login_a FROM auth.users WHERE id = v_a;
  v_login_k := 'teste-invalido-' || v_k || '@example.invalid';

  -- =========================================================
  -- Gatilho de cadastro
  -- =========================================================
  -- U: não confirmado, metadados tentando virar admin/aprovado
  BEGIN
    INSERT INTO auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data)
    VALUES (v_u, 'authenticated', 'authenticated',
            'teste-gatilho-' || v_u || '@example.invalid', NULL,
            jsonb_build_object(
              'full_name', 'Teste Gatilho',
              'hub', 'E2E-TEST',
              'preferred_language', 'es',
              'weforum_link', 'https://my.weforum.org/teste',
              'is_admin', true,
              'is_approved', true,
              'approved_at', '2020-01-01'));
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Cadastro fictício U falhou — o gatilho derrubou o cadastro: %', SQLERRM;
  END;

  SELECT * INTO v_prof FROM public.profiles WHERE id = v_u;
  r := r || CASE
    WHEN v_prof.id IS NULL
      THEN E'\n❌ 1. Gatilho NÃO criou o perfil'
    WHEN v_prof.is_admin = false AND v_prof.is_approved = false AND v_prof.approved_at IS NULL
      THEN E'\n✅ 1. Metadados pedindo admin/aprovado: perfil nasceu NÃO admin e PENDENTE'
    ELSE E'\n❌ 1. Perfil nasceu com is_admin=' || v_prof.is_admin
         || ', is_approved=' || v_prof.is_approved END;

  r := r || CASE
    WHEN v_prof.full_name = 'Teste Gatilho' AND v_prof.hub = 'E2E-TEST'
         AND v_prof.preferred_language = 'es'
      THEN E'\n✅ 2. Nome, hub e idioma vieram dos metadados'
    ELSE E'\n❌ 2. Nome/hub/idioma errados: ' || coalesce(v_prof.full_name, 'NULL') || ' / '
         || coalesce(v_prof.hub, 'NULL') || ' / ' || coalesce(v_prof.preferred_language, 'NULL') END;

  SELECT email, weforum_link INTO v_email, v_link
  FROM public.profile_contacts WHERE user_id = v_u;
  r := r || CASE
    WHEN v_email = 'teste-gatilho-' || v_u || '@example.invalid'
         AND v_link = 'https://my.weforum.org/teste'
      THEN E'\n✅ 3. Contato criado com o e-mail de login e o link do WeForum'
    ELSE E'\n❌ 3. Contato errado: ' || coalesce(v_email, 'NULL') || ' / ' || coalesce(v_link, 'NULL') END;

  -- K: confirmado, metadados inválidos (nome gigante com caractere de
  -- controle, hub que não é texto, idioma inexistente, link perigoso)
  BEGIN
    INSERT INTO auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data)
    VALUES (v_k, 'authenticated', 'authenticated', v_login_k, now(),
            jsonb_build_object(
              'full_name', repeat('x', 5000) || chr(1),
              'hub', jsonb_build_object('a', 1),
              'preferred_language', 'xx',
              'weforum_link', 'javascript:alert(1)'));

    SELECT * INTO v_prof FROM public.profiles WHERE id = v_k;
    SELECT weforum_link INTO v_link FROM public.profile_contacts WHERE user_id = v_k;
    r := r || CASE
      WHEN v_prof.id IS NOT NULL AND char_length(v_prof.full_name) = 120
           AND v_prof.hub IS NULL AND v_prof.preferred_language = 'en' AND v_link IS NULL
        THEN E'\n✅ 4. Metadados inválidos não derrubaram o cadastro (nome cortado, hub/link NULL, idioma en)'
      ELSE E'\n❌ 4. Metadados inválidos: perfil=' || coalesce(v_prof.id::text, 'NULL')
           || ', nome=' || coalesce(char_length(v_prof.full_name)::text, 'NULL')
           || ', hub=' || coalesce(v_prof.hub, 'NULL')
           || ', idioma=' || coalesce(v_prof.preferred_language, 'NULL')
           || ', link=' || coalesce(v_link, 'NULL') END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 4. Metadados inválidos DERRUBARAM o cadastro (' || SQLERRM || ')';
  END;

  -- M: full_name que não é texto (número)
  BEGIN
    INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
    VALUES (v_m, 'authenticated', 'authenticated',
            'teste-numero-' || v_m || '@example.invalid',
            '{"full_name": 42}'::jsonb);
    SELECT count(*) INTO v_n FROM public.profiles WHERE id = v_m AND full_name IS NULL;
    r := r || CASE WHEN v_n = 1
      THEN E'\n✅ 5. full_name que não é texto: cadastro passou, nome NULL'
      ELSE E'\n❌ 5. full_name que não é texto: perfil não criado como esperado' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 5. full_name que não é texto DERRUBOU o cadastro (' || SQLERRM || ')';
  END;

  -- X: sem full_name (site antigo em cache ou "Add user" no painel)
  BEGIN
    INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
    VALUES (v_x, 'authenticated', 'authenticated',
            'teste-antigo-' || v_x || '@example.invalid', '{}'::jsonb);
    SELECT count(*) INTO v_n FROM public.profiles WHERE id = v_x;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 6. Sem full_name nos metadados: gatilho não cria perfil (trava de transição)'
      ELSE E'\n❌ 6. Sem full_name: gatilho criou perfil (o site antigo daria conflito)' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 6. Cadastro sem full_name falhou (' || SQLERRM || ')';
  END;

  -- =========================================================
  -- Quem pode executar as funções novas (visto de fora)
  -- =========================================================
  SELECT count(*) INTO v_n
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND (
      (p.proname IN ('handle_new_auth_user', 'profile_contacts_force_login_email',
                     'sync_contact_email_from_auth')
       AND (has_function_privilege('anon', p.oid, 'EXECUTE')
            OR has_function_privilege('authenticated', p.oid, 'EXECUTE')))
      OR
      (p.proname = 'admin_unconfirmed_email_ids'
       AND has_function_privilege('anon', p.oid, 'EXECUTE'))
    );
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 7. anon/authenticated sem EXECUTE nas funções de gatilho (e anon sem a do Admin)'
    ELSE E'\n❌ 7. ' || v_n || ' função(ões) nova(s) executável(is) por quem não devia' END;

  -- =========================================================
  -- Usuário comum (A)
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    UPDATE public.profile_contacts SET email = 'invasor@example.invalid' WHERE user_id = v_a;
  EXCEPTION WHEN OTHERS THEN
    NULL;  -- erro também serve: o que importa é o valor final, conferido abaixo
  END;
  BEGIN
    INSERT INTO public.profile_contacts (user_id, email) VALUES (v_a, 'invasor2@example.invalid')
    ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  BEGIN
    UPDATE public.profile_contacts SET phone = phone WHERE user_id = v_a;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 1
      THEN E'\n✅ 8. Salvar o próprio contato (telefone) continua funcionando'
      ELSE E'\n❌ 8. Salvar o próprio contato não atualizou nada' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 8. Salvar o próprio contato FALHOU (' || SQLERRM || ')';
  END;

  BEGIN
    PERFORM public.admin_unconfirmed_email_ids();
    r := r || E'\n❌ 9. Usuário comum CONSEGUIU listar contas não confirmadas';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 9. Usuário comum não lista contas não confirmadas (' || SQLERRM || ')';
  END;

  BEGIN
    PERFORM public.handle_new_auth_user();
    r := r || E'\n❌ 10. Usuário comum CONSEGUIU chamar handle_new_auth_user';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 10. Usuário comum não chama handle_new_auth_user (' || SQLERRM || ')';
  END;

  BEGIN
    PERFORM public.profile_contacts_force_login_email();
    r := r || E'\n❌ 11. Usuário comum CONSEGUIU chamar profile_contacts_force_login_email';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 11. Usuário comum não chama profile_contacts_force_login_email (' || SQLERRM || ')';
  END;

  BEGIN
    PERFORM public.sync_contact_email_from_auth();
    r := r || E'\n❌ 12. Usuário comum CONSEGUIU chamar sync_contact_email_from_auth';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 12. Usuário comum não chama sync_contact_email_from_auth (' || SQLERRM || ')';
  END;

  BEGIN
    PERFORM public.approve_profile(v_k);
    r := r || E'\n❌ 13. Usuário comum CONSEGUIU chamar approve_profile';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n✅ 13. Usuário comum não aprova ninguém (' || SQLERRM || ')';
  END;

  RESET ROLE;

  SELECT email INTO v_email FROM public.profile_contacts WHERE user_id = v_a;
  r := r || CASE WHEN v_email = v_login_a
    THEN E'\n✅ 14. Usuário não troca o próprio e-mail de contato (UPDATE e upsert ignorados)'
    ELSE E'\n❌ 14. E-mail de contato virou ' || coalesce(v_email, 'NULL') END;

  -- =========================================================
  -- Admin (ADM)
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_adm, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    SELECT count(*) INTO v_n FROM public.admin_unconfirmed_email_ids() AS t(id)
    WHERE t.id IN (v_u, v_k);
    r := r || CASE WHEN v_n = 1
      THEN E'\n✅ 15. Admin vê a conta não confirmada (e não a confirmada) na lista'
      ELSE E'\n❌ 15. Lista do Admin trouxe ' || v_n || ' das 2 contas de teste (esperado: só a não confirmada)' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 15. Admin não conseguiu listar (' || SQLERRM || ')';
  END;

  BEGIN
    PERFORM public.approve_profile(v_u);
    r := r || E'\n❌ 16. approve_profile APROVOU conta com e-mail não confirmado';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = 'EMNC1'
      THEN E'\n✅ 16. approve_profile recusa e-mail não confirmado (' || SQLERRM || ')'
      ELSE E'\n❌ 16. approve_profile falhou por outro motivo (' || SQLSTATE || ' - ' || SQLERRM || ')' END;
  END;

  BEGIN
    PERFORM public.approve_profile(v_k);
    SELECT count(*) INTO v_n FROM public.profiles
    WHERE id = v_k AND is_approved AND approved_at IS NOT NULL;
    r := r || CASE WHEN v_n = 1
      THEN E'\n✅ 17. approve_profile aprova conta confirmada (e grava approved_at)'
      ELSE E'\n❌ 17. approve_profile não aprovou a conta confirmada' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 17. approve_profile FALHOU na conta confirmada (' || SQLERRM || ')';
  END;

  RESET ROLE;

  -- =========================================================
  -- Troca do e-mail de login
  -- =========================================================
  BEGIN
    UPDATE auth.users SET email = 'teste-trocado-' || v_k || '@example.invalid' WHERE id = v_k;
    SELECT email INTO v_email FROM public.profile_contacts WHERE user_id = v_k;
    r := r || CASE WHEN v_email = 'teste-trocado-' || v_k || '@example.invalid'
      THEN E'\n✅ 18. Trocar o e-mail de login atualiza o e-mail de contato'
      ELSE E'\n❌ 18. E-mail de contato não acompanhou a troca: ' || coalesce(v_email, 'NULL') END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 18. Troca de e-mail de login FALHOU (' || SQLERRM || ')';
  END;

  -- Erro proposital: desfaz TUDO o que este bloco fez e mostra o resultado
  RAISE EXCEPTION 'RESULTADO DO TESTE (nada foi gravado — este erro é proposital):%', r;
END;
$teste$;

ROLLBACK;
