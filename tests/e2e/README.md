# Testes E2E (Playwright)

`npm run test:e2e` sobe o site local (`npm run dev`) e roda os testes no
Chrome. **O banco é o Supabase de produção** (o mesmo `.env` do site) — não
existe projeto de teste. Por isso a suíte só usa as contas de teste (hub
`E2E-TEST`) e tem estas proteções:

- **Trava antes de tudo** (`globalSetup.js`): se a conta de login do `.env.test`
  não estiver no hub `E2E-TEST`, nenhum teste roda. Também apaga sobras de
  execuções anteriores (sessões com a nota de teste, convite de call pendente
  entre as contas de teste).
- **Edge Functions bloqueadas** (`fixtures.js`): toda chamada do navegador a
  `/functions/v1/*` é respondida pelo próprio teste com "ok". Nenhum e-mail
  (Resend) nem push sai por esse caminho. Todo `*.spec.js` importa `test`/`expect`
  de `./fixtures`, nunca direto de `@playwright/test`.
- **Gatilhos do banco** (não passam pelo navegador, então o bloqueio acima não
  pega):
  - `chat_messages_push` → `notify-chat-message` (push): só dispara se quem
    **recebe** tiver linha em `push_subscriptions`. As contas de teste não podem
    ter — nunca ative notificações logada numa conta de teste.
  - `call_invites_add_chat_card`: só grava o cartão na conversa, não chama nada
    de fora.
  - `call-reminders` (pg_cron, push de 1 hora antes): só vale para calls
    **confirmadas**. O teste de calls cria e cancela o convite, nunca confirma.
  - Nenhum gatilho do banco manda e-mail.
- **E-mail para `@e2etest.local` é ignorado no servidor** (`send-email`):
  responde sucesso e só registra "e-mail de teste ignorado" no log. É uma rede
  de segurança a mais — o bloqueio do navegador continua sendo o principal.
- **Recusa e bloqueio de pedido não têm E2E**: deixariam a dupla travada por 30
  dias e não há limpeza com service role. Ficam no teste de brechas
  `supabase/queries/teste_brechas_conexao_com_mensagem.sql`.
- **Supabase Auth interceptado no cadastro** (`signup.spec.js`): com "Confirm
  email" ligado, todo cadastro e todo "reenviar" mandam e-mail de verdade pelo
  SMTP (Resend) — e `@e2etest.local` volta como bounce, o que prejudica a
  reputação do domínio. Por isso `/auth/v1/signup`, `/auth/v1/resend` e o login
  "e-mail não confirmado" são respondidos pelo próprio teste: nenhuma conta é
  criada e nenhum e-mail sai. Nunca rode um cadastro de verdade com e-mail de
  teste.
- **Idioma fixo** em `pt-BR` e fuso `America/Sao_Paulo` (`playwright.config.js`).
- **Faixa "Instale o app"** marcada como mostrada agora (regra de 7 dias), para não cobrir cliques no canto de baixo.

## Contas

- Login: e-mail/senha em `.env.test` (ver `.env.test.example`), hub `E2E-TEST`.
- Alvo fixo: "E2E Test Partner" (hub `E2E-TEST`), conexão já aceita com a
  conta de login. Preparação em `E2E_TEST_DATA_SETUP.sql` (na raiz).
  E-mail/senha dele em `.env.test` (`E2E_PARTNER_EMAIL`/`E2E_PARTNER_PASSWORD`):
  o teste de pedido de conexão loga com as duas contas. Sem elas esse teste é
  pulado (os outros rodam normal).
- Conta de teste nova: **só pelo painel do Supabase** (Authentication → Users →
  Add user → Create new user, com **Auto Confirm User** marcado). O cadastro
  pelo site exige clicar no link do e-mail, que não chega em `@e2etest.local`.
  Contas criadas pelo painel não ganham perfil automático — o
  `E2E_TEST_DATA_SETUP.sql` cria.

## O que cada teste deixa no banco

| Teste | Grava | Limpeza |
|---|---|---|
| sessions | 1 sessão privada com a nota de teste | apagada no fim (e no início da próxima execução) |
| calls | 1 convite de call + cartão no chat | convite cancelado no fim; as linhas ficam (sem DELETE) |
| chat | 1 mensagem `[E2E] …` | não dá para apagar pelo site; somem em 90 dias |
| connections | desfaz a conexão da dupla, 1 pedido com mensagem `[E2E] …` (aceito) + a mensagem no chat; usa 1 dos 10 pedidos/24 h da conta de login | termina conectada (e o `globalSetup` reconecta se parou no meio); a mensagem some em 90 dias |
| language | `preferred_language` da conta de teste | volta para `pt` no fim |
| profilePhoto | `profile-photos/profiles/<id>.jpg` da conta de teste | sobrescrito a cada execução |
| signup | nada (Supabase Auth interceptado) | — |

## Rodar

```
npm run test:e2e                       # suíte normal
npx playwright test tests/e2e/chat.spec.js   # um arquivo só
```
