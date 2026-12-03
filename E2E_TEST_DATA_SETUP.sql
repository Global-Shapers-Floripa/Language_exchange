-- Setup de dados de teste para a suíte E2E (Playwright, ver tests/e2e/)
-- Execute este script no SQL Editor do Supabase (https://app.supabase.com)
--
-- Contexto: os testes de Sessões e Conexões precisam de (1) a conta de login
-- de teste já existente (teste.e2e@seudominio.com, ver .env.test) com
-- speaks/learns preenchidos — senão a plataforma bloqueia o botão "Conectar"
-- com o popup "Acesso restrito" —, (2) um segundo perfil aprovado
-- ("E2E Test Partner") pra servir de alvo fixo e previsível nos dois testes,
-- em vez de mirar em usuários reais da plataforma, e (3) uma conexão já
-- aceita entre as duas contas — sessions.spec.js depende do dropdown de
-- parceiros do AddSessionModal (só lista conexões aceitas) já vir populado,
-- sem depender de connections.spec.js ter rodado antes na mesma sessão.
--
-- PASSO 0 (fora deste script, feito no painel do Supabase): crie o segundo
-- usuário em Authentication → Users → Add user → Create new user, com um
-- e-mail dedicado, ex:
--   e2e.partner@e2etest.local
-- e com "Auto Confirm User" MARCADO. Não use o /signup do site: com
-- "Confirm email" ligado o cadastro exige clicar no link do e-mail, que não
-- chega em @e2etest.local (e o envio volta como bounce no Resend). A senha
-- não importa. Contas criadas pelo painel não ganham perfil automático — o
-- PASSO 2 cria. Sem esse usuário, o PASSO 2 não encontra o auth.users
-- correspondente e não faz nada.


-- =========================================================
-- PASSO 1: Completar o perfil da conta de teste de LOGIN
-- =========================================================

-- hub = 'E2E-TEST' esconde a conta das pessoas reais (Explorar, Comunidade,
-- Admin) e é exigido pela trava de tests/e2e/globalSetup.js.
UPDATE public.profiles
SET speaks = 'Português',
    learns = 'Inglês',
    hub = 'E2E-TEST'
WHERE id = (
  SELECT id FROM auth.users WHERE email = 'teste.e2e@seudominio.com'
);


-- =========================================================
-- PASSO 2: Aprovar e completar o segundo perfil ("E2E Test Partner")
-- =========================================================
-- Ajuste o e-mail abaixo se você cadastrou com um endereço diferente do
-- sugerido no PASSO 0.

-- INSERT ... ON CONFLICT: cria o perfil se a conta veio do painel (sem
-- perfil) ou atualiza se já existir. O e-mail de contato é preenchido
-- sozinho com o de login (gatilho profile_contacts_force_login_email).
INSERT INTO public.profiles (id, full_name, hub, is_approved, speaks, learns)
SELECT id, 'E2E Test Partner', 'E2E-TEST', true, 'Português', 'Inglês'
FROM auth.users WHERE email = 'e2e.partner@e2etest.local'
ON CONFLICT (id) DO UPDATE
SET is_approved = true,
    full_name = 'E2E Test Partner',
    hub = 'E2E-TEST',
    speaks = 'Português',
    learns = 'Inglês';

INSERT INTO public.profile_contacts (user_id)
SELECT id FROM auth.users WHERE email = 'e2e.partner@e2etest.local'
ON CONFLICT (user_id) DO NOTHING;


-- =========================================================
-- PASSO 3: Garantir conexão já aceita entre as duas contas de teste
-- =========================================================
-- sessions.spec.js registra uma sessão contra uma conexão já aceita — o
-- dropdown de parceiros do AddSessionModal só lista conexões com
-- status = 'aceito' (ver useAcceptedConnections). Sem essa linha, rodar
-- sessions.spec.js isolado (sem connections.spec.js ter rodado antes na
-- mesma sessão e deixado a solicitação aceita) deixa o dropdown vazio.
--
-- Remove qualquer solicitação prévia entre as duas contas (em qualquer
-- direção/status) antes de inserir, pra esse script poder ser reexecutado
-- sem duplicar linhas.

DELETE FROM public.connection_requests
WHERE (
  sender_id = (SELECT id FROM auth.users WHERE email = 'teste.e2e@seudominio.com')
  AND receiver_id = (SELECT id FROM auth.users WHERE email = 'e2e.partner@e2etest.local')
) OR (
  sender_id = (SELECT id FROM auth.users WHERE email = 'e2e.partner@e2etest.local')
  AND receiver_id = (SELECT id FROM auth.users WHERE email = 'teste.e2e@seudominio.com')
);

INSERT INTO public.connection_requests (sender_id, receiver_id, status)
VALUES (
  (SELECT id FROM auth.users WHERE email = 'teste.e2e@seudominio.com'),
  (SELECT id FROM auth.users WHERE email = 'e2e.partner@e2etest.local'),
  'aceito'
);


-- =========================================================
-- PASSO 4: Validação — confira que tudo foi mesmo atualizado
-- =========================================================
-- Deve retornar exatamente 2 linhas: a conta de login (speaks/learns
-- preenchidos) e "E2E Test Partner" (is_approved = true, hub = E2E-TEST).

SELECT p.id, p.full_name, p.hub, p.is_approved, p.speaks, p.learns
FROM public.profiles p
JOIN auth.users u ON u.id = p.id
WHERE u.email IN ('teste.e2e@seudominio.com', 'e2e.partner@e2etest.local');

-- Deve retornar exatamente 1 linha, com status = 'aceito'.
SELECT cr.id, cr.sender_id, cr.receiver_id, cr.status
FROM public.connection_requests cr
WHERE cr.sender_id = (SELECT id FROM auth.users WHERE email = 'teste.e2e@seudominio.com')
  AND cr.receiver_id = (SELECT id FROM auth.users WHERE email = 'e2e.partner@e2etest.local');
