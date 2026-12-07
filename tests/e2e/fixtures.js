import { test as base, expect } from "@playwright/test";

// =========================
// BLOQUEIO DAS EDGE FUNCTIONS
// =========================
// Todo teste roda contra o Supabase de PRODUÇÃO. Para nenhum teste mandar
// e-mail (Resend, limite de 100/dia) ou push de verdade, qualquer chamada do
// navegador para /functions/v1/* (send-email, notify-connection-request,
// notify-call-invite, ...) é respondida aqui mesmo com "ok", sem chegar ao
// servidor. O site trata essas chamadas como best-effort, então o fluxo
// segue igual.
//
// Isso NÃO cobre os gatilhos do banco que chamam Edge Functions via pg_net
// (push do chat, lembrete de call) — esses dependem de as contas de teste
// não terem push_subscriptions e de nenhum convite de teste ser confirmado
// (ver README dos testes em tests/e2e/README.md).
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "POST, GET, OPTIONS",
};

// Proteções de toda página de teste. Exportada para páginas extras abertas
// num segundo contexto (ex.: a segunda conta no teste de conexão).
export const preparePage = async (page) => {
  const blockedCalls = [];

  await page.route("**/functions/v1/**", async (route) => {
    const request = route.request();
    if (request.method() !== "OPTIONS") {
      blockedCalls.push(new URL(request.url()).pathname);
    }
    await route.fulfill({
      status: 200,
      headers: CORS_HEADERS,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, e2eBlocked: true }),
    });
  });

  // Faixa "Instale o app" (InstallBanner): fica fixa no canto de baixo e
  // poderia cobrir cliques. Marca como "mostrada agora" — pela regra de 7
  // dias ela não aparece durante o teste.
  await page.addInitScript(() => {
    try {
      // roda no navegador (globalThis = window); o ESLint dos testes só conhece os globais do Node
      globalThis.localStorage.setItem(
        "installInvite",
        JSON.stringify({ lastShownAt: Date.now(), notNowCount: 0 }),
      );
    } catch {
      // sem localStorage: a faixa pode aparecer e o teste mostra o motivo
    }
  });

  page.blockedFunctionCalls = blockedCalls;
};

export const test = base.extend({
  page: async ({ page }, use) => {
    await preparePage(page);
    await use(page);
  },
});

export { expect };
