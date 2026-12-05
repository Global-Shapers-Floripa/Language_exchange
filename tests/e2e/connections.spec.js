import { test, expect, preparePage } from "./fixtures";
import { login, loginAs } from "./helpers";
import {
  TEST_PARTNER_NAME,
  ensureTestPairConnected,
  getOwnProfile,
  getTestPartnerId,
  hasPartnerCredentials,
  resetTestPairToNoConnection,
} from "./testData";

// Duas contas de teste: A = conta de login (.env.test E2E_TEST_*) e
// B = "E2E Test Partner" (E2E_PARTNER_*). Elas vivem CONECTADAS (chat, calls
// e sessões dependem disso): o teste de pedido desfaz a conexão, refaz pelo
// fluxo novo (pedido com mensagem → aceite) e termina conectado de novo.
//
// E-mail/push: os pedidos e aceites do navegador chamam notify-* por
// /functions/v1, que o fixtures.js bloqueia. A limpeza pelo Node não chama
// Edge Function nenhuma. O aceite grava a mensagem no chat — o push do chat
// só sai se B tiver push ativado (não pode ter, ver README).
//
// Recusa ("Agora não") e bloqueio NÃO estão aqui: deixam a dupla travada por
// 30 dias e não há como limpar pelo site (sem service role no E2E). Ficam
// cobertos por supabase/queries/teste_brechas_conexao_com_mensagem.sql.

test.describe("Conexões", () => {
  test("lista de parceiros sugeridos carrega com pelo menos um card", async ({
    page,
  }) => {
    await login(page);
    // Aba "Explorar a rede" explícita: sem ?tab, quem já tem conexão cai em
    // "Minhas conexões" e a grade .partners-grid não aparece.
    await page.goto("/partners?tab=explore");

    await expect(page.locator(".partners-grid .explore-card").first()).toBeVisible();
    // Escopado à grade "Explorar a rede" (.partners-grid): o mesmo parceiro
    // também aparece em "Minhas conexões".
    await expect(
      page.locator(".partners-grid .explore-card-name", { hasText: TEST_PARTNER_NAME }),
    ).toBeVisible();
  });

  test.describe("pedido de conexão com mensagem", () => {
    // Volta ao estado de sempre (conectadas) mesmo se o teste falhar no meio
    test.afterEach(async () => {
      if (hasPartnerCredentials()) await ensureTestPairConnected();
    });

    test("A pede com mensagem, B aceita e a mensagem abre o chat", async ({
      page,
      browser,
    }, testInfo) => {
      test.skip(
        !hasPartnerCredentials(),
        "E2E_PARTNER_EMAIL / E2E_PARTNER_PASSWORD não configurados no .env.test",
      );
      // Pedido + aceite + chat em duas contas: mais tempo que o padrão
      test.setTimeout(90_000);

      const me = await getOwnProfile();
      const partnerId = await getTestPartnerId();
      const message = `[E2E] Oi! Pedido de conexão automático ${Date.now()}`;

      // Ponto de partida: sem conexão nem pedido entre as duas
      await resetTestPairToNoConnection();

      // Segunda conta num contexto separado (outra sessão de login), com as
      // mesmas proteções da página principal
      const { baseURL, locale, timezoneId, viewport } = testInfo.project.use;
      const partnerContext = await browser.newContext({ baseURL, locale, timezoneId, viewport });
      const partnerPage = await partnerContext.newPage();
      await preparePage(partnerPage);

      try {
        // ===== A: abre o perfil de B e pede com mensagem =====
        await login(page);
        await page.goto("/partners?tab=explore");

        const partnerCard = page
          .locator(".partners-grid .explore-card")
          .filter({ hasText: TEST_PARTNER_NAME });
        await expect(partnerCard).toBeVisible();
        // "Praticar juntos" abre o perfil já com o formulário do pedido
        await partnerCard.getByRole("button", { name: "Praticar juntos" }).click();

        const modal = page.locator(".partner-modal");
        await expect(modal).toBeVisible();

        const textarea = modal.locator(".conn-request-textarea");
        const sendButton = modal.getByRole("button", { name: "Enviar pedido" });

        // Menos de 20 caracteres: não dá para enviar
        await textarea.fill("Oi, tudo bem?");
        await expect(sendButton).toBeDisabled();

        await textarea.fill(message);
        await expect(sendButton).toBeEnabled();
        await sendButton.click();

        await expect(page.getByRole("heading", { name: "Enviado!" })).toBeVisible();
        await page.getByRole("button", { name: "OK" }).click();
        await expect(modal.getByText("Pedido enviado · aguardando")).toBeVisible();
        await modal.locator(".close-modal-btn").click();

        // ===== A: vê "Aguardando" em Enviadas =====
        await page.goto("/partners?tab=connections&requests=sent");
        const sentItem = page
          .locator(".request-item")
          .filter({ hasText: TEST_PARTNER_NAME })
          .filter({ hasText: message });
        await expect(sentItem).toBeVisible();
        await expect(sentItem.locator(".partners-status-badge")).toHaveText("Aguardando");

        // ===== B: vê a mensagem em Recebidas e aceita =====
        await loginAs(
          partnerPage,
          process.env.E2E_PARTNER_EMAIL,
          process.env.E2E_PARTNER_PASSWORD,
        );
        await partnerPage.goto("/partners?tab=connections&requests=received");

        const receivedItem = partnerPage
          .locator(".request-item")
          .filter({ hasText: me.full_name })
          .filter({ hasText: message });
        await expect(receivedItem).toBeVisible();
        await receivedItem.getByRole("button", { name: "Ver solicitação" }).click();

        const reviewModal = partnerPage.locator(".partner-modal");
        // Mensagem do pedido no bloco de status (quadrinho com aspa)
        await expect(
          reviewModal.locator(".pm-status--received .looking-for-quote-text"),
        ).toHaveText(message);
        await reviewModal.getByRole("button", { name: "Aceitar" }).click();
        await expect(
          partnerPage.getByRole("heading", { name: "Conexão aceita!" }),
        ).toBeVisible();
        await partnerPage.getByRole("button", { name: "OK" }).click();

        // ===== O chat começa com a mensagem do pedido =====
        // A conversa é da dupla (pode ter mensagens de execuções anteriores):
        // a mensagem do pedido tem de ser a mais recente, enviada por A.
        await page.goto(`/messages/${partnerId}`);
        await expect(page.locator(".chat-header-name")).toHaveText(TEST_PARTNER_NAME);
        await expect(page.locator(".chat-bubble-text").last()).toHaveText(message);
        await expect(
          page.locator(".chat-bubble-row--mine .chat-bubble-text", { hasText: message }),
        ).toBeVisible();

        await partnerPage.goto(`/messages/${me.id}`);
        await expect(
          partnerPage.locator(".chat-bubble-row:not(.chat-bubble-row--mine) .chat-bubble-text", {
            hasText: message,
          }),
        ).toBeVisible();
      } finally {
        await partnerContext.close();
      }
    });
  });
});
