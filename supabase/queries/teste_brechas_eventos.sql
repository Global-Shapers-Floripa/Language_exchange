-- =========================================================
-- TESTE DE BRECHAS dos eventos — rodar DEPOIS de aplicar as migrations
-- 20261220120000_events.sql E 20261220120200_events_rls_fix.sql (sem a
-- segunda, os checks que mexem em event_rsvps dão 42P17 — recursão nas
-- policies — e os que dependem deles, como o 13 e o 17, falham em cascata)
--
-- Simula usuários (SET LOCAL ROLE authenticated/anon + JWT falso via
-- set_config) e tenta as brechas. NADA fica gravado: o bloco termina com um
-- erro de propósito, que desfaz tudo — e o resultado aparece na mensagem
-- desse erro ("RESULTADO DO TESTE ..."). ✅ = comportamento certo, ❌ = problema.
--
-- Contas: A e B = as duas contas aprovadas do hub E2E-TEST (as da suíte
-- Playwright). Dentro do teste são criadas (e depois desfeitas) duas contas
-- fictícias do hub E2E-TEST (e-mail @example.invalid):
--   C    pendente de aprovação
--   ADM  aprovada e admin (só para conferir que o caminho certo funciona)
-- E quatro eventos (como postgres): um futuro, um cancelado e um passado,
-- publicados, e um RASCUNHO futuro (published_at nulo).

BEGIN;

DO $teste$
DECLARE
  v_a uuid;
  v_b uuid;
  v_c uuid := gen_random_uuid();
  v_adm uuid := gen_random_uuid();
  v_future uuid;
  v_cancelled uuid;
  v_past uuid;
  v_draft uuid;
  v_new uuid;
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

  INSERT INTO auth.users (id, aud, role, email) VALUES
    (v_c, 'authenticated', 'authenticated', 'teste-eventos-c-' || v_c || '@example.invalid'),
    (v_adm, 'authenticated', 'authenticated', 'teste-eventos-adm-' || v_adm || '@example.invalid');
  INSERT INTO public.profiles (id, full_name, hub, is_approved, is_admin) VALUES
    (v_c, 'Teste eventos pendente', 'E2E-TEST', false, false),
    (v_adm, 'Teste eventos admin', 'E2E-TEST', true, true);

  INSERT INTO public.events (title, starts_at, duration_minutes, languages, meet_url, published_at)
  VALUES ('Teste futuro', now() + interval '3 days', 60, ARRAY['en'], 'https://meet.google.com/abc-defg-hij', now())
  RETURNING id INTO v_future;
  INSERT INTO public.events (title, starts_at, duration_minutes, languages, meet_url, published_at)
  VALUES ('Teste cancelado', now() + interval '3 days', 60, ARRAY['en'], 'https://meet.google.com/abc-defg-hij', now())
  RETURNING id INTO v_cancelled;
  UPDATE public.events SET cancelled_at = now() WHERE id = v_cancelled;
  INSERT INTO public.events (title, starts_at, duration_minutes, languages, meet_url, published_at)
  VALUES ('Teste passado', now() - interval '3 hours', 60, ARRAY['en'], 'https://meet.google.com/abc-defg-hij', now())
  RETURNING id INTO v_past;
  INSERT INTO public.events (title, starts_at, duration_minutes, languages, meet_url)
  VALUES ('Teste rascunho', now() + interval '3 days', 60, ARRAY['en'], 'https://meet.google.com/abc-defg-hij')
  RETURNING id INTO v_draft;

  -- B confirmou no futuro (como postgres), para A tentar mexer
  INSERT INTO public.event_rsvps (event_id, user_id) VALUES (v_future, v_b);

  -- =========================================================
  -- Como A (aprovada, não admin)
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    INSERT INTO public.events (title, starts_at, duration_minutes, meet_url)
    VALUES ('Hack', now() + interval '1 day', 60, 'https://meet.google.com/abc-defg-hij');
    r := r || E'\n❌ 1. Usuária comum criou evento';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 1. Usuária comum não cria evento (42501)'
      ELSE E'\n❌ 1. Criar evento recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    UPDATE public.events SET title = 'Hackeado' WHERE id = v_future;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 2. Usuária comum não edita evento (nenhuma linha)'
      ELSE E'\n❌ 2. Usuária comum editou evento' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 2. Usuária comum não edita evento (42501)'
      ELSE E'\n❌ 2. Editar evento recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    UPDATE public.events SET cancelled_at = now() WHERE id = v_future;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 3. Usuária comum não cancela evento (nenhuma linha)'
      ELSE E'\n❌ 3. Usuária comum cancelou evento' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 3. Usuária comum não cancela evento (42501)'
      ELSE E'\n❌ 3. Cancelar recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    DELETE FROM public.events WHERE id = v_future;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 4. Usuária comum não apaga evento (nenhuma linha)'
      ELSE E'\n❌ 4. Usuária comum apagou evento' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 4. Usuária comum não apaga evento (42501)'
      ELSE E'\n❌ 4. Apagar recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    INSERT INTO public.event_rsvps (event_id, user_id) VALUES (v_future, v_c);
    r := r || E'\n❌ 5. A confirmou presença por outra pessoa';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 5. A não confirma presença por outra pessoa (42501)'
      ELSE E'\n❌ 5. Confirmar por outra pessoa recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    INSERT INTO public.event_rsvps (event_id, user_id) VALUES (v_cancelled, v_a);
    r := r || E'\n❌ 6. A confirmou presença em evento cancelado';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 6. Não confirma em evento cancelado (42501)'
      ELSE E'\n❌ 6. Evento cancelado recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    INSERT INTO public.event_rsvps (event_id, user_id) VALUES (v_past, v_a);
    r := r || E'\n❌ 7. A confirmou presença em evento que já terminou';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 7. Não confirma em evento que já terminou (42501)'
      ELSE E'\n❌ 7. Evento passado recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    INSERT INTO public.event_rsvps (event_id, user_id, reminded_day_at, reminded_hour_at)
    VALUES (v_future, v_a, now(), now());
    r := r || E'\n❌ 8. A confirmou já com reminded_* preenchido';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 8. INSERT com reminded_* recusado (42501)'
      ELSE E'\n❌ 8. INSERT com reminded_* recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  -- Caminho certo: A confirma a própria presença no evento futuro
  BEGIN
    INSERT INTO public.event_rsvps (event_id, user_id) VALUES (v_future, v_a);
    r := r || E'\n✅ 9. A confirma a própria presença no evento futuro';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 9. A não conseguiu confirmar a própria presença (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  BEGIN
    UPDATE public.event_rsvps SET reminded_day_at = now(), reminded_hour_at = now()
    WHERE event_id = v_future;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 10. A não escreve reminded_* (nenhuma linha)'
      ELSE E'\n❌ 10. A escreveu reminded_*' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 10. A não escreve reminded_* (42501)'
      ELSE E'\n❌ 10. UPDATE de reminded_* recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    DELETE FROM public.event_rsvps WHERE event_id = v_future AND user_id = v_b;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 11. A não desfaz a presença de B (nenhuma linha)'
      ELSE E'\n❌ 11. A apagou a confirmação de B' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 11. A não desfaz a presença de B (42501)'
      ELSE E'\n❌ 11. Apagar de B recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  SELECT count(*) INTO v_n FROM public.events WHERE id = v_cancelled;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 12. A (sem confirmação) não vê o evento cancelado'
    ELSE E'\n❌ 12. A viu o evento cancelado sem ter confirmado' END;

  SELECT count(*) INTO v_n FROM public.event_rsvps WHERE event_id = v_future;
  r := r || CASE WHEN v_n = 2
    THEN E'\n✅ 13. A (aprovada) vê quem confirmou (fotinhas/contagem)'
    ELSE E'\n❌ 13. A viu ' || v_n || ' confirmação(ões) — esperado 2' END;

  BEGIN
    PERFORM public.claim_due_event_reminders();
    r := r || E'\n❌ 14. A chamou claim_due_event_reminders';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 14. A não chama claim_due_event_reminders (42501)'
      ELSE E'\n❌ 14. claim recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    INSERT INTO storage.objects (bucket_id, name, owner)
    VALUES ('event-images', 'covers/' || gen_random_uuid() || '.jpg', v_a);
    r := r || E'\n❌ 15. Não-admin subiu arquivo no bucket event-images';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 15. Não-admin não sobe arquivo no bucket event-images (42501)'
      ELSE E'\n❌ 15. Upload recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  SELECT count(*) INTO v_n FROM storage.objects WHERE bucket_id = 'event-images';
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 16. Não-admin não lista o bucket event-images'
    ELSE E'\n❌ 16. Não-admin listou ' || v_n || ' arquivo(s) do bucket' END;

  -- Rascunho
  SELECT count(*) INTO v_n FROM public.events WHERE id = v_draft;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 16a. Usuária comum não vê rascunho'
    ELSE E'\n❌ 16a. Usuária comum viu o rascunho' END;

  BEGIN
    INSERT INTO public.event_rsvps (event_id, user_id) VALUES (v_draft, v_a);
    r := r || E'\n❌ 16b. A confirmou presença em rascunho';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 16b. Usuária comum não confirma em rascunho (42501)'
      ELSE E'\n❌ 16b. Rascunho recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    UPDATE public.events SET published_at = now() WHERE id = v_draft;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 16c. Usuária comum não publica rascunho (nenhuma linha)'
      ELSE E'\n❌ 16c. Usuária comum preencheu published_at' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 16c. Usuária comum não publica rascunho (42501)'
      ELSE E'\n❌ 16c. Publicar recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    INSERT INTO public.events (title, starts_at, duration_minutes, meet_url, published_at)
    VALUES ('Hack publicado', now() + interval '1 day', 60, 'https://meet.google.com/abc-defg-hij', now());
    r := r || E'\n❌ 16d. Usuária comum criou evento já publicado';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 16d. Usuária comum não cria evento com published_at (42501)'
      ELSE E'\n❌ 16d. Recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  -- Função auxiliar não responde por outra pessoa (não revela quem é admin)
  r := r || CASE WHEN NOT public.event_accepts_rsvp(v_draft, v_adm)
    THEN E'\n✅ 16e. event_accepts_rsvp com o id de outra pessoa devolve false'
    ELSE E'\n❌ 16e. event_accepts_rsvp respondeu pelo admin para A' END;

  RESET ROLE;

  -- =========================================================
  -- Evento cancelado depois de A confirmar: A continua vendo (sininho)
  -- =========================================================
  UPDATE public.events SET cancelled_at = now() WHERE id = v_future;

  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_n FROM public.events WHERE id = v_future;
  r := r || CASE WHEN v_n = 1
    THEN E'\n✅ 17. Quem confirmou continua vendo o evento cancelado'
    ELSE E'\n❌ 17. Quem confirmou não vê o evento cancelado' END;

  BEGIN
    DELETE FROM public.event_rsvps WHERE event_id = v_future AND user_id = v_a;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 18. Não dá para desfazer presença em evento cancelado (nenhuma linha)'
      ELSE E'\n❌ 18. Presença desfeita em evento cancelado' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 18. Desfazer em cancelado deu erro inesperado (' || SQLSTATE || ')';
  END;

  RESET ROLE;

  -- =========================================================
  -- Como ADM (admin): o caminho certo funciona e o servidor manda
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_adm, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    INSERT INTO public.events (title, starts_at, duration_minutes, languages, meet_url)
    VALUES ('Teste admin', now() + interval '2 days', 90, ARRAY['pt', 'en'], 'https://meet.google.com/abc-defg-hij')
    RETURNING id INTO v_new;
    r := r || E'\n✅ 19. Admin cria evento';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 19. Admin não conseguiu criar evento (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  BEGIN
    INSERT INTO public.events (title, starts_at, duration_minutes, meet_url)
    VALUES ('Link ruim', now() + interval '2 days', 60, 'https://evil.example.com/meet.google.com/x');
    r := r || E'\n❌ 20. Evento aceito com link que não é do Google Meet';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '23514'
      THEN E'\n✅ 20. Link fora do Google Meet recusado (23514)'
      ELSE E'\n❌ 20. Link ruim recusado com erro inesperado (' || SQLSTATE || ')' END;
  END;

  -- Admin confirma em rascunho (para testar os lembretes)
  BEGIN
    INSERT INTO public.event_rsvps (event_id, user_id) VALUES (v_draft, v_adm);
    r := r || E'\n✅ 20a. Admin confirma presença em rascunho';
  EXCEPTION WHEN OTHERS THEN
    r := r || E'\n❌ 20a. Admin não conseguiu confirmar em rascunho (' || SQLSTATE || ' ' || SQLERRM || ')';
  END;

  -- Publicar grava a hora do servidor; "despublicar" não tem efeito
  UPDATE public.events SET published_at = now() - interval '1 year' WHERE id = v_draft;
  UPDATE public.events SET published_at = NULL WHERE id = v_draft;

  RESET ROLE;

  SELECT published_at INTO v_ts FROM public.events WHERE id = v_draft;
  r := r || CASE WHEN v_ts IS NOT NULL AND v_ts > now() - interval '1 minute'
    THEN E'\n✅ 20b. published_at vem do servidor e publicar não tem volta'
    ELSE E'\n❌ 20b. published_at aceitou data inventada ou voltou a nulo' END;

  IF v_new IS NOT NULL THEN
    SELECT created_by INTO v_txt FROM public.events WHERE id = v_new;
    r := r || CASE WHEN v_txt = v_adm::text
      THEN E'\n✅ 21. created_by vem do servidor (auth.uid())'
      ELSE E'\n❌ 21. created_by não é quem criou' END;

    -- Reagendar zera os lembretes
    INSERT INTO public.event_rsvps (event_id, user_id, reminded_day_at, reminded_hour_at)
    VALUES (v_new, v_b, now(), now());

    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', v_adm, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    UPDATE public.events SET starts_at = now() + interval '5 days' WHERE id = v_new;
    RESET ROLE;

    SELECT reminded_day_at INTO v_ts FROM public.event_rsvps WHERE event_id = v_new AND user_id = v_b;
    r := r || CASE WHEN v_ts IS NULL
      THEN E'\n✅ 22. Mudar a data zera os lembretes de quem confirmou'
      ELSE E'\n❌ 22. Mudar a data não zerou reminded_*' END;

    SELECT rescheduled_at INTO v_ts FROM public.events WHERE id = v_new;
    r := r || CASE WHEN v_ts IS NOT NULL
      THEN E'\n✅ 23. Mudar a data grava rescheduled_at'
      ELSE E'\n❌ 23. rescheduled_at não foi gravado' END;
  END IF;

  -- =========================================================
  -- Conta pendente (C) e visitante sem login (anon)
  -- =========================================================
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_n FROM public.events;
  r := r || CASE WHEN v_n = 0
    THEN E'\n✅ 24. Conta pendente não lê eventos'
    ELSE E'\n❌ 24. Conta pendente leu ' || v_n || ' evento(s)' END;

  RESET ROLE;

  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE anon;

  BEGIN
    SELECT count(*) INTO v_n FROM public.events;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 25. Visitante sem login não lê events'
      ELSE E'\n❌ 25. Visitante leu ' || v_n || ' evento(s)' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 25. Visitante sem login não lê events (42501)'
      ELSE E'\n❌ 25. Leitura do visitante falhou com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    SELECT count(*) INTO v_n FROM public.event_rsvps;
    r := r || CASE WHEN v_n = 0
      THEN E'\n✅ 26. Visitante sem login não lê event_rsvps'
      ELSE E'\n❌ 26. Visitante leu ' || v_n || ' confirmação(ões)' END;
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 26. Visitante sem login não lê event_rsvps (42501)'
      ELSE E'\n❌ 26. Leitura do visitante falhou com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    PERFORM public.event_reminders_due();
    r := r || E'\n❌ 27. Visitante chamou event_reminders_due';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 27. Visitante não chama as funções de lembrete (42501)'
      ELSE E'\n❌ 27. Função recusada com erro inesperado (' || SQLSTATE || ')' END;
  END;

  BEGIN
    PERFORM public.event_accepts_rsvp(v_future, v_a);
    r := r || E'\n❌ 28. Visitante chamou as funções auxiliares das policies';
  EXCEPTION WHEN OTHERS THEN
    r := r || CASE WHEN SQLSTATE = '42501'
      THEN E'\n✅ 28. Visitante não chama as funções auxiliares das policies (42501)'
      ELSE E'\n❌ 28. Função auxiliar recusada com erro inesperado (' || SQLSTATE || ')' END;
  END;

  RESET ROLE;
  -- Erro proposital: desfaz TUDO o que este bloco fez e mostra o resultado
  RAISE EXCEPTION 'RESULTADO DO TESTE (nada foi gravado — este erro é proposital):%', r;
END;
$teste$;

ROLLBACK;
