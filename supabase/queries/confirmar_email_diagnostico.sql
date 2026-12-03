-- Diagnóstico antes de ligar "Confirm email" (branch fix/confirmar-email)
-- e do item M4 da auditoria (e-mail de contato autodeclarado).
--
-- SÓ LEITURA: nenhum comando aqui altera dados. Rode no SQL Editor do
-- Supabase, um bloco por vez, e mande o resultado.


-- =========================================================
-- Q1: alguma conta ainda SEM e-mail confirmado?
-- =========================================================
-- Com "Confirm email" desligado, o Supabase preenche email_confirmed_at na
-- hora do cadastro. Se der 0 aqui, ninguém fica trancado do lado de fora
-- quando ligarmos a confirmação.
SELECT
  count(*)                                              AS total_contas,
  count(*) FILTER (WHERE email_confirmed_at IS NULL)    AS sem_confirmacao
FROM auth.users;

-- Quem são (se Q1 der mais que 0)
SELECT u.id, u.email, u.created_at, p.full_name, p.hub, p.is_approved
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
WHERE u.email_confirmed_at IS NULL
ORDER BY u.created_at;


-- =========================================================
-- Q2: contas de login sem perfil (cadastros "pela metade")
-- =========================================================
-- Hoje o perfil é criado pelo navegador logo depois do signUp; se esse
-- passo falhou alguma vez, sobra um auth.users sem profiles. Rodar de novo
-- depois de ligar a confirmação (pega quem cadastrou por uma versão antiga
-- do site em cache).
SELECT u.id, u.email, u.created_at, u.email_confirmed_at
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
WHERE p.id IS NULL
ORDER BY u.created_at;


-- =========================================================
-- Q3 (M4): e-mail de contato diferente do e-mail de login
-- =========================================================
-- Hoje todas as notificações vão para profile_contacts.email (editável no
-- Perfil). Quem aparecer aqui passaria a receber os e-mails em outro
-- endereço (o de login) depois da mudança.
SELECT
  count(*)                                                          AS total_com_contato,
  count(*) FILTER (WHERE pc.email IS NULL OR trim(pc.email) = '')   AS contato_vazio,
  count(*) FILTER (
    WHERE pc.email IS NOT NULL AND trim(pc.email) <> ''
      AND lower(trim(pc.email)) <> lower(u.email)
  )                                                                 AS contato_diferente_do_login
FROM public.profile_contacts pc
JOIN auth.users u ON u.id = pc.user_id;

SELECT p.full_name, p.hub, u.email AS email_login, pc.email AS email_contato
FROM public.profile_contacts pc
JOIN auth.users u ON u.id = pc.user_id
JOIN public.profiles p ON p.id = pc.user_id
WHERE pc.email IS NULL OR trim(pc.email) = ''
   OR lower(trim(pc.email)) <> lower(u.email)
ORDER BY p.full_name;


-- =========================================================
-- Q4: perfis sem linha em profile_contacts
-- =========================================================
SELECT p.id, p.full_name, p.created_at
FROM public.profiles p
LEFT JOIN public.profile_contacts pc ON pc.user_id = p.id
WHERE pc.user_id IS NULL;


-- =========================================================
-- Q5: gatilhos que já existem em auth.users
-- =========================================================
-- Para não criar um segundo gatilho de "novo usuário" em cima de um que
-- alguém tenha criado pelo painel.
SELECT tgname, pg_get_triggerdef(oid)
FROM pg_trigger
WHERE tgrelid = 'auth.users'::regclass AND NOT tgisinternal;
