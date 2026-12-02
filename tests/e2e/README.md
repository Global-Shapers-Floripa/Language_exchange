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
- **Idioma fixo** em `pt-BR` e fuso `America/Sao_Paulo` (`playwright.config.js`).
- **Pop-up da pesquisa** do Início marcado como dispensado (cobria a tela).

## Contas

- Login: e-mail/senha em `.env.test` (ver `.env.test.example`), hub `E2E-TEST`.
- Alvo fixo: "E2E Test Partner" (hub `E2E-TEST`), conexão já aceita com a
  conta de login. Preparação em `E2E_TEST_DATA_SETUP.sql` (na raiz).

## O que cada teste deixa no banco

| Teste | Grava | Limpeza |
|---|---|---|
| sessions | 1 sessão privada com a nota de teste | apagada no fim (e no início da próxima execução) |
| calls | 1 convite de call + cartão no chat | convite cancelado no fim; as linhas ficam (sem DELETE) |
| chat | 1 mensagem `[E2E] …` | não dá para apagar pelo site; somem em 90 dias |
| language | `preferred_language` da conta de teste | volta para `pt` no fim |
| profilePhoto | `profile-photos/profiles/<id>.jpg` da conta de teste | sobrescrito a cada execução |
| signup (válido) | 1 conta nova não aprovada | nenhuma — por isso só roda com `E2E_ALLOW_SIGNUP=1` |

## Rodar

```
npm run test:e2e                       # suíte normal
E2E_ALLOW_SIGNUP=1 npm run test:e2e    # inclui o cadastro que cria conta
npx playwright test tests/e2e/chat.spec.js   # um arquivo só
```

No PowerShell: `$env:E2E_ALLOW_SIGNUP=1; npm run test:e2e`.
