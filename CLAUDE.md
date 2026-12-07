# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Language Exchange — a web platform connecting people who want to practice languages with each other. Users sign up, get approved by an admin, build a profile (languages spoken/learned, country, hub), get matched with compatible partners, and log practice sessions. There's a public marketing landing page plus an authenticated dashboard area. UI is available in Portuguese (default), English, and Spanish via i18next — see [Internationalization](#internationalization-i18n) below.

It's a closed-community platform for Global Shapers Florianópolis members: signup requires manual admin approval (hub verification), not open registration.

## Commands

- `npm run dev` — start Vite dev server
- `npm run build` — production build
- `npm run preview` — preview the production build
- `npm run lint` — run ESLint (flat config, `eslint.config.js`)
- `npm run test:e2e` — run Playwright E2E tests (`tests/e2e/`); requires `.env.test` (copy from `.env.test.example`) with credentials for a dedicated, pre-approved Supabase test user — never a real user account. Runs against the **production** Supabase: every spec must import `test`/`expect` from `tests/e2e/fixtures.js` (blocks all browser calls to Edge Functions, so no e-mail/push), and `globalSetup.js` refuses to run unless the login account is in hub `E2E-TEST`. Test accounts must never have `push_subscriptions` (the chat push trigger fires server-side). `signup.spec.js` intercepts `/auth/v1/signup`, `/auth/v1/resend` and the password login, so it never creates an account or sends an e-mail (with "Confirm email" on, e-mails to `@e2etest.local` bounce and hurt the domain's reputation); new test accounts are created only in the Supabase dashboard (Add user + Auto Confirm). Details in `tests/e2e/README.md`

Supabase Edge Functions live under `supabase/functions/` (Deno runtime) and are deployed independently via the Supabase CLI — they are not built/bundled by Vite.

## Architecture

**Stack:** React 19 + Vite, `react-router-dom` for routing, Supabase (Postgres + Auth + Edge Functions) as the sole backend, plain CSS per component/page (no CSS framework), `lucide-react` for icons, `sweetalert2` for alert dialogs, `react-globe.gl` for the landing page globe visual.

**No global state library / no Context for auth.** Every page/component that needs the current user calls `supabase.auth.getUser()` directly and fetches its own profile row from the `profiles` table. `src/hooks/useCache.js` provides a very small in-memory (non-reactive) cache for the last fetched user/profile to avoid redundant fetches — it's a module-level variable, not a hook with state. The same file also caches the results of `usePartners`/`usePublicSessions` (partner grid, community feed) with a 5-minute TTL — added because both hooks refetched their full list (profiles or sessions, each with everyone's `photo_url`) on every page mount, including just navigating away and back, which was a major driver of Supabase Cached Egress. The cached partner list bakes in the match score calculated against the logged-in user's own `speaks`/`learns`, so `clearListCaches()` must run at every logout point (`DashboardLayout`'s sidebar logout, `Login.jsx`'s pending-approval sign-out, `SignUp.jsx`'s post-signup sign-out) — otherwise a second account used in the same tab within the TTL window could briefly see match data computed for the previous account. `clearListCaches()` also calls `resetChat()` (chat summary + Realtime channel, see "Chat" in `docs/claude/calls-chat-notifications.md`), so those same logout points cover the chat too.

**Routing** is defined directly in `src/App.jsx` (flat list of `<Route>`s), not in `src/routes/index.jsx` (that file is currently unused/empty). A catch-all `*` route (`NotFoundRedirect.jsx`) sends unknown paths to `/dashboard` (logged in) or `/` (logged out). The "Parceiros" page (`/project-partners`, `src/pages/Partners/`) is disabled (project on hold): route and menu item are commented out, files kept. There is no client-side route guard component — auth/approval checks happen ad hoc inside each page (e.g. `DashboardLayout` redirects to `/login` if `supabase.auth.getUser()` returns no user; `Login.jsx` redirects to `/pending-approval` if `profiles.is_approved` is false).

**Data access pattern:** no API/service layer abstraction beyond `src/services/supabaseClient.js` (the Supabase client singleton) and `src/services/matchService.js` (match-scoring logic). Most pages and hooks query Supabase tables directly with `supabase.from(...)`. When adding data fetching, follow the existing convention rather than introducing a new repository/service pattern.

**Matching logic** lives in `src/services/matchService.js` (`calculateMatch`; the old `getMatches` was removed with the new Início, which reuses `usePartners`) and `src/hooks/usePartners.js` calls it. Both compare comma-separated `speaks`/`learns` strings on the `profiles` table.

**Database (essentials — full history in `docs/claude/database-security.md`):** Supabase Postgres. `profiles` is the core table (joined to `auth.users`), gated by `is_approved`. Older tables (`profiles`, `sessions`, `connection_requests`, `profile_contacts`) came from ad hoc SQL files at the repo root; **new schema/RLS changes go in a tracked migration in `supabase/migrations/`**, applied **by hand** in the Supabase SQL Editor — **never run `supabase db push`** (older changes aren't in Supabase's migration history, so it would re-run everything). Undo scripts go in `supabase/rollbacks/<same timestamp>_..._desfazer.sql`; breach tests in `supabase/queries/teste_brechas_*.sql`. Some migrations must be applied only after deploying an Edge Function (noted in each file). The `approve_profile` in `main`'s `20260704120000` migration is **outdated** — don't re-run it. Language/country/interest lookup data is hardcoded in `src/constants/` (mirrored in `src/i18n/locales/*/constants.json`), not in the DB.

**Security rules for new code (details and the migrations behind them in `docs/claude/database-security.md`):**
- New RPCs: `REVOKE EXECUTE ... FROM PUBLIC, anon` + `GRANT EXECUTE ... TO authenticated` (or `service_role` only) — Supabase grants `EXECUTE` to `anon` directly.
- Every RLS policy says `TO authenticated`. RLS that shows **other people's** data also requires `(SELECT public.is_approved_user())`.
- Writes are limited by per-column GRANTs and guard triggers (`profiles`, `connection_requests`, `sessions`, `call_invites`…): if the site starts writing a new column, the GRANT must be extended; a new write to `sessions` must fit `sessions_guard_client_write`.
- RLS blocks writes **silently**: every `.update()`/`.delete()`/`.insert()` re-requests rows with `.select()` and checks the array isn't empty, not just `error`.
- Swal `title`/`html`/`footer`/button texts are rendered as HTML (and i18next has `escapeValue: false`) — user data goes only in `text`/`titleText`.
- The browser never calls `send-email`; a site-triggered e-mail/push goes through a `notify-*` Edge Function that takes only ids and reads everything else from the DB.
- Storage policies and URL CHECKs depend on the exact file paths/buckets (`profiles/<uid>.jpg`, `sessions/session_<uid>_…`) — change both together.
- A new external image/font/API host must be added to the CSP in `vercel.json`.

**Environment variables:** `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env`, read via `import.meta.env` in `supabaseClient.js`. The client throws at import time if either is missing. `VITE_VAPID_PUBLIC_KEY` (optional) enables push; without it push is treated as unsupported. Template: `.env.example`. The VAPID **private** key never goes in `.env` — only in Supabase Edge Function secrets.

**Internationalization (i18n):** `src/i18n/index.js` configures `i18next` + `react-i18next` with three languages — `pt`, `en` (the `fallbackLng`), `es` — split into namespaces (`common`, `landing`, `auth`, `dashboard`, `profile`, `partners`, `constants`, `messages`), each namespace a JSON file per language under `src/i18n/locales/<lang>/<namespace>.json`. Language detection order is querystring (`?lng=`) → `localStorage` → browser, cached to `localStorage`. Components call `useTranslation("namespace")` (default namespace is `common`, so it can be omitted for common-only strings). `src/components/common/LanguageSwitcher.jsx` lets users change language at runtime. When adding user-facing copy, add the key to the relevant namespace file in all three languages rather than hardcoding text — this is a change from the older convention of Portuguese-only UI copy in JSX. `src/legal/` holds the legal texts as separate Markdown files per language: the privacy policy (`privacy-policy.pt.md`/`.en.md`/`.es.md`, rendered by `PrivacyPolicyContent.jsx`) and the Terms of Use (`terms-of-use.pt.md`/`.en.md`/`.es.md`, rendered by `TermsOfUseContent.jsx`). Both pick the file for the current UI language with fallback to `pt`, and are shown only in the terms modal of `SignUp.jsx` (Terms first, then the policy). PT is the binding version; the en/es files start with an italic "translation — Portuguese prevails" note. Acceptance is just the signup checkbox — no terms version/acceptance date is stored in the DB.

## Detailed docs (read before working on the area)

- `docs/claude/database-security.md` — before any migration, RLS, SQL function, Storage policy, signup/e-mail confirmation or `preferred_language` change.
- `docs/claude/connections.md` — connection requests (message, decline/block, limits), `PartnerModal`, Conexões/Explorar tabs, profile "pra te conhecer" fields, requests Realtime.
- `docs/claude/calls-chat-notifications.md` — call invites/Calls section, chat, Web Push & "Instalar app", the notification bell.
- `docs/claude/home-sessions-community.md` — Início, session photos/edit, badges, Admin Funil, Eventos, plus known gaps (concurrent `getUser()`, feed cache).
- `docs/claude/edge-functions.md` — every Edge Function: who may call it, dedup, e-mail vs push.
- `docs/claude/deployment.md` — Vercel headers/CSP, Supabase Auth dashboard settings, accounts and ownership.
- `docs/ARQUITETURA.md` and `docs/PRODUTO.md` — human-facing architecture and product docs.

## Structure

- `src/pages/<Feature>/` — one folder per route/feature, each with a JSX component and a matching lowercase `.css` file (e.g. `Login/Login.jsx` + `Login/login.css`)
- `src/components/common/` — reusable widgets shared across pages (modals, selects)
- `src/components/common/PersonAvatar.jsx` — the only place a person's photo should be rendered: shows `photo_url` if set, otherwise a deterministic DiceBear "thumbs" placeholder seeded by user id. Every avatar in the app (partner cards/modal, dashboard header, admin table/modal, profile editor, connections lists) goes through this component, so a future style change touches one file instead of six.
- `src/components/layout/DashboardLayout.jsx` — sidebar + header shell wrapping all authenticated pages; pages pass their content as `children`
- `src/hooks/` — data-fetching hooks (`usePartners`, `useSessions`, `useAddSession`) that encapsulate a Supabase query + loading/error state. `useCountryProgress.js` is the single source for the `sessions` → `profiles!partner_id` query grouped by partner country, called once by `Sessoes.jsx` (with a `reloadKey` to refetch after adding/deleting a session) and passed to both the number pills (`SessionStatsPills` in `src/components/common/StatsPills.jsx`) and the flag-map preview (`FlagMapPreview.jsx`) at the end of the page — don't duplicate that query elsewhere.
- `src/constants/` — static lookup data (countries, languages, interests)
- `src/utils/securityUtils.js` — client-side password validation, input sanitization, a client-only login rate limiter (keyed in memory, not persisted server-side), and a security event logger that writes only to `console` and **only in `npm run dev`** (no-op in production builds), without the e-mail (it used to keep e-mails in `localStorage` key `securityLogs`, which is now deleted on load). `src/utils/weforumLink.js` — `normalizeWeforumLink`/`isValidWeforumLink`, same rule as the DB CHECK (https + weforum.org or globalshapers.org; blank → `null`), used by `SignUp.jsx`, `EditProfile.jsx` and `Admin.jsx` (only valid links are clickable)
- `src/utils/countryFlag.js` — `getFlagUrl(code)` builds a flagcdn.com image URL from a 2-letter country code; flags are rendered as `<img>`, not emoji, because Windows doesn't render flag emoji (shows the raw letters instead)

## Deployment & branding

- Frontend on Vercel (`vercel.json`: SPA rewrite + security headers with an enforced CSP); Edge Functions via the Supabase CLI; e-mail via Resend. Details in `docs/claude/deployment.md`.
- Product branding (distinct from general Global Shapers branding): logo at `https://ndiadfadpicgppzvlynk.supabase.co/storage/v1/object/public/email-assets/logo.png`. Palette: dark background `#0B0829`, accent orange `#FF8400`, supporting colors `#8FA0D8` and `#F9DFC6` (e-mail templates; screens use the Design system tokens below).

## Design system

Vale para qualquer tarefa de tela (exceto a landing):
- Cores, raios e tags só pelos tokens do `:root` em `src/index.css` (`--color-primary`, `--color-accent`, `--color-on-accent`, `--color-success`, `--color-text`, `--color-text-muted`, `--color-border`, `--color-bg`, `--color-surface`, `--tag-speaks-*`, `--tag-learns-*`, `--radius-*`) — nunca hex solto.
- Botões só com as classes globais: `.btn-primary`, `.btn-secondary`, `.btn-ghost`, `.btn-accent`, `.btn-connected`, `.btn-danger`, `.btn-danger--solid`, `.btn-icon`, `.btn-ghost--icon`.
- Laranja (`--color-accent`) só como destaque; texto branco, peso 600, sobre laranja (token `--color-on-accent`, ícones incluídos).
- Card de pessoa: "Praticar juntos" = `.btn-accent`; "Conversar" (já é conexão) = `.btn-connected` (verde). Selo de match em vidro fosco.
- Alertas só pelo wrapper `src/utils/alerts.js` — nunca `Swal.fire` direto.
- Modais usam a casca `.le-modal` (`.le-modal--photo` para fotos).
- Estados de carregando/vazio/erro com `.state-message`; selects com `.select-wrap`.
- A landing (`src/pages/Landing/`) usa as variáveis `--landing-*` e não deve ser alterada.

## Conventions

- Comments are in Portuguese; code identifiers (variables, functions) are in English. UI copy goes through i18next translation files (see Internationalization above) rather than being hardcoded in JSX — write new copy as a translation key in all three language files, not as inline Portuguese text.
- Async Supabase calls consistently use `try/catch/finally` with `loading`/`error` state and `console.error` on failure — no thrown errors bubble to a global error boundary.
- Section dividers like `// =========================` / `// LABEL` / `// =========================` are used throughout hooks/services/components to break up logical blocks (data fetch, formatting, handlers, etc.). Match this style when adding sizeable new blocks in similar files.
- `speaks`/`learns`/`interests` are stored as comma-separated strings on `profiles`, not arrays or join tables — parsed with `.split(",").map(s => s.trim())` wherever needed.
- Each page/component imports its own CSS file directly (`import "./thing.css"`); there's no CSS-in-JS or shared design-token file beyond `src/index.css`/`src/App.css`.
- CSS is **not** scoped per component — Vite bundles every imported `.css` into one global stylesheet, so a class name reused across files silently picks up rules from unrelated components, depending on bundle order. Learned the hard way with `.section-title`, defined three different ways in `Help/help.css`, `Landing/styles.css` and `Profile/edit-profile.css` (the profile headings and `PushSetting.jsx` still use it — a known loose end, not renamed yet). For any new heading/section class, pick a name specific enough not to collide (e.g. `badge-wall-title`, not `section-title`).

## Preferências de trabalho

- A dona do projeto não é desenvolvedora profissional — está construindo isso com apoio do Claude. Explique conceitos de infra/banco de dados de forma mais direta/didática do que faria para uma engenheira sênior, especialmente antes de mudanças arriscadas.
- Discuta decisões de design/arquitetura no chat antes de partir pra implementação. Para qualquer mudança que toque o banco (schema, RLS, functions `SECURITY DEFINER`) ou Edge Functions, proponha um plano e peça confirmação antes de executar — não há suíte de testes automatizados além dos E2E do Playwright, então mudanças de banco são as mais difíceis de reverter.
- O fluxo normal é: branch de feature → teste manual → merge pra `main`. Não commitar direto na `main`, mesmo para ajustes pequenos de UI, a menos que ela peça o contrário.
- Não usar Playwright nem tirar screenshots para conferir mudanças visuais/CSS. 
  Fazer ajustes de estilo direto no código, sem verificação visual automatizada.
- Se precisar confirmar algo visualmente, perguntar antes em vez de instalar 
  ferramentas de screenshot/automação de navegador.
- Exceção: Playwright É PERMITIDO e é a ferramenta oficial do projeto para testes
  automatizados E2E (end-to-end) de fluxos funcionais (login, cadastro, recuperação
  de senha, etc.), configurados em uma suíte de testes própria. Essa exceção não
  reabilita o uso de Playwright para tirar screenshots ou verificar CSS/visual —
  só para simular ações de usuário e validar comportamento funcional.
