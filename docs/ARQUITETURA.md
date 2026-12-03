# Language Exchange — Arquitetura Técnica

Este documento é para quem vai mexer no código. Ele assume que você já leu [PRODUTO.md](./PRODUTO.md) para entender o que a plataforma faz — aqui é sobre **como** ela é construída e **por quê**.

Este documento (assim como o CLAUDE.md na raiz do repo) foi escrito com apoio de IA a partir da leitura do código real em setembro de 2026. Se algo aqui parecer desatualizado no futuro, o código sempre vence — trate este documento como um mapa, não como a fonte de verdade absoluta.

---

## 1. Visão geral da stack e por quê

- **React 19 + Vite** — front-end, sem framework CSS (CSS puro por componente/página).
- **react-router-dom v7** — roteamento, definido como lista flat em `src/App.jsx` (sem arquivo de configuração de rotas separado — `src/routes/index.jsx` existe mas está vazio e não é usado).
- **Supabase** — Postgres + Auth + Storage + Edge Functions, como **backend único**. Não existe um servidor próprio (Node/Express/etc.) rodando em algum lugar — o front-end conversa direto com o Supabase.
- **`lucide-react`** (ícones), **`sweetalert2`** (diálogos/alertas), **`react-globe.gl`** (o globo 3D da landing page), **`react-easy-crop`** (recorte de foto de perfil), **`react-markdown`** (renderiza a política de privacidade em Markdown), **`i18next`/`react-i18next`/`i18next-browser-languagedetector`** (internacionalização), **`@vercel/analytics`** (analytics da Vercel).

### Por que Supabase como backend único

Para um projeto mantido por uma única pessoa não-desenvolvedora profissional, manter um backend próprio (servidor, deploy, escalonamento, patches de segurança) é um custo de manutenção alto. O Supabase entrega banco de dados, autenticação, armazenamento de arquivos e um jeito de rodar código server-side (Edge Functions) sem precisar administrar servidor nenhum — o trade-off é ficar mais dependente das convenções e limitações da plataforma (por exemplo, a lógica de segurança de "quem pode ver o quê" precisa morar em regras de banco — RLS, ver seção 5 — em vez de em código de um servidor próprio).

### Por que não há uma state library (Redux, Zustand, etc.) nem Context para autenticação

Cada página/hook que precisa saber quem é o usuário logado chama `supabase.auth.getUser()` e busca a própria linha da tabela `profiles` diretamente, em vez de ler de um estado global compartilhado. Isso significa mais chamadas repetidas ao Supabase do que o estritamente necessário, mas evita a complexidade de sincronizar um estado global — numa aplicação deste tamanho, sem múltiplas partes da tela precisando reagir simultaneamente a mudanças de usuário, o ganho de uma state library não compensaria a complexidade extra. O único cache que existe (`src/hooks/useCache.js`) é uma otimização pontual para reduzir consultas repetidas ao trocar de página, não uma arquitetura de estado global — ver seção 6.

### Por que não há uma camada de serviço/API formal

A maioria das páginas e hooks chama `supabase.from(...)` diretamente, sem passar por um repositório ou camada de abstração. As únicas exceções são `src/services/supabaseClient.js` (o cliente Supabase singleton) e `src/services/matchService.js` (a lógica de cálculo de compatibilidade) e `src/services/badgeService.js` (lógica de badges). Para um projeto deste porte, introduzir uma camada de abstração adicional multiplicaria arquivos sem eliminar complexidade real — o Supabase já *é* a camada de acesso a dados. Se o projeto crescer bastante (mais telas reutilizando as mesmas consultas complexas), pode valer revisitar essa decisão.

### PWA (Progressive Web App)

O app é instalável e funciona parcialmente offline, via `vite-plugin-pwa` (que gera um Service Worker usando Workbox por baixo dos panos). A estratégia de cache é deliberada, não automática:

- **Chamadas ao Supabase → nunca cacheadas** (`NetworkOnly`). Dados dinâmicos (perfis, sessões, conexões) sempre vêm da rede; nunca mostra dado desatualizado como se fosse atual.
- **Navegação/HTML → `NetworkFirst` com fallback offline.** Tenta buscar a versão mais nova da página; se não houver rede, mostra a última versão em cache (com uma tela de fallback).
- **Assets com hash no nome (JS/CSS gerados pelo build) → `CacheFirst`.** Como o nome do arquivo muda a cada build (o hash é diferente), é seguro servir do cache sem risco de mostrar uma versão velha — um arquivo com hash novo é, por definição, um arquivo diferente.

O registro do Service Worker é manual (não automático), e há um componente próprio (`UpdatePrompt.jsx`) que detecta quando existe uma versão mais nova do app publicada e pergunta ao usuário (via SweetAlert2) se ele quer atualizar.

**Cabeçalhos de segurança (`vercel.json`).** Toda resposta do site sai com `X-Frame-Options: DENY` (nenhum outro site consegue abrir o nosso dentro de um iframe — evita "clickjacking", quando um site malicioso esconde o nosso por baixo e engana a pessoa para clicar, por exemplo, em "Aprovar" no /admin), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` e uma `Permissions-Policy` que desliga câmera, microfone, localização, pagamento, USB e `browsing-topics` (nada disso é usado; a foto entra por seletor de arquivo, e notificações e área de transferência não são afetadas). A **CSP** (lista de origens de onde o site pode carregar script, imagem, fonte e dados) está só em modo **Report-Only**: ela não bloqueia nada, só avisa no console do navegador ("[Report Only] Refused to…") o que *seria* bloqueado. A ideia é observar por um tempo e só depois trocar o nome do cabeçalho para `Content-Security-Policy`. Origens liberadas: o próprio site, o Supabase (`https` e `wss`, para o Realtime), flagcdn (bandeiras), DiceBear (avatar padrão), `i.pravatar.cc` (avatares do globo da landing) e Google Fonts. As mesmas origens de imagem/fonte também estão em `connect-src`, porque o Service Worker busca de novo imagens e fontes para guardar no cache. **Site novo de onde se carrega imagem, fonte ou dados precisa entrar na CSP.** No Preview da Vercel aparecem também avisos de `vercel.live` (a barra de ferramentas da Vercel), que podem ser ignorados.

**Push e instalação.** O código das notificações push fica em `public/push-sw.js` (eventos `push`, `notificationclick` e um "ping" que responde ao site), carregado pelo Service Worker gerado via `workbox.importScripts` em `vite.config.js`. Assim o modo continua `generateSW` — trocar para `injectManifest` obrigaria a reescrever à mão as regras de cache acima. Como a atualização é em modo `prompt`, quem não clicou em "Atualizar" continua com o Service Worker antigo, sem o código de push: por isso o site pergunta ao worker ativo (`PUSH_PING` → `PUSH_PONG`, em `src/utils/push.js`) antes de oferecer "Ativar". O botão "Instalar app" usa o evento `beforeinstallprompt`, guardado no nível do módulo em `src/hooks/useInstallPrompt.js` (ele dispara uma vez só, logo no carregamento); no iPhone/iPad, que não tem esse evento, o botão abre um passo a passo (`InstallIosModal.jsx`). **Em `npm run dev` não há Service Worker** — para testar push localmente, use `npm run build` + `npm run preview`.

---

## 2. Como rodar o projeto do zero

### Pré-requisitos

- Node.js instalado (versão compatível com Vite/React 19 — use uma versão LTS recente).
- Uma conta e projeto no Supabase (para rodar contra um banco próprio, ou credenciais de um projeto Supabase existente).

### Variáveis de ambiente

Crie um arquivo `.env` na raiz com:

```
VITE_SUPABASE_URL=<url do seu projeto Supabase>
VITE_SUPABASE_ANON_KEY=<chave anônima/pública do projeto>
VITE_VAPID_PUBLIC_KEY=<chave pública VAPID, só para notificações push>
```

(Modelo em `.env.example`.) Sem `VITE_VAPID_PUBLIC_KEY`, o app funciona normalmente e trata o push como "não suportado". A chave **privada** VAPID nunca vai no `.env` — fica só nos Secrets das Edge Functions.

O cliente Supabase (`src/services/supabaseClient.js`) **lança um erro assim que o app carrega** se qualquer uma dessas variáveis estiver faltando — então um `.env` ausente ou incompleto quebra o app inteiro imediatamente, o que é intencional (falhar rápido e visivelmente, em vez de deixar o app rodar parcialmente quebrado).

### Comandos

| Comando | O que faz |
|---|---|
| `npm run dev` | Sobe o servidor de desenvolvimento do Vite |
| `npm run build` | Gera o build de produção |
| `npm run preview` | Serve o build de produção localmente, para conferir antes de publicar |
| `npm run lint` | Roda o ESLint (config em `eslint.config.js`) |
| `npm run test:e2e` | Roda os testes end-to-end com Playwright |

### Rodando os testes E2E

Os testes E2E (`tests/e2e/`) precisam de credenciais reais de login contra um projeto Supabase de verdade (não são mockados). Passos:

1. Copie `.env.test.example` para `.env.test` e preencha `E2E_TEST_EMAIL`/`E2E_TEST_PASSWORD`.
2. **Essa conta precisa ser uma conta de teste dedicada, já aprovada (`is_approved = true`) — nunca uma conta de usuário real.** O `.env.test.example` já reforça isso em comentário.
3. Rode `E2E_TEST_DATA_SETUP.sql` (na raiz do repo) contra o banco de teste — ele prepara os dados que os testes esperam encontrar: preenche idiomas da conta de teste principal, cria/configura uma segunda conta fixa "E2E Test Partner" (com `hub = 'E2E-TEST'`) e já cria uma conexão aceita entre as duas.

Contas com `hub = 'E2E-TEST'` são filtradas/escondidas em várias consultas de produção (busca de parceiros, mural de badges, painel Admin) para que dados de teste nunca apareçam misturados com usuários reais — exceto para o e-mail da desenvolvedora do projeto, que continua vendo essas contas no Admin para poder depurar os testes.

### Edge Functions

As Edge Functions (`supabase/functions/`, runtime Deno) **não fazem parte do build do Vite** — são deployadas separadamente via Supabase CLI, direto para o projeto Supabase. Secrets (Supabase → Edge Functions → Secrets, nunca no `.env` do front-end):

- `RESEND_API_KEY` — `send-email`, para enviar via Resend.
- `VAPID_PRIVATE_KEY` (JWK, JSON de uma linha) e `VAPID_CONTACT` (e-mail de contato) — push, usados por `_shared/push.ts`. Sem eles, o push fica desligado e só os e-mails saem.
- `CRON_SECRET` — `call-reminders` e `notify-chat-message`; o **mesmo valor** fica no Vault do banco com o nome `call_reminders_cron_secret`, de onde o agendamento e o trigger do chat leem.
- `APP_URL` (opcional) — domínio usado nos links dos e-mails.

Código compartilhado entre funções fica em `supabase/functions/_shared/` (`format.ts` datas/fusos/idioma, `push.ts` envio de push e proteção contra repetição, `pushTexts.ts` textos dos avisos). O deploy de cada função empacota o que ela importa de lá — **mudou algo em `_shared`, faça deploy de novo de todas as funções que importam o arquivo.**

#### Configurar as notificações push (uma vez por projeto)

1. Gerar as chaves: `npx @pushforge/builder vapid` (Node 20+). Sai uma chave pública (texto curto) e uma privada em JWK (`{"alg":"ES256",...}`).
2. Chave pública → variável `VITE_VAPID_PUBLIC_KEY` na Vercel (Production/Preview) e no `.env` local se for testar. Chave privada → secret `VAPID_PRIVATE_KEY`; e-mail de contato → `VAPID_CONTACT`.
3. Aplicar `supabase/migrations/20261201120000_add_push_notifications.sql` no SQL Editor.
4. Deploy de `send-email`, `notify-connection-request`, `notify-call-invite`, `notify-connection-accepted` e `call-reminders`.
5. Criar `CRON_SECRET` (um texto aleatório) nos Secrets **e** no Vault (`select vault.create_secret('<valor>', 'call_reminders_cron_secret');` no SQL Editor — o valor não vai para nenhum arquivo).
6. Aplicar `supabase/migrations/20261201120100_schedule_call_reminders.sql`.
7. Redeploy do front na Vercel (para pegar `VITE_VAPID_PUBLIC_KEY`).

Trocar as chaves VAPID depois invalida todas as inscrições existentes (as pessoas precisam ativar de novo).

#### Ligar o chat (uma vez por projeto, depois do push configurado)

1. Aplicar `supabase/migrations/20261203120000_add_chat.sql` no SQL Editor (tabelas, RLS, triggers, funções, Realtime e a limpeza diária `chat-cleanup`). Não precisa ligar o Realtime pelo painel: a migration adiciona `chat_messages` e `call_invites` à publicação `supabase_realtime`.
2. Deploy de `notify-chat-message` (e de novo de todas as funções que importam `_shared/pushTexts.ts`: `notify-connection-request`, `notify-connection-accepted`, `notify-call-invite`, `call-reminders`).
3. Aplicar `supabase/migrations/20261203120100_chat_push_trigger.sql` (o trigger que chama a função). Sem segredo novo: usa o `CRON_SECRET`/`call_reminders_cron_secret` que já existe.
4. Redeploy do front na Vercel.

---

## 3. Fluxo de trabalho / convenções de contribuição

- **Nunca commitar direto na `main`**, nem para ajustes pequenos de UI, a menos que combinado o contrário. O fluxo padrão é: **branch de feature → teste manual → merge para `main`**.
- **Mudanças que tocam o banco de dados** (alteração de schema, política de RLS, função `SECURITY DEFINER`) **ou Edge Functions** devem ser propostas como plano e discutidas antes de serem executadas. Não existe uma suíte de testes automatizados cobrindo o banco além dos E2E do Playwright (que cobrem só alguns fluxos de UI, não o schema/RLS em si) — então mudanças de banco são as mais difíceis de reverter com segurança, e merecem mais cautela que uma mudança de front-end.
- Ajustes visuais/CSS são feitos direto no código, sem verificação automatizada por screenshot — se uma mudança visual precisar de confirmação, o caminho é perguntar/mostrar antes de aplicar, não instalar ferramentas de automação de navegador para tirar prints. (Playwright é usado *só* para testes E2E funcionais — login, cadastro, recuperação de senha etc. — não para conferir visual.)

---

## 4. Estrutura de pastas

```
src/
  pages/<Feature>/       Uma pasta por rota/funcionalidade — componente JSX + CSS próprio
  components/common/     Widgets reutilizáveis (modais, selects, PersonAvatar)
  components/layout/     DashboardLayout — casca (sidebar + header) de toda página autenticada
  hooks/                 Hooks de acesso a dados (usePartners, useSessions, etc.) — ver seção 5/6
  services/              supabaseClient.js, matchService.js, badgeService.js
  constants/             Dados estáticos (países, idiomas, interesses, badges)
  utils/                 securityUtils.js (validação/rate-limit client-side), countryFlag.js, imageResize.js,
                          whatsapp.js (telefone → número do wa.me), calendar.js (datas, Google Calendar, .ics)
  i18n/                  Configuração i18next + arquivos de tradução por idioma/namespace
  legal/                 Política de privacidade em Markdown, por idioma

supabase/
  functions/             Edge Functions (Deno) — deployadas separadamente
  migrations/            Migrations SQL tracked (histórico parcial — ver seção 5)

<raiz do repo>
  *.sql                  Scripts SQL aplicados manualmente via SQL Editor do Supabase, documentados
                          depois (não fazem parte do histórico de migrations tracked)
tests/e2e/                Testes Playwright
```

Componentes da "Primeira call" em `components/common/`: `FirstContactActions.jsx` (botões "Mandar oi"), `FirstCallGuide.jsx` (roteiro recolhível), `ProposeCallForm.jsx` (formulário "Propor uma call", dentro do `PartnerModal`) e `CallsSection.jsx` (seção "Calls", no topo da página Sessões), com os dados vindos de `hooks/useCallInvites.js`. O mesmo hook alimenta o quadro "O que precisa de você" do Início (`NeedsYouCard.jsx`). Ver o fluxo completo na seção 6.

Chat: a página fica em `pages/Messages/` (`Messages.jsx` monta lista + conversa; `ConversationList.jsx`, `ChatThread.jsx`, `ChatComposer.jsx` e `chatFormat.js` com as datas). Dados em `hooks/useChatSummary.js` (resumo + canal Realtime, no nível do módulo) e `hooks/useChatThread.js` (uma conversa). O cartão de convite de call (`components/common/CallInviteCard.jsx`) é o mesmo na seção Calls e no chat. Ver o fluxo na seção 6.

**`src/components/common/PersonAvatar.jsx`** merece nota especial: é o único lugar onde a foto de uma pessoa deve ser renderizada em todo o app (mostra `photo_url` se existir, ou um avatar gerado deterministicamente a partir do ID do usuário, caso contrário). Toda tela que mostra avatar (grade de parceiros, cabeçalho, tabela de admin, editor de perfil, listas de conexões) passa por esse componente — uma mudança futura de estilo de avatar toca um arquivo só, não seis.

---

## 5. Modelo de dados

**Nota importante antes de começar:** boa parte do schema deste projeto **não tem migration versionada** — várias tabelas (incluindo a própria `profiles`, a mais central de todas) foram criadas manualmente pelo SQL Editor do Supabase, sem nenhum script correspondente salvo no repositório. Isso não é bagunça ou descuido atual: é o histórico real do projeto, que começou antes de existir uma pasta `supabase/migrations/` com disciplina de versionamento. A pasta `supabase/migrations/` existe e é usada desde julho de 2026 (começando pela migration que fechou uma brecha de segurança em `profiles`) — mudanças de schema/RLS novas devem ir lá, não como mais um `.sql` solto na raiz. **Atenção:** mesmo as migrations dessa pasta são aplicadas **à mão**, colando o arquivo no SQL Editor do Supabase. Nunca rodar `supabase db push`: as mudanças antigas nunca foram registradas no histórico de migrations do Supabase, então o `db push` acharia que nenhuma foi aplicada e tentaria rodar todas de novo. O schema de `profiles` abaixo foi **inferido a partir do código** que a referencia (hooks, RLS policies, migrations que alteram colunas dela), não copiado de um script de criação — porque esse script nunca existiu no repo.

**SQL aplicado em produção que não está na `main`:** as migrations da branch `feature/email-scheduling-foundation` (`20260911100000` a `20260911100400`) já rodaram em produção (conferido em 2026-12-02), embora os arquivos e a mudança correspondente em `send-email` só existam naquela branch. Elas criaram `profiles.approved_at`, `profiles.last_seen_at`, `profiles.profile_complete` (coluna gerada), a tabela `email_log` e a função `touch_last_seen()`, e reescreveram `approve_profile()` (ver "Funções `SECURITY DEFINER`" abaixo). O site ainda não usa nada disso.

**Desfazer:** quando uma migration tem um script de "voltar atrás", ele fica em `supabase/rollbacks/`, com o mesmo timestamp e o sufixo `_desfazer.sql`. A pasta fica fora de `migrations/` de propósito, para nunca ser aplicada por engano.

### `profiles`

Tabela central, referenciada por quase tudo. Colunas conhecidas (inferidas): `id` (ligada a `auth.users`), `full_name`, `hub`, `description`, `country`, `speaks`, `learns`, `interests` (todas essas três como strings separadas por vírgula, não arrays — ver seção 9), `photo_url`, `is_approved` (bool), `is_admin` (bool), `preferred_language` (`pt`/`en`/`es`, default `en` — adicionada em 2026-07-14 para os e-mails transacionais saberem em que idioma escrever; o default é inglês, não português, por decisão de produto explícita registrada na migration). Desde 2026-12, o `SignUp.jsx` grava o idioma da tela no cadastro e ativar as notificações atualiza a coluna para o idioma atual; o seletor de idioma (painel e landing, se logado) também salva. `preferred_language_set_at` (`NULL` = nunca escolheu) é preenchida só por um trigger quando um usuário logado grava o idioma; enquanto for nula, o `DashboardLayout` salva o idioma da tela uma vez ao carregar (ver CLAUDE.md, "Idioma preferido"). As colunas `email`/`phone` existiram nesta tabela no passado e foram removidas (ver `profile_contacts` abaixo).

RLS de `profiles` hoje (só para quem está logado, ver "Quem as políticas atingem" abaixo): SELECT liberado para o dono da linha, para admins, ou para qualquer perfil com `is_approved = true` **desde que quem lê também esteja aprovado** (função `is_approved_user()`, migration `20261208120000`). Antes de 2026-07-10 era liberado para qualquer um, aprovado ou não (brecha fechada na migration `enforce_approval_gate_rls`); até dezembro de 2026, uma conta pendente recém-criada ainda conseguia ler todos os perfis aprovados pela API (achado A3 da auditoria de 2026-12-02). A própria linha continua sempre visível — o login, a tela de pendente e a troca de idioma dependem disso. UPDATE é restrito por coluna: usuários autenticados só podem alterar as colunas "normais" de perfil (`full_name, country, description, speaks, learns, interests, photo_url, updated_at`) — não podem, via API direta, alterar `is_admin` ou `is_approved` de si mesmos (isso era possível antes de 2026-07-04, uma brecha de escalonamento de privilégio já corrigida). Aprovar um usuário ou torná-lo admin exige uma função `SECURITY DEFINER` própria, chamável só por quem já é admin.

### `sessions`

Registro de uma sessão de prática. Colunas: `id`, `user_id` (→ `auth.users`, quem registrou), `partner_id` (→ `profiles`, com quem praticou), `date`, `duration` (minutos, default 60), `languages`, `status`, `notes`, `session_photo_url`, `created_at`, `updated_at`.

`status` começou como um campo sem uso real e foi reaproveitado depois (migration `sessions_public_visibility`) com o vocabulário: `privada` (default) → `pendente_aprovacao` (pedido de tornar pública, aguardando o parceiro) → `publica`. RLS de SELECT: dono da sessão, o parceiro dela, ou — se `status = 'publica'` — qualquer pessoa logada **e aprovada** (`is_approved_user()`, migration `20261208120000`). A transição `pendente_aprovacao → publica/privada` não é feita por UPDATE direto (o parceiro não tem permissão de UPDATE na linha inteira via RLS) — é feita pela função `SECURITY DEFINER` `approve_public_session(session_id, decision)`, que só permite a alteração se quem está chamando for de fato o `partner_id` daquela sessão e ela estiver `pendente_aprovacao`.

**Trigger `sessions_guard_client_write`** (mesma migration; achado M1 da auditoria — antes o dono gravava `publica` direto, com qualquer parceiro): vale só para escrita direta do site/API (`current_user = 'authenticated'`; a RPC acima roda como dono da função e passa direto, assim como SQL Editor e service role). Regras: o dono precisa estar aprovado; INSERT só como `privada`/`pendente_aprovacao`, com parceiro diferente do dono e **conexão aceita** entre os dois; `user_id` nunca muda; o status novo só pode ser `privada`/`pendente_aprovacao` (`publica` só pela RPC); sessão `publica` não pode ser editada — só voltar para `privada`; o parceiro só muda numa sessão que está e continua `privada`, e o novo também precisa de conexão aceita. A conexão só é conferida no INSERT e na troca de parceiro, então sessões antigas de conexões desfeitas continuam podendo pedir para ficar públicas e ser apagadas. O site só faz INSERT, UPDATE `privada → pendente_aprovacao` e DELETE — não existe edição de sessão.

### `connection_requests`

Pedido de conexão entre dois perfis. Colunas: `sender_id`, `receiver_id` (ambos → `profiles`), `status` (`pendente`/`aceito`/`rejeitado`). RLS de INSERT exige que **tanto quem envia quanto quem recebe** estejam com `is_approved = true` (fechado junto da brecha de `profiles` em 2026-07-10 — antes, um usuário não aprovado conseguia mandar pedido para alguém aprovado). Políticas de DELETE (cancelar pedido enviado, ou rejeitar recebido) foram adicionadas depois da criação da tabela — sem elas, um DELETE bloqueado por RLS "funcionava" sem erro na tela mas não apagava a linha de verdade (ver nota sobre isso na seção 9, é um padrão recorrente no projeto).

### `profile_contacts`

Guarda `email` e `phone` **separados** de `profiles`. Motivo: `profiles` precisa ter SELECT público (para a busca/grade de parceiros funcionar), e ter e-mail/telefone direto nela vazaria esse contato para qualquer chamada de API, mesmo sem conexão aceita. RLS de SELECT: o dono da linha, um admin, ou alguém com uma `connection_requests` de status `aceito` envolvendo os dois (checado nas duas direções). Também tem `weforum_link` (adicionado depois, ajuda o admin a confirmar legitimidade do cadastro).

### `session_reactions` + view `session_reaction_counts`

Curtidas em sessões públicas. `session_reactions` tem `session_id`, `user_id` (aqui ligada direto a `profiles`, não a `auth.users` — de propósito, para permitir que o PostgREST monte automaticamente o "join" embutido nas consultas), com `UNIQUE(session_id, user_id)` garantindo que cada pessoa só curte uma vez por sessão. Leitura para qualquer pessoa logada e aprovada (ou a própria curtida); INSERT só da própria curtida, sendo aprovada e numa sessão que a pessoa consegue ver; DELETE só da própria curtida (migration `20261208120000` — antes a leitura era `true` e uma conta pendente curtia qualquer sessão pelo id). A view `session_reaction_counts` só soma essas curtidas por sessão, para não precisar contar na aplicação.

### `call_invites`

Convites de call do pacote "Primeira call" (migration `20261015120000_add_call_invites.sql`, aplicada à mão pelo SQL Editor em produção em 2026-11-30 — cria a tabela, a RLS e as duas funções `respond_call_invite`/`cancel_call_invite`). Colunas: `sender_id`/`receiver_id` (→ `profiles`, `ON DELETE CASCADE`), `proposed_times` (`timestamptz[]`, 1 a 3), `duration_minutes` (30/45/60), `languages` (**códigos** separados por vírgula, mesmo formato de `sessions.languages`), `meeting_link` (opcional, só `https://`), `chosen_time`, `status` (`pendente` → `confirmado`/`recusado`/`cancelado`), `cancelled_by`, `sender_timezone`/`receiver_timezone` (fuso IANA do navegador de cada um, só para formatar datas nos e-mails — o de quem recebe só é conhecido quando ela responde), `notified_status` (escrito só pela Edge Function, evita reenviar o mesmo e-mail), `reminder_sent_at` (quando saiu o lembrete push de 1 hora — escrito só por `claim_due_call_reminders()`), `created_at`, `updated_at`. Cada linha é só texto (~300-500 bytes), sem fotos.

RLS: SELECT só para `sender_id`/`receiver_id`. INSERT só em nome próprio, com `status = 'pendente'`, os dois aprovados, uma `connection_requests` `aceito` entre eles (nas duas direções) e todos os horários no futuro — essa última regra fica na policy, e não num `CHECK`, porque um `CHECK` com `now()` seria reavaliado em todo UPDATE e cancelar uma call antiga passaria a falhar. **Não há policy de UPDATE nem DELETE:** toda mudança de estado passa por `respond_call_invite`/`cancel_call_invite` (abaixo). Um índice único parcial (`LEAST/GREATEST` do par, `WHERE status = 'pendente'`) garante no máximo um convite pendente por par de pessoas, nas duas direções — o front reconhece a violação (código `23505`) e mostra "já existe um convite pendente".

### `push_subscriptions` e `push_dedup`

Notificações push (migration `20261201120000_add_push_notifications.sql`). `push_subscriptions`: uma linha por aparelho/navegador em que a pessoa ativou — `user_id` (→ `profiles`, `ON DELETE CASCADE`), `endpoint` (URL do serviço de push do navegador, **única**), `p256dh`/`auth` (chaves do navegador para criptografar o aviso), `user_agent`, `created_at`, `last_used_at` (último envio que deu certo, escrito pela Edge Function). RLS: SELECT/INSERT/DELETE só das próprias linhas, **sem UPDATE** (para trocar, o site apaga e cria de novo). Quem lê para enviar é a Edge Function, com a chave de serviço.

`push_dedup`: só `key` (PK) + `created_at`, com chaves tipo `connection_request:<id>` e `connection_accepted:<id>`. RLS ligada e **nenhuma policy** — só a chave de serviço mexe. A Edge Function tenta inserir a chave antes de avisar; se já existe (`23505`), o aviso já saiu. Qualquer outro erro nessa tabela deixa o aviso sair (melhor um aviso repetido do que nenhum e-mail). Foi feita uma tabela separada, e não uma coluna em `connection_requests`, porque a policy de UPDATE dessa tabela nunca foi versionada — uma coluna que a pessoa pudesse "zerar" permitiria reenviar avisos.

Lembrete de 1 hora: `call_reminder_is_due(call_invites)` (a regra, usada pelo agendamento e pela função abaixo) e `claim_due_call_reminders()` (marca `reminder_sent_at` e devolve só as calls marcadas por aquela chamada) — as duas executáveis só pela `service_role`. Regra: `confirmado`, `reminder_sent_at` nulo, começa nos próximos 60 minutos e foi confirmada com pelo menos 90 minutos de antecedência (`updated_at <= chosen_time - 90 min`, migration `20261202120000_call_reminder_90_min.sql` — antes eram 60, e uma call confirmada ~61 minutos antes recebia o lembrete 1 minuto depois do aviso de confirmada; depois de confirmada, a linha só muda de novo se for cancelada). O agendamento `call-reminders` (pg_cron, a cada 5 minutos, migration `20261201120100_schedule_call_reminders.sql`) só chama a Edge Function via pg_net quando existe alguma call na regra — minutos sem call não gastam invocação.

### `chat_messages` e `chat_reads`

Chat (migration `20261203120000_add_chat.sql`). A conversa é identificada pelo **par de pessoas**, não pela linha de `connection_requests` — por isso "Desfazer conexão" (que apaga essa linha) não apaga a conversa.

`chat_messages`: `id` (`bigint` sequencial — ocupa menos que UUID e serve de cursor para "carregar anteriores"), `sender_id`/`recipient_id` (→ `profiles`, `ON DELETE CASCADE`), `kind` (`text` ou `call_invite`), `body` (texto de 1 a 1.000 caracteres, com pelo menos um que não seja espaço; nulo nos cartões), `call_invite_id` (→ `call_invites`, `ON DELETE CASCADE`; só nos cartões), `created_at` (sempre `now()`, forçado pelo trigger — o site não escolhe a data). Índices: (`recipient_id`, `sender_id`, `id`), (`sender_id`, `recipient_id`, `id`), (`sender_id`, `created_at`) para o limite anti-abuso e um parcial em `call_invite_id`. ~300-400 bytes por mensagem com índices. RLS: SELECT só para as duas pessoas (admin não lê pelo site); INSERT só em nome próprio, só `kind = 'text'`, os dois aprovados e uma `connection_requests` `aceito` entre eles — sem conexão, a conversa fica só para leitura; **sem UPDATE/DELETE**.

Triggers:
- `chat_messages_before_insert` (BEFORE INSERT): força `created_at = now()` e, para texto, recusa a 21ª mensagem da mesma pessoa no mesmo minuto com o código **`CH429`** (o front reconhece pelo código, não pelo texto — diferente das funções de call).
- `call_invites_add_chat_card` (AFTER INSERT em `call_invites`, função `chat_add_call_invite_card`, `SECURITY DEFINER`): cria a mensagem `call_invite` na conversa. O cartão lê o estado **atual** do convite pela junção na leitura, então não precisa de trigger nas mudanças de estado.
- `chat_messages_push` (AFTER INSERT, só texto; migration `20261203120100_chat_push_trigger.sql`): ver "Chat" na seção 6.

`chat_reads`: (`user_id`, `partner_id`) PK, `last_read_at` (tudo até aqui conta como lido; nulo = nunca abriu), `active_until` (até quando a conversa está aberta na tela), `updated_at`. RLS: só SELECT da própria linha — escrita só pelas funções `mark_chat_read`/`set_chat_viewing` (relógio do servidor).

`get_chat_conversations()` (roda como o usuário, sem `SECURITY DEFINER`): uma linha por conversa com a última mensagem (texto cortado em 120 caracteres), `unread_count` (mensagens recebidas depois de `last_read_at`, incluindo cartões) e `is_connected`. Alimenta a lista, a bolinha do menu e o Início.

Limpeza: pg_cron `chat-cleanup`, todo dia às 03:00 UTC, roda `cleanup_old_chat_messages()` (apaga mensagens com mais de 90 dias e linhas de `chat_reads` paradas há 90 dias; devolve quantas mensagens apagou — dá para chamar à mão no SQL Editor para testar).

### Views de badges

Uma view por badge (ou uma compartilhada, quando dois badges precisam da mesma conta), sempre agregando só sessões com `status = 'publica'` (ver PRODUTO.md, seção 5):

| View | Devolve (por `user_id`) | Badge |
|---|---|---|
| `badge_polyglot_holders` | `distinct_language_count`, idiomas distintos em sessões públicas próprias | Poliglota |
| `badge_photo_memory_holders` | só o `user_id` de quem tem sessão pública própria com foto | Photo Memory |
| `badge_sessions_count_holders` | `session_count`, sessões públicas próprias | Praticante |
| `badge_hours_practiced_holders` | `total_minutes`, soma de `duration` (minutos) das sessões públicas próprias; a conversão para horas é feita em `badgeService.js` | Dedicação |
| `badge_partner_stats` | `max_partner_sessions` (mais sessões com uma mesma pessoa) e `distinct_partners_count`, contando a pessoa como dona **ou** parceira | Parceiro Fiel e Quebra-Gelo |

"Própria" = `user_id` da sessão (quem registrou); só `badge_partner_stats` conta também `partner_id`. Nada disso expõe dado novo: são números tirados de sessões que já são públicas, e uma sessão só fica pública com a concordância do parceiro.

**Origem no banco:** as 3 views da leva 2 foram escritas em `20260722090000_add_badge_wave2_views.sql`, mas a fonte oficial agora é `20261205120000_badge_views_security_invoker.sql`. Essa migration usa `CREATE OR REPLACE`, então cria as 3 views mesmo que a de julho nunca tenha sido aplicada (antes havia dúvida se tinha sido), e também liga `security_invoker = on` nas 6 views (as 5 acima + `session_reaction_counts`). Sem essa opção, uma view no Postgres roda com as permissões do dono e **ignora a RLS** das tabelas (o Advisor do Supabase marca isso como "Security Definer View"); com ela, a RLS de `sessions` continua valendo dentro da view. O resultado é o mesmo, porque a policy de `sessions` já libera sessões públicas para qualquer pessoa logada.

**No front:** `badgeService.js` tem um `get*` (uma consulta em lote por lista de ids, devolve `Map`/`Set`) e um `evaluate*` (puro) por badge. `fetchBadgeData(userIds)` roda todos os `get*` com `Promise.allSettled`: se uma view falhar (não existe, erro de rede), os badges dela ficam bloqueados e sem progresso, e o resto da página segue normal. `evaluateAllBadges(userId, data)` monta a lista dos 6 badges ativos, usada pelos dois lugares que mostram badges: `EditProfile.jsx` (grade do perfil) e `useCommunityBadges.js` (mural da Comunidade).

### RLS explicado do zero

**RLS (Row Level Security)** é um recurso do Postgres que permite dizer, para cada tabela, quais *linhas* um usuário pode ver/alterar — não só "essa pessoa pode acessar essa tabela", mas "essa pessoa só pode ver as linhas que atendem a essa condição". Sem RLS, qualquer chamada autenticada à API do Supabase enxergaria a tabela inteira, do jeito que ela é — o que seria um problema sério, já que o front-end fala direto com o banco (sem um servidor no meio filtrando o que cada um pode ver). RLS é, então, a **verdadeira camada de segurança** deste projeto — não o código React, que só decide o que *mostrar*, não o que o banco *permite*.

Um comportamento do Postgres/PostgREST que aparece várias vezes no código deste projeto e que vale entender bem: **quando uma operação (`UPDATE`/`DELETE`) é bloqueada por RLS porque a linha não é visível/permitida para quem chamou, o Supabase não retorna um erro** — ele retorna sucesso, só que com **zero linhas afetadas**. Ou seja, `error` fica vazio, mas nada mudou de fato no banco. Por isso, em vários pontos sensíveis do código (cancelar/rejeitar conexão, decidir sessão pública, upload+insert de foto de sessão), depois de um `.update()`/`.delete()` o código pede de volta as linhas afetadas via `.select()` e confere se o array veio vazio — só checar `error` não é suficiente para saber se a operação realmente aconteceu.

### Quem as políticas atingem (`TO authenticated`)

Uma política criada sem dizer `TO <papel>` vale para **todo mundo**, inclusive o papel `anon`: o visitante sem login. A chave "anon" do Supabase fica dentro do código do site, ao alcance de qualquer pessoa. Até 2026-12-06, as 30 políticas das tabelas do app eram assim, e quem tivesse essa chave conseguia ler, sem login, todos os perfis aprovados e todas as sessões públicas. A migration `20261206120000_security_advisor_fixes.sql` passou todas para `TO authenticated` com `ALTER POLICY`, que muda só o "para quem vale" e mantém as condições. O site não perde nada: ele só fala com essas tabelas com alguém logado, inclusive no cadastro, porque o `signUp` já devolve uma sessão (a política de INSERT de `profile_contacts` exige `auth.uid()`, e o cadastro funciona). **Política nova deve sempre ter `TO authenticated`.**

O mesmo vale para funções: o Supabase dá permissão de executar toda função nova **diretamente** ao `anon`, então `REVOKE ALL ... FROM PUBLIC` sozinho não basta. Toda RPC nova precisa de `REVOKE EXECUTE ... FROM PUBLIC, anon` e `GRANT EXECUTE ... TO authenticated` (ou só `service_role`).

### Storage (buckets e regras)

Três buckets, todos **públicos**: `profile-photos`, `session-proofs` e `email-assets` (o logo dos e-mails). Como são públicos, as fotos aparecem pela URL pública (`getPublicUrl`), que **não passa pelas regras**. As regras só controlam o que se faz pela API: listar, enviar, sobrescrever e apagar.

Regras desde a migration `20261206120000_security_advisor_fixes.sql` (só para logados, só nos próprios arquivos, pelo nome que o site usa):

| Bucket | Arquivo que cada pessoa pode ler/enviar/atualizar/apagar | Quem grava |
|---|---|---|
| `profile-photos` | exatamente `profiles/<meu-id>.jpg` | `EditProfile.jsx` (envia com `upsert`, que sobrescreve o mesmo arquivo; não apaga antes) |
| `session-proofs` | nomes que começam com `sessions/session_<meu-id>_` | `useAddSession.js` (envia; apaga se a sessão não for salva) |
| `email-assets` | nenhum: só pelo painel do Supabase | — |

A leitura (SELECT) do próprio arquivo continua liberada porque, no Storage, **apagar e sobrescrever também exigem SELECT**. Ninguém consegue listar o bucket inteiro. Se o padrão de nome dos arquivos mudar no código, as regras precisam mudar junto.

Antes dessa migration: qualquer pessoa, mesmo sem login, listava `profile-photos` e `session-proofs` inteiros. Isso incluía fotos de sessões privadas, que dava para achar porque o nome do arquivo leva o id da pessoa. Qualquer pessoa logada podia enviar ou sobrescrever qualquer arquivo de qualquer bucket, e **não existia regra de DELETE**, então os `.remove()` do site nunca apagaram nada (falhavam em silêncio).

### Funções `SECURITY DEFINER`

São funções do Postgres que rodam com o privilégio de quem *criou* a função, não de quem a *chama* — usadas quando é preciso fazer algo que a RLS normal não permitiria para o usuário comum, mas de forma controlada (a própria função checa manualmente se quem chamou tem permissão para aquela ação específica):

- **`approve_profile(target_id)`** — só quem é admin (checado dentro da função) pode chamar. Marca `is_approved = true` e `approved_at = now()`, só se a pessoa ainda não estava aprovada. Essa é a versão em produção, da branch `feature/email-scheduling-foundation`; o arquivo `20260704120000` da `main` tem a versão antiga, sem `approved_at`.
- **`touch_last_seen(threshold_hours)`** — grava `last_seen_at = now()` na linha de quem chama, no máximo uma vez a cada N horas (padrão 12). Existe em produção, mas o site ainda não a chama.
- **`approve_public_session(session_id, decision)`** — só o `partner_id` daquela sessão específica pode chamar, e só se ela estiver `pendente_aprovacao`; muda o `status` para `publica` ou de volta para `privada`.
- **`respond_call_invite(invite_id, chosen_time, timezone)`** — só o `receiver_id` do convite, só se `pendente`. `chosen_time` precisa estar em `proposed_times` e no futuro (e a conexão ainda precisa existir) → `confirmado`; `NULL` → `recusado` ("Nenhum horário serve"). Guarda o fuso de quem respondeu.
- **`cancel_call_invite(invite_id)`** — convite `pendente`: só quem propôs cancela (quem recebeu usa "Nenhum horário serve"). Convite `confirmado`: qualquer uma das duas pessoas cancela, enquanto a call não terminou. Grava `cancelled_by`.
- As duas devolvem a linha atualizada ou lançam **erro explícito** — diferente de um `.update()` barrado por RLS, não existe o "sucesso com zero linhas" aqui. Todas as recusas usam o mesmo código de erro genérico do Postgres (`P0001`); o que diferencia o motivo é só o **texto** da mensagem (ex.: "Este convite não está mais pendente", "Esse horário já passou"). O front depende desses textos — ver seção 10.
- **`mark_chat_read(partner_id, viewing)`** / **`set_chat_viewing(partner_id, viewing)`** — gravam a linha de `chat_reads` de quem chama (`auth.uid()`), com o relógio do servidor: a primeira marca a conversa como lida (e, com `viewing = true`, "aberta" pelos próximos 45 s); a segunda só liga/desliga o "aberta". Devolvem a linha gravada.
- **`chat_add_call_invite_card()`** e **`chat_message_push()`** — funções de trigger do chat (não chamáveis pelo site): a primeira cria o cartão do convite (a policy de INSERT só aceita texto); a segunda lê `push_subscriptions`, `chat_reads` e o segredo do Vault para decidir se chama `notify-chat-message`.
- **`is_admin()`** — função auxiliar usada dentro de outras políticas de RLS, para checar se quem está fazendo a consulta é admin sem cair em recursão (uma política de RLS em `profiles` que precisasse consultar `profiles` de novo para checar `is_admin` entraria em loop).

---

## 6. Fluxos não-óbvios, passo a passo

### Solicitação de conexão: do envio ao contato visível

1. Usuário A manda solicitação (`connection_requests`, `status = pendente`, `sender_id = A`, `receiver_id = B`) — mas só se ambos estiverem aprovados (RLS de INSERT).
2. Isso dispara a Edge Function `notify-connection-request`, que confirma (usando o JWT de quem chamou, respeitando RLS normal) que quem chamou é de fato o `sender_id` e que o pedido está `pendente` — uma dupla checagem de posse antes de fazer qualquer coisa privilegiada. Só depois disso ela usa a chave de serviço (que ignora RLS) para lê o e-mail de B em `profile_contacts` (que a RLS normal bloquearia nesse momento, já que ainda não há conexão aceita) e envia o e-mail de aviso via `send-email`, seguido do push (se B ativou). Uma chave em `push_dedup` impede reenviar se a função for chamada de novo com o mesmo pedido.
3. **Caso especial:** se B já tinha mandado uma solicitação para A antes (pedido cruzado), o sistema não cria uma segunda linha — trata como aceite mútuo automático na linha já existente.
4. B decide aceitar ou rejeitar. Se aceitar, `status = aceito`. A partir daqui, a RLS de `profile_contacts` libera o SELECT do contato de cada um para o outro (checando as duas direções). Logo depois do UPDATE, o `PartnerModal` chama `notify-connection-accepted` com `{ request_id, mutual }` (best-effort): e-mail `connection_accepted` + push para A; no caso especial do passo 3 (`mutual: true`), para os dois.
5. Se A quiser cancelar o pedido, ou B quiser rejeitar, é um DELETE — garantido pelas políticas de DELETE específicas de cada papel (sender cancela o que enviou, receiver rejeita o que recebeu).

### Tornar uma sessão pública

1. Sessão já existe como `privada`. O dono pede aprovação — status muda para `pendente_aprovacao`, e o site chama `notify-session-public` com `{ session_id, event: "request" }`, que manda o e-mail `session_public_request` para o parceiro (best-effort: se o e-mail falhar, a mudança de status não é desfeita). Também vale quando a sessão já é criada pedindo para ser pública.
2. O parceiro vê o pedido em "pendências" (`usePendingApprovals`) e decide, chamando a RPC `approve_public_session` — não um UPDATE direto (a RLS não deixaria o parceiro atualizar a linha inteira).
3. O site chama `notify-session-public` com `event: "decision"`, que manda o e-mail `session_public_decision` para quem registrou — aprovada ou não sai do status real da sessão.
4. Se aprovada, a sessão passa a ser lida por `usePublicSessions` e aparece no feed — sujeita ao cache de 5 minutos (ver abaixo).

### Página Conexões (`/partners`)

`Parceiros.jsx` tem duas abas, e a aba fica no endereço: `?tab=connections` ("Minhas conexões") e `?tab=explore` ("Explorar a rede"). Sem `?tab`, a página espera as solicitações carregarem e grava a aba padrão com `replace` (sem criar entrada no histórico): `connections` se a pessoa tem pelo menos uma conexão aceita, senão `explore`. Trocar de aba cria entrada no histórico (o Voltar funciona) e descarta os parâmetros da outra aba.

- **Minhas conexões:** acordeon "Solicitações" com "Recebidas (N)"/"Enviadas (N)", fechado por padrão (`?requests=received` já abre "Recebidas" — usado pelo quadro do Início e pelo e-mail de pedido de conexão). N conta só as linhas `pendente`; a lista aberta continua mostrando também as recusadas. Depois, a grade de conexões com `PartnerCard compact` (versão menor do card: no máximo 2 idiomas por grupo + "+N"), o card "Quer conhecer mais gente?" e o `ReportBanner` (só nesta aba).
- **Explorar a rede:** `ExploreFilters.jsx` só desenha a barra; as opções, contagens e o filtro são calculados em `Parceiros.jsx`, **no navegador**, em cima da lista que `usePartners` já trouxe — sem consulta nova, e o cache de 5 minutos continua igual. Os filtros (`speaks` = código do idioma, `country` = código do país, `q` = texto) ficam na URL com `replace` e se somam (E). Como `profiles.speaks` guarda o **nome** do idioma em português com nível opcional (`"Francês:B1"`), o filtro converte nome → código com `getLanguageCodeByName` (nome fora da lista fica como está). Os atalhos "Fala X" vêm do `learns` de quem está logado. As contagens dos seletores são sobre a lista inteira, não mudam conforme os outros filtros.

### Quadro "O que precisa de você" (Início)

`NeedsYouCard.jsx`, no topo do Dashboard (abaixo do pop-up/banner da pesquisa). Usa `useCallInvites` para a próxima call confirmada e os convites recebidos pendentes, uma consulta de contagem (`head: true`, o banco devolve só o número) em `connection_requests` para os pedidos de conexão recebidos pendentes — leitura que a RLS já permitia — e `useChatSummary().totalUnread` para as mensagens não lidas. Não aparece até os três carregarem, pra não piscar "Tudo em dia!" (o resumo do chat conta como carregado mesmo se a busca falhar).

### Propor uma call ("Primeira call")

1. Numa conexão aceita, o `PartnerModal` mostra os botões "Mandar oi" (WhatsApp/e-mail com mensagem pronta — `FirstContactActions.jsx`; o link do WhatsApp só aparece quando `src/utils/whatsapp.js` consegue montar um número inequívoco com DDI), o roteiro "Como fazer a primeira call" (`FirstCallGuide.jsx`) e o botão "Propor uma call" (`ProposeCallForm.jsx`).
   - A mensagem pronta é a mesma nos dois canais, com uma diferença: no link do WhatsApp o emoji 🙂 é trocado por ponto final, porque o redirecionamento `wa.me` → WhatsApp Web troca alguns emojis por "�" (o texto já ia em UTF-8 correto via `encodeURIComponent`).
2. O formulário faz `INSERT` direto em `call_invites` (a RLS confere conexão, aprovação e horários no futuro) e chama a Edge Function `notify-call-invite` com `{ invite_id, event: "invite" }` — best-effort, como os outros e-mails. Antes do INSERT, o próprio formulário exige **pelo menos 1 hora de antecedência** em cada horário (regra só do front; o banco só exige "no futuro"). A mensagem de sucesso tem o botão "Ver em Sessões" — quem navega é o `PartnerModal` (prop `onViewCalls`), porque nessa hora o formulário já se fechou.
3. Quem recebe vê o convite na seção "Calls" no topo de `/sessions` (`CallsSection.jsx` + `useCallInvites.js`, **sem** o cache de 5 minutos). O contêiner `<div id="calls">` existe sempre (mesmo sem calls) e a página rola até ele quando o endereço tem `#calls`, depois que os convites carregam — o react-router não faz isso sozinho. A página Sessões tem o próprio `PartnerModal` para o "Mandar oi" que aparece depois de recusar. Quem recebe e escolhe um horário ou "Nenhum horário serve" — RPC `respond_call_invite`, seguida de `notify-call-invite` (`confirmed`/`declined`). Ao recusar, a tela sugere mandar um oi pela parte de mensagem pronta. A seção tem um relógio próprio que reavalia os horários a cada 30 segundos — sem ele, um horário que vence com a página aberta continuaria aparecendo como opção (o "agora" do hook é o momento da última busca).
   - **Convite que mudou com a página aberta:** se a ação (confirmar, recusar ou cancelar) falhar porque o convite já mudou de estado — já cancelado/confirmado/recusado, horário vencido, call já terminada — `CallInviteCard` (o cartão de cada convite, usado pela `CallsSection` e pelo chat) reconhece o texto do erro (`STALE_ERROR_PATTERNS`), mostra uma mensagem específica (`callInvites.alreadyChanged` ou `callInvites.slotPast`) e recarrega a lista na hora. Qualquer outro erro mostra a mensagem genérica.
4. Call confirmada: os dois recebem e-mail com data no idioma e no fuso de cada um (ex.: "segunda-feira, 30/11, 21h51 (horário de Brasília)"), botão "Adicionar ao Google Calendar" e "Entrar na call" (se houver link). No app, os botões de Google Calendar e "Baixar convite (.ics)" são gerados no navegador (`src/utils/calendar.js`, Blob, sem servidor).
5. Cancelamento: RPC `cancel_call_invite` + `notify-call-invite` (`cancelled`) — o e-mail vai sempre para a **outra** pessoa, dizendo quem cancelou.
6. Horários são sempre exibidos no fuso local de quem está vendo, com o nome do fuso.
7. **"Vocês praticaram?"** — uma call `confirmado` cujo fim (`chosen_time + duration_minutes`) já passou aparece em "Calls que já passaram" por até 14 dias. O botão "Registrar esta sessão" abre direto o `AddSessionModal` da própria página Sessões, com parceiro, data, duração e idiomas pré-preenchidos, e recarrega os convites depois de salvar (pro lembrete sumir). `/sessions` continua aceitando `location.state.prefill`/`preselectedPartnerId` vindos de outras páginas. O lembrete é **por pessoa**: some quando existe em `sessions` uma linha com `user_id` = quem está vendo, `partner_id` = a outra pessoa e a data local da call. É de propósito que a sessão registrada pelo parceiro não apaga o meu lembrete — o Dashboard (`useCountryProgress`) só conta sessões com `user_id` = eu.

### Notificações push

1. **Ativar** (`src/utils/push.js` → `enablePush`, chamado direto no clique, porque no iPhone o pedido de permissão só abre a partir de um toque): pede permissão ao navegador → `pushManager.subscribe` com a chave pública VAPID → apaga uma linha antiga com o mesmo `endpoint` e insere em `push_subscriptions` → grava o idioma da tela em `preferred_language`. Se o `endpoint` ainda estiver registrado para **outra** conta (`23505` — o logout dela não conseguiu apagar), troca a inscrição do navegador por uma nova.
2. **Onde o site oferece:** `PushPromptHost` (montado uma vez em `App.jsx`) escuta o evento disparado por `requestPushInvite()` depois de enviar um pedido de conexão (`PartnerModal`) ou um convite de call (`ProposeCallForm`) e mostra `PushPromptModal` se o status for `available` (ou `ios-needs-install`) e a pessoa não disse "Agora não" nos últimos 30 dias (`localStorage`, chave `pushPromptDismissedAt`, com try/catch). `PushCard` no Início (abaixo do `NeedsYouCard`) e `PushSetting` no Perfil usam o mesmo hook, `usePushNotifications`. Status possíveis (`getPushStatus`): `ios-needs-install`, `unsupported`, `denied`, `enabled`, `available`.
3. **Logout** (`DashboardLayout`): `disablePushOnThisDevice()` **antes** do `signOut` — apaga a linha deste aparelho (a RLS só permite logado) e cancela a inscrição no navegador.
4. **Envio** (`supabase/functions/_shared/push.ts`, biblioteca `@pushforge/builder`, que usa só Web Crypto): depois do e-mail, em `notify-connection-request`, `notify-connection-accepted`, `notify-call-invite` e `call-reminders`, e sozinho (sem e-mail) em `notify-chat-message`. Nunca lança erro. Respostas 404/410 do serviço de push apagam a inscrição; sucesso atualiza `last_used_at`. O conteúdo é `{ title, body, url, tag }`; o Service Worker só abre caminhos do próprio app (começando com `/`). Avisos com a mesma `tag` (uma por tipo) se substituem, sempre com `renotify` (tocam de novo, nunca em silêncio). Exceções: o lembrete de call usa a tag `call-reminder-<id do convite>`, uma por call; a mensagem do chat usa `chat-<id de quem mandou>`, uma por conversa.

### Chat (Mensagens)

1. **Ligar:** `DashboardLayout`, depois de confirmar que a pessoa está aprovada, chama `startChat(userId)` (`hooks/useChatSummary.js`). O resumo e o canal ficam **no nível do módulo** (como `useCache.js`), porque cada página monta o próprio `DashboardLayout` — num estado de componente, a bolinha recarregaria a cada clique no menu. `clearListCaches()` chama `resetChat()`, então todos os pontos de logout já desligam o chat.
2. **Realtime:** **um canal por aba**, com dois ouvintes: INSERT em `chat_messages` filtrado por `recipient_id = eu`, e UPDATE em `call_invites` (sem filtro; a RLS já limita às minhas calls). O Realtime respeita a RLS de SELECT antes de entregar cada linha. Com a aba escondida por 2 minutos, o canal fecha (libera uma das 200 conexões simultâneas do plano Free); ao voltar, reabre, rebusca o resumo e a conversa aberta busca o que chegou (`resync`). Mensagens que **eu** mandei de outro aparelho só aparecem nesse momento.
3. **Conversa aberta** (`hooks/useChatThread.js`): 50 mais recentes (`order id desc`), "carregar anteriores" com `id < o mais antigo` (botão ou rolar até o topo; o CSS desliga o `overflow-anchor` e a posição é mantida à mão). Enviar = INSERT + `.select()` e conferir que a linha voltou; `CH429` → "Calma!", `42501` (RLS) → só leitura. Depois de propor uma call pelo 📅, a conversa busca as mensagens novas (o cartão é criado pelo trigger).
4. **"Estou com a conversa aberta":** enquanto a conversa está aberta e a aba está visível (`document.visibilityState === "visible"` — **não** exige foco da janela, de propósito: com duas janelas lado a lado, a conversa continua na tela enquanto a pessoa usa a outra), `mark_chat_read(partner, true)` ao abrir/voltar e a cada mensagem que chega pelo Realtime (sem aumentar a bolinha da conversa nem a do menu), e `set_chat_viewing(partner, true)` a cada 20 s (`active_until` = agora + 45 s). Ao esconder a aba, trocar de conversa ou sair da página, `set_chat_viewing(partner, false)`. Se o navegador fechar de repente, a marca vence sozinha em até 45 s.
5. **Push:** o trigger `chat_messages_push` (só texto) chama `notify-chat-message` via pg_net **só se** quem recebe tem linha em `push_subscriptions` **e** não tem `active_until` no futuro para essa conversa. A decisão fica no servidor porque, no Chrome, todo push recebido precisa mostrar um aviso — não dá para "receber e esconder" no Service Worker. A função confere de novo e monta o aviso como no WhatsApp: título = **nome completo** de quem mandou (o mesmo do cabeçalho da conversa; "Language Exchange" se não houver) e corpo = começo da mensagem (~100 caracteres). Se a prévia vier vazia, o corpo vira "te mandou uma mensagem" / "sent you a message" / "te envió un mensaje" (tipo `chat_message_no_preview` em `_shared/pushTexts.ts`). Envia no idioma de quem recebe, com tag por conversa.
6. **Celular (conversa aberta):** `hooks/useChatViewport.js` prende a tela à área visível. No Chrome do Android e no Safari do iPhone, o teclado encolhe só a área *visível* e o navegador desliza a página para mostrar o campo — o cabeçalho saía pelo topo. Enquanto a conversa está aberta no celular, o hook acrescenta `interactive-widget=resizes-content, viewport-fit=cover` à meta viewport (e devolve a original ao sair — as outras páginas não mudam) e grava a altura/posição do `visualViewport` em `--chat-vv-height`/`--chat-vv-top`, usadas por `.dashboard-root--chat-open` (`position: fixed`). A lista tem `overscroll-behavior: contain` e um `ResizeObserver` que a mantém no fim quando o teclado abre (se a pessoa já estava no fim). O botão Enviar não rouba o foco do campo (`preventDefault` no `pointerdown`/`mousedown`) e não fica desativado durante o envio, para o teclado não fechar a cada mensagem. Uma falha no pg_net nunca impede a mensagem de ser gravada (vira `WARNING` no log).
7. **Contas:** ~250 pessoas mandando 5 a 20 mensagens/dia dão ~40 a 180 MB guardados (90 dias), até ~150 mil mensagens Realtime e no máximo ~150 mil invocações de `notify-chat-message` por mês (só quando há push e a conversa está fechada) — dentro do plano Free.

### Cache de 5 minutos (`src/hooks/useCache.js`)

**Por quê existe:** antes dessa otimização, tanto a busca de parceiros (`usePartners`) quanto o feed público (`usePublicSessions`) refaziam a consulta completa — trazendo, entre outras coisas, o `photo_url` de *todo mundo* — toda vez que a página montava, inclusive só de navegar para outra aba do app e voltar. Isso gerava consumo desnecessário de "Cached Egress" no Supabase (tráfego de saída do banco/storage, que tem custo). O cache resolve isso guardando o resultado da última busca em memória (não em `localStorage`, então some ao fechar a aba) por até 5 minutos.

**O que cobre:** a lista de parceiros com match calculado, e a lista de sessões públicas do feed.

**O que fica de fora, de propósito:** curtidas (`useSessionReactions`) não usam esse cache, porque "o que eu já curti" depende de quem está logado no momento — cachear isso arriscaria mostrar o estado de curtida errado se a conta trocasse na mesma aba.

**Cuidado ao mexer nisso:** o cache de parceiros guarda o match já calculado **contra o usuário logado no momento da busca**. Isso significa que `clearListCaches()` precisa ser chamado em **todo** ponto de logout do app (hoje: logout pela sidebar do `DashboardLayout`, logout forçado no `Login.jsx` quando a conta ainda não foi aprovada, logout forçado logo após o cadastro em `SignUp.jsx`) — senão, uma segunda conta usada na mesma aba dentro da janela de 5 minutos poderia ver, por um instante, dados de match calculados para a conta anterior. Se adicionar um novo ponto de logout no futuro, lembrar de chamar essa função ali também.

### Upload e compressão de foto de perfil

`EditProfile.jsx` deixa a pessoa recortar a foto (`react-easy-crop`), depois redimensiona/comprime no próprio navegador via `<canvas>` (limite de 500px na maior dimensão, qualidade JPEG 0.85 — constantes `AVATAR_MAX_DIMENSION`/`AVATAR_JPEG_QUALITY`, em `src/utils/imageResize.js`), confere se o resultado ficou abaixo de 400KB (`AVATAR_MAX_COMPRESSED_SIZE`) — se o blob vier vazio ou grande demais mesmo comprimido, mostra um erro amigável em vez de subir um arquivo problemático — e só então sobe para o bucket `profile-photos`.

**Por que isso existe:** antes dessa pipeline, fotos de perfil podiam chegar a 3024×3024px, vários MB cada. Como o avatar de cada pessoa é buscado em várias telas diferentes (grade de parceiros, feed da comunidade, tabela do admin etc.), isso gerou um pico de Cached Egress no Supabase em julho de 2026 — a compressão no cliente, antes do upload, resolveu na origem.

### Upload e compressão de foto de sessão, com limpeza de órfão

`useAddSession.js` comprime a foto de prova da sessão do mesmo jeito conceitual (1600px, qualidade 0.8), **exceto GIFs**, que sobem sem compressão (só respeitando um limite máximo de tamanho, `MAX_PHOTO_SIZE`) para não perder a animação — comprimir GIF de verdade exigiria uma biblioteca própria para isso, que ainda não foi implementada (gap conhecido).

A função `uploadSessionPhoto` retorna tanto a URL pública quanto o `path` do arquivo no Storage. Isso importa porque, se o `INSERT` da sessão falhar **depois** da foto já ter subido (erro explícito, ou bloqueio silencioso de RLS — checado via `data?.length`, o mesmo padrão de "sucesso com zero linhas" explicado na seção 5), o código usa esse `path` para apagar a foto recém-subida do Storage antes de propagar o erro — evitando deixar um arquivo órfão sem sessão associada. **Na prática, essa limpeza só passou a funcionar com a migration `20261206120000_security_advisor_fixes.sql`:** antes dela, o Storage não tinha regra de DELETE e o `.remove()` não apagava nada, sem dar erro. Os órfãos de antes disso não foram limpos (ver gap conhecido em PRODUTO.md). Apagar uma sessão também não apaga a foto dela.

---

## 7. Matching (`src/services/matchService.js`)

`calculateMatch(currentUser, profile)` normaliza as strings `speaks`/`learns` (separa por vírgula, tira espaços, deixa minúsculo) e soma:

- +50% se o outro perfil fala algo que o usuário logado quer aprender;
- +50% se o outro perfil quer aprender algo que o usuário logado fala;
- +5% se os dois têm o mesmo `hub`;
- limitado a 100% no total.

O resultado numérico vira uma faixa de texto: ≥95% "Match Perfeito", ≥70% "Alta", ≥40% "Média", abaixo disso "Baixa". **Nível de proficiência (iniciante/intermediário/fluente) não entra na conta** — só o nome do idioma importa para o cálculo.

**Duplicação conhecida:** essa mesma lógica está reimplementada, de forma inline, dentro de `usePartners.js` (o hook que de fato monta a grade da aba "Explorar a rede" em Conexões). A função `getMatches()`, também em `matchService.js`, parece não ter nenhum consumidor hoje — se for confirmado que não é usada em lugar nenhum, ela é candidata a remoção, ou a virar a única fonte de verdade (com `usePartners` passando a chamá-la em vez de duplicar a lógica). **Se você mudar o algoritmo de match, lembre de atualizar os dois lugares** até essa duplicação ser resolvida.

---

## 8. Edge Functions

Todas em Deno, com headers de CORS configurados manualmente (sem framework tipo Express por trás).

### `send-email`

Sender genérico de e-mail transacional via API do Resend. Suporta 10 templates: `approval`, `connection_request`, `connection_accepted`, `user_deleted`, `session_public_request`, `session_public_decision`, `call_invite`, `call_confirmed`, `call_declined`, `call_cancelled` — cada um com texto em pt/en/es (resolvido pelo `preferred_language` do destinatário, com fallback para inglês). Usa um layout de e-mail compartilhado com a paleta visual da marca.

**Só aceita chamadas internas:** quem chama precisa mandar `Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>` — ou seja, só as outras Edge Functions (`notify-*`, `admin-delete-user`); qualquer outra chamada leva 401 antes de o corpo ser lido. A comparação é em tempo constante (SHA-256 dos dois lados, todos os bytes comparados). `verify_jwt` continua `false` porque a chave de serviço no formato novo (`sb_secret_…`) não é um JWT. A função em si continua sem saber *quem* pode receber o quê — essa responsabilidade é de quem chama, que confere o JWT da pessoa, o papel dela (dona, parceira, admin…) e tira destinatário, nomes, idioma e link do banco. **O site nunca chama a `send-email` direto:** até dezembro de 2026 chamava (aprovação de conta e e-mails de sessão pública), e como ela aceitava qualquer `to` e qualquer link, qualquer pessoa conseguia mandar e-mail com o nosso domínio para qualquer endereço (achado C2 da auditoria de 2026-12-02). E-mail novo disparado pelo site = função `notify-*` nova (ou ampliar uma existente) que recebe só ids.

### `notify-session-public`

E-mails do fluxo "tornar sessão pública" (ver seção 6). Recebe `{ session_id, event }`: `"request"` (quem chama precisa ser o dono, sessão em `pendente_aprovacao`, e-mail para o parceiro) ou `"decision"` (quem chama precisa ser o parceiro, sessão `publica` ou `privada`, e-mail para o dono; aprovada/rejeitada sai do status). A sessão é lida com o JWT de quem chama, mas o papel é conferido no código, porque a RLS também deixa qualquer logado ler sessões públicas. Anti-spam em `push_dedup`: `session_public_<event>:<id>:<dia UTC>` — no máximo 1 e-mail por sessão, por tipo, por dia (não "para sempre", porque o dono pode pedir de novo depois de uma recusa). Sem push.

### `notify-user-approved`

E-mail "seu perfil foi aprovado", chamado pelo `/admin` logo depois da RPC `approve_profile`, com `{ user_id }`. Quem chama precisa ser admin (como no `admin-delete-user`) e a pessoa já precisa estar aprovada. Uma vez só por pessoa (`push_dedup` `user_approved:<id>`). O e-mail vai para `profile_contacts.email`.

### `notify-connection-request`

Existe separada da `send-email` porque precisa **ler dados sob RLS que uma função genérica não teria acesso** — ela confirma a posse do pedido de conexão usando o JWT de quem chamou (respeitando RLS normal), e só então usa a chave de serviço para ler o e-mail do destinatário em `profile_contacts` (que RLS bloquearia nesse momento, já que a conexão ainda não foi aceita). Disparada pelo front-end logo depois do `INSERT` de uma nova solicitação de conexão. O link do e-mail é sempre `APP_URL/partners?tab=connections&requests=received` — um `app_url` vindo do site é ignorado (antes era usado, e dava para apontar o botão de um e-mail legítimo nosso para qualquer site). Depois do e-mail, manda o push "Novo pedido de conexão" (se a pessoa ativou). Protegida contra repetição por `push_dedup` (`connection_request:<id>`): chamar de novo com o mesmo `request_id` não reenvia nada.

### `notify-connection-accepted`

E-mail `connection_accepted` + push "Conexão aceita!", chamada pelo `PartnerModal` depois do UPDATE para `aceito` com `{ request_id, mutual }`. Só aceita se a linha está `aceito` e quem chama é o `receiver_id` (nos dois caminhos — botão "Aceitar" e match mútuo — é essa pessoa que faz o UPDATE). `mutual: false` avisa só quem enviou o pedido; `mutual: true` avisa os dois. O cliente não consegue "provar" que foi mútuo, mas o pior caso é a própria pessoa receber um aviso a mais. Uma vez só por pedido (`push_dedup`, `connection_accepted:<id>`). Link do botão: `${APP_URL}/partners?tab=connections`.

### `call-reminders`

Lembrete push "Sua call é daqui a 1 hora" para as duas pessoas. Chamada **só pelo pg_cron** (via pg_net), nunca pelo site: confere o header `x-cron-secret` contra o secret `CRON_SECRET` (`verify_jwt = false`, já que o banco não tem JWT de usuário). Pega as calls com `claim_due_call_reminders()` — que já garante "uma vez só" — e formata o horário no idioma e fuso de cada pessoa. O aviso expira (TTL) na hora da call. Não manda e-mail. Usar um segredo próprio, e não a chave de serviço, é de propósito: enquanto o pedido está na fila do pg_net, o header fica visível em `net.http_request_queue`; esse segredo só serve para adiantar lembretes que já iam sair.

### `notify-chat-message`

Push de mensagem nova do chat (título = nome completo de quem mandou, corpo = começo da mensagem). Chamada **só pelo trigger** `chat_messages_push` (via pg_net), nunca pelo site: confere o header `x-cron-secret` contra o mesmo `CRON_SECRET` do `call-reminders` (`verify_jwt = false`). Recebe só `{ message_id }` e lê tudo do banco com a chave de serviço; ignora cartões de convite (esses avisos já saem pela `notify-call-invite`) e confere de novo se a conversa não foi aberta nesse meio tempo. Sem e-mail. Se o segredo vazar, o máximo que alguém consegue é reenviar o aviso de uma mensagem que já existe.

### `notify-call-invite`

Avisos por e-mail dos convites de call. O site manda **só** `{ invite_id, event }` (`invite`/`confirmed`/`declined`/`cancelled`); a função:
1. Identifica quem chamou pelo JWT e lê o convite **respeitando a RLS** (só funciona para quem participa da call).
2. Só aceita o evento se ele bater com o estado real do convite e com quem fez a ação (ex: `confirmed` só se está `confirmado` e quem chama é o `receiver_id`; `cancelled` só para quem está em `cancelled_by`).
3. Com a chave de serviço, "reserva" o aviso em `notified_status` (um segundo pedido igual não reenvia nada), lê os e-mails em `profile_contacts` e chama `send-email`.
4. Depois dos e-mails, manda o push para os mesmos destinatários. Cancelamento de convite ainda pendente (sem `chosen_time`) usa um texto próprio, sem data ("cancelou o convite de call").

Link da videochamada, horários e fusos vêm **do banco**, nunca de quem chama — por isso essa função existe em vez de o site chamar `send-email` direto (o que permitiria um e-mail "Entrar na call" com um link qualquer, vindo do nosso domínio). O link do botão "abrir o app" é `${APP_URL}/sessions#calls` — `APP_URL` é um secret opcional; na falta dele, vale o domínio de produção. (Já o link do e-mail de pedido de conexão vem do site, no `app_url`: `/partners?tab=connections&requests=received`.) O e-mail de convite mostra as opções no fuso de quem propôs (com o nome do fuso, sem UTC); os seguintes usam o fuso de cada destinatário. Fechar o `send-email` para aceitar só chamadas das nossas próprias funções ficou como tarefa separada.

### `admin-delete-user`

Exclusão de conta via chave de serviço, chamada pelo painel Admin (com confirmação explícita na UI). Passos, na ordem:
1. Confirma que quem chamou é admin (`profiles.is_admin = true`) e bloqueia auto-exclusão.
2. Envia o e-mail `user_deleted` **antes** de apagar qualquer coisa — porque o e-mail e o idioma preferido da pessoa deixam de existir depois do passo seguinte.
3. Apaga a linha de `profiles` primeiro (isso já apaga em cascata os `call_invites`, as mensagens do chat — as conversas inteiras, dos dois lados — e `chat_reads` da pessoa).
4. Só depois chama `auth.admin.deleteUser()` — que aí sim cascateia a remoção de `sessions`, `connection_requests` e `profile_contacts` (todas ligadas, direta ou indiretamente, a `auth.users.id`).

**Por que essa ordem:** não existe `ON DELETE CASCADE` de `auth.users` para `profiles` (porque `profiles` nunca teve uma migration formal de criação — ver seção 5), então apagar só `auth.users` deixaria uma linha de `profiles` órfã para trás. A função trata explicitamente o cenário "perfil já apagado, mas o usuário de auth não" como um estado inconsistente que exigiria intervenção manual, caso o passo 4 falhe depois do passo 3 ter dado certo.

---

## 9. Convenções de código

- **i18n obrigatório.** Textos visíveis ao usuário não devem ser hardcoded em português no JSX — vão como chave de tradução nos três idiomas (`pt`/`en`/`es`), no namespace apropriado (`common`, `landing`, `auth`, `dashboard`, `profile`, `partners`, `constants`, `messages`). Componentes usam `useTranslation("namespace")`.
- **Comentários em português, identificadores em inglês.** Nomes de variável/função seguem inglês; comentários explicativos no código são em português.
- **Padrão `try/catch/finally`** para chamadas assíncronas ao Supabase, com estado `loading`/`error` e `console.error` no catch — não há um error boundary global capturando erros não tratados.
- **Divisores de seção** (`// =========================` / `// LABEL` / `// =========================`) organizam blocos lógicos dentro de hooks/services/components maiores (busca de dados, formatação, handlers). Seguir esse padrão ao adicionar blocos grandes em arquivos parecidos.
- **`speaks`/`learns`/`interests` são strings separadas por vírgula**, não arrays nem tabelas relacionadas — parseadas onde forem usadas com `.split(",").map(s => s.trim())`.
- **Cada página/componente importa seu próprio CSS** (`import "./thing.css"`); não há CSS-in-JS nem token de design compartilhado além de `src/index.css`/`src/App.css`.
- **Padrão "confirmar depois de escrever":** em operações sensíveis de `.update()`/`.delete()`, sempre re-buscar a(s) linha(s) afetada(s) via `.select()` e checar se o array não veio vazio, em vez de confiar só na ausência de `error` — ver explicação de RLS na seção 5.

---

## 10. Dívida técnica e decisões pendentes

Lista única, consolidando tudo já sinalizado como gap/pendência (no CLAUDE.md e encontrado na leitura do código):

- **Feed da Comunidade não invalida o cache na hora** quando uma sessão pública é aprovada — só atualiza quando o cache de 5 minutos expira ou a página recarrega.
- **Sem compressão de GIF** em fotos de sessão (sobe sem compressão, só limitado por tamanho máximo).
- **Fotos órfãs antigas** em `session-proofs`: de antes de 2026-12-06 (até então o `.remove()` não apagava nada, por falta de regra de DELETE no Storage) e de qualquer sessão apagada (apagar a sessão não apaga a foto). Não foram removidas ainda.
- **SQL da régua de e-mails aplicado sem o código.** As migrations de `feature/email-scheduling-foundation` (`approved_at`, `last_seen_at`, `profile_complete`, `email_log`, `touch_last_seen`, `approve_profile` reescrita) estão em produção, mas os arquivos só existem naquela branch. Quando ela for retomada, os arquivos de migration precisam vir para a `main` como registro, sem rodar de novo.
- **`getMatches()` em `matchService.js` parece código não utilizado** — `usePartners.js` reimplementa a mesma lógica inline em vez de chamá-la. Candidato a remoção ou consolidação.
- **Checagem de admin duplicada e não centralizada.** `DashboardLayout` e `Admin.jsx` cada um reimplementa sua própria checagem de `is_admin`/`is_approved`, sem um hook/guard compartilhado (ex.: `useRequireAdmin`). Funciona hoje porque só existe uma tela protegida por admin, mas não escala bem se mais telas precisarem do mesmo gate.
- **Proteção de rota é só client-side.** Não existe guard de rota no `react-router`; cada página autenticada (via `DashboardLayout`) ou a rota `/admin` checam permissão dentro do próprio componente, depois de montado (checagem assíncrona, roda depois do primeiro render). A segurança real dos dados vem da RLS do banco, não do roteamento — mas vale ter isso em mente ao adicionar novas rotas sensíveis.
- **`src/routes/index.jsx` existe mas está vazio** e não é usado — candidato a remoção, ou a efetivamente virar a definição de rotas no futuro.
- **Migrations duplicando SQL da raiz.** As migrations tracked de 2026-07-04/07-09 (`add_profile_contacts_table`, `add_connection_requests_delete_policies`, `sessions_public_visibility`) espelham exatamente arquivos `.sql` soltos na raiz do repo, aplicados antes de existir a pasta `migrations/`. Não é duplicação acidental — é a mesma mudança documentada duas vezes por causa de quando cada convenção passou a existir. Novas mudanças de schema/RLS devem ir só em `migrations/`, sem repetir na raiz.
- **`Cache-Control` de Storage não customizado.** Nem `profile-photos` nem `session-proofs` passam uma opção `cacheControl` explícita no upload — usam o padrão do Supabase Storage (1h). Poderia valer um `max-age` mais longo, já que os paths são estáveis e trocas de foto de perfil já fazem cache-busting via `?t=` na URL — não implementado ainda.
- **`user_id` da desenvolvedora hardcoded** em `Admin.jsx` (controla a visibilidade de contas de teste `E2E-TEST` para além dos admins comuns) — até outubro de 2026 era o e-mail pessoal dela; trocado por `user_id` quando o repositório se tornou público, para não deixar um e-mail pessoal em texto puro no código-fonte (ver seção 13). Continua não sendo configurável via env/banco, é uma constante fixa no código.
- **Erros das funções de call reconhecidos pelo texto.** `respond_call_invite`/`cancel_call_invite` lançam todas as recusas com o mesmo código (`P0001`), e o front identifica os casos "convite mudou de estado" procurando trechos da mensagem (`STALE_ERROR_PATTERNS` em `CallInviteCard.jsx`). Se alguém mudar esses textos no SQL, a lista precisa mudar junto. A correção definitiva seria uma migration nova dando um `ERRCODE` próprio para cada caso.
- **`preferred_language` de contas antigas é um palpite pelo país.** A migration `20261204120000_preferred_language_set_at.sql` corrigiu uma vez as contas que nunca escolheram idioma (país de língua portuguesa → `pt`, espanhola → `es`, resto `en`). Quem escolheu `en` de propósito antes de 2026-12 não era distinguível do padrão e pode ter sido trocado — se corrige sozinho no próximo login (o site salva o idioma da tela enquanto `preferred_language_set_at` for nulo).
- **Push — limites conhecidos:** (1) tocar num aviso com o app já aberto em `/sessions` pode não rolar até a seção Calls (a navegação muda só o `#`); (2) quem não clicou em "Atualizar" depois do deploy não vê o convite para ativar até atualizar (ver PWA, seção 1); (3) logout sem internet não apaga a linha de `push_subscriptions` — o navegador também cancela a inscrição, então o próximo envio recebe 410 e a linha é apagada; (4) lembrete de 1 hora é só push (sem e-mail); (5) no plano Free, um projeto pausado por inatividade para o pg_cron.
- **Nome do fuso em inglês fora de São Paulo** nos e-mails de call: `America/Sao_Paulo` tem rótulo próprio em cada idioma ("horário de Brasília", "São Paulo time", "hora de São Paulo"); os outros fusos usam o nome da cidade tirado do identificador IANA, em inglês ("horário de Lisbon"). Ver `zoneLabel` em `supabase/functions/_shared/format.ts` (vale também para o push).
- **Chat — limites conhecidos:** (1) mensagens que eu mandei de outro aparelho só aparecem ao recarregar/voltar para a aba (o canal só escuta `recipient_id = eu`); (2) com mais de 200 abas abertas ao mesmo tempo, as excedentes ficam sem "aparecer na hora" (continuam funcionando ao recarregar); (3) convites de call criados antes da migration do chat não têm cartão na conversa; (4) o "estou com a conversa aberta" usa só a visibilidade da aba: uma janela do navegador coberta por outro programa costuma continuar "visível", então nesse caso o aviso de mensagem nova não sai (e a mensagem conta como lida).
- **Testes E2E desatualizados** — ver seção 11.
- **Schema de `profiles` sem migration de criação versionada** — documentado por inferência (ver seção 5). Se algum dia for feita uma migration de "captura do estado atual" (baseline), ela fecharia essa lacuna.

---

## 11. Testes automatizados

Os testes E2E (Playwright, `tests/e2e/`) cobrem hoje:

- **login** — credenciais válidas levam ao dashboard; inválidas mostram erro sem redirecionar.
- **signup** — cadastro válido mostra modal de sucesso; sem aceitar termos, botão fica bloqueado; senha e confirmação diferentes geram erro.
- **recovery** — pedir link de recuperação com e-mail válido confirma; sem e-mail dá erro; senha/confirmação diferentes na tela de redefinição dão erro.
- **connections** — grade de parceiros sugeridos carrega pelo menos um card; enviar solicitação muda o status para "Pendente". Abre `/partners?tab=explore` direto, porque sem `?tab` quem já tem conexão cai na aba "Minhas conexões".
- **sessions** — registrar sessão válida faz ela aparecer na lista; tentar submeter sem selecionar parceiro dá erro e não salva.

**Estado atual (novembro de 2026): a suíte está desatualizada.** Rodando do jeito que está, os 12 testes falham porque o navegador dos testes abre o app em inglês (detecção de idioma do i18next) e os testes procuram textos em português. Forçando `locale: "pt-BR"`, 9 passam; os 2 de `sessions` procuram o botão "Novo Registro", que hoje se chama "Nova Sessão", e o primeiro de `connections` às vezes estoura o tempo de espera de 5 segundos (passa quando roda sozinho). Correção pendente: fixar `locale: "pt-BR"` no `playwright.config.js` e atualizar o texto do botão nos testes.

**Não têm cobertura E2E hoje:** os convites de call ("Primeira call"), Comunidade (feed público, curtidas, badges), Admin (aprovação/exclusão de usuário), o fluxo completo de sessão pública (pedido → aprovação do parceiro), edição de perfil, upload de fotos. Ao adicionar/alterar essas áreas, vale considerar se compensa escrever um teste novo, já que não há uma rede de segurança automatizada cobrindo-as ainda.

Dados de teste seguem a convenção `hub = 'E2E-TEST'`, filtrada das consultas de produção (ver seção 2).

---

## 12. Perguntas frequentes de quem está chegando

**Por que o `user_id` da desenvolvedora está fixo no código, em vez de vir de uma configuração?**
Porque hoje só existe uma pessoa administrando o projeto, e essa regra específica (mostrar contas de teste E2E só para ela, além dos admins normais) é uma conveniência de depuração, não uma feature de produto. Até outubro de 2026 essa comparação era feita pelo e-mail dela; foi trocada por `user_id` quando o repositório passou a ser público (ver seção 13), para não expor um e-mail pessoal em texto puro no código-fonte — um `user_id` sozinho não identifica a pessoa pra quem olha o repo de fora. Se o time de admins crescer, vale revisitar tornar isso configurável — mas hoje não compensou o esforço.

**Por que não tem testes de unidade, só E2E?**
O projeto prioriza testar comportamento visível de usuário (login funciona, cadastro funciona) sobre testar funções isoladas. Combinado com o fato de que a maior parte da lógica de negócio real mora em RLS/funções do banco (não em funções JS puras fáceis de testar isoladamente), os testes E2E acabaram cobrindo mais valor por esforço do que testes unitários cobririam. Isso é uma lacuna real (ver seção 11), não uma escolha definitiva — só não foi priorizada ainda.

**Por que várias tabelas não têm migration de criação, só as mudanças recentes?**
Histórico do projeto: ele começou sem uma pasta `migrations/` versionada, com schema criado e alterado manualmente pelo SQL Editor do Supabase. A disciplina de migration tracked começou em julho de 2026. Isso é dívida técnica histórica e intencionalmente aceita, não descuido atual — ver a nota no início da seção 5.

**Por que a proteção de `/admin` e de páginas autenticadas é só no componente React, não no roteador?**
Porque a segurança de dados real já vem da RLS do banco — mesmo que alguém burlasse a checagem do React e visse a estrutura da tela de admin por um instante, as consultas ao banco continuariam bloqueadas para quem não é admin de verdade. Um guard de rota centralizado melhoraria a experiência (evitaria o "flash" de conteúdo antes do redirect), mas não é uma brecha de segurança de dados — é uma pendência de polimento, listada na seção 10.

**Por que `speaks`/`learns`/`interests` são strings com vírgula em vez de tabelas relacionadas?**
Decisão de simplicidade para o tamanho atual do projeto — evita joins e tabelas extras para um dado que, na prática, é sempre lido/escrito inteiro de uma vez (a lista completa de idiomas de uma pessoa), nunca item por item. Se no futuro for preciso, por exemplo, buscar "todos que falam francês" de forma eficiente em escala, essa modelagem passaria a doer e viraria candidata a migrar para uma tabela relacionada.

---

## 13. Contas, propriedade e acesso

Em outubro de 2026 o projeto passou por uma migração de contas: o repositório saiu da conta pessoal da desenvolvedora e foi transferido para a organização do hub no GitHub, e o repositório se tornou **público**. Antes disso, todo o histórico do Git foi auditado em busca de segredos commitados por acidente — nenhum foi encontrado (a única chave que já apareceu em texto puro em commits antigos é a `VITE_SUPABASE_ANON_KEY`, que é pública por natureza e foi desenhada pelo Supabase para poder ficar exposta no front-end).

| Serviço | Onde mora hoje | Quem é dono (Owner/Admin) | Papel da desenvolvedora | Se outra pessoa assumir no futuro |
|---|---|---|---|---|
| **GitHub** | Organização `Global-Shapers-Floripa`, repositório público `Language_exchange` | Hub e desenvolvedora são ambos Owners da organização | Owner | Pedir para ser adicionado como membro/Owner da organização pelo hub |
| **Supabase** | Organização "Global Shapers Floripa" (plano Free) | Conta do hub (`globalshapersflorianopolis@gmail.com`) é Owner | Developer — de propósito, ver abaixo | Hub adiciona a pessoa como Developer (ou outro papel) na organização Supabase |
| **Resend** | Mesmo time/conta de sempre, domínio e remetente inalterados | Conta original do time, com a conta do hub adicionada como Admin | — (acesso via o time) | Pedir para ser adicionado ao time no Resend |
| **Vercel** | Conta pessoal da desenvolvedora (plano Hobby), conectada ao repositório da organização no GitHub | Desenvolvedora | Owner da conta pessoal | Ver explicação abaixo — não é uma simples troca de permissão |
| **Domínio** `globalshapersflorianopolis.com.br` | Registro.br | Hub | — | Acesso ao painel do registro.br pertence ao hub |

### Por que o Supabase está como "Developer", não "Owner"

No plano Free do Supabase, o limite de 2 projetos gratuitos por conta é contado para quem tem papel de **Owner ou Admin** na organização — não para quem só tem papel de Developer. Se a desenvolvedora fosse Owner/Admin na organização do hub, este projeto passaria a ocupar uma das 2 vagas gratuitas da conta pessoal dela, mesmo o projeto sendo do hub. Como Developer, ela continua com acesso total ao necessário para o dia a dia (schema, SQL Editor, Edge Functions, logs), sem o projeto "contar" contra o limite da conta dela.

### Por que a Vercel continua na conta pessoal da desenvolvedora

Isso não é um detalhe esquecido — é uma limitação real do plano Hobby da Vercel: ele não publica repositórios **privados** de uma organização do GitHub, e também exige que o autor do commit que está sendo implantado seja o próprio dono da conta Vercel. Isso cria uma dependência de mão dupla: o motivo do repositório ter virado público foi justamente permitir que a Vercel (na conta pessoal) continuasse publicando a partir do repositório da organização.

Se no futuro outra pessoa assumir o deploy, as opções são:
1. Essa pessoa importa o repositório público (já é público, então isso funciona no plano Hobby dela) na própria conta Vercel e cadastra `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` lá — o projeto passa a viver na conta dela.
2. O hub assina o plano Vercel Pro, que permite deploy a partir de um repositório de organização sem a restrição de autoria de commit — nesse caso o projeto Vercel passaria a viver numa conta/time do próprio hub.

### Secrets do GitHub Actions

O workflow de keepalive (`.github/workflows/supabase-keepalive.yml`) depende de dois secrets configurados em Settings → Secrets and variables → Actions do repositório: `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`. Eles precisam existir lá independentemente de quem é Owner da organização — a transferência do repositório não os copia automaticamente caso o repositório precise ser recriado do zero (transferência normal preserva os secrets).
