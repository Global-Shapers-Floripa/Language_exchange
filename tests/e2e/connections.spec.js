import { test, expect } from "./fixtures";
import { login } from "./helpers";

// Alvo fixo criado em E2E_TEST_DATA_SETUP.sql — evita enviar solicitações de
// conexão (e disparar a notificação por e-mail) para usuários reais.
const TEST_PARTNER_NAME = "E2E Test Partner";

test.describe("Conexões", () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    // Aba "Explorar a rede" explícita: sem ?tab, quem já tem conexão cai em
    // "Minhas conexões" e a grade .partners-grid não aparece.
    await page.goto("/partners?tab=explore");
  });

  test("lista de parceiros sugeridos carrega com pelo menos um card", async ({
    page,
  }) => {
    await expect(page.locator(".card--partner").first()).toBeVisible();
    // Escopado à grade "Explorar Rede" (.partners-grid): o mesmo parceiro
    // também pode aparecer em "Minhas Conexões" quando já existe uma conexão
    // aceita entre as contas de teste (ver E2E_TEST_DATA_SETUP.sql) — sem o
    // escopo, o locator vira ambíguo (2 matches) e viola o strict mode.
    await expect(
      page.locator(".partners-grid .partner-name", { hasText: TEST_PARTNER_NAME }),
    ).toBeVisible();
  });

  test("enviar solicitação de conexão para o parceiro de teste muda o status para Pendente", async ({
    page,
  }) => {
    // Mesmo escopo do teste anterior — o parceiro de teste pode aparecer
    // duplicado (Explorar Rede + Minhas Conexões) quando já existe conexão
    // aceita entre as contas de teste.
    const testPartnerCard = page
      .locator(".partners-grid .card--partner")
      .filter({ hasText: TEST_PARTNER_NAME });
    await expect(testPartnerCard).toBeVisible();

    // O card sempre abre o modal ao clicar, independente do status atual —
    // o rótulo do botão do card pode não ter terminado de carregar ainda,
    // então o estado real é confirmado dentro do modal (que faz sua própria
    // busca de conexão) em vez de confiar no texto do card nesse momento.
    await testPartnerCard.locator(".connect-btn").click();

    const modal = page.locator(".partner-modal");
    await expect(modal).toBeVisible();

    const requestBtn = modal.getByRole("button", { name: "Solicitar Conexão" });
    const pendingText = modal.getByText("Solicitação Pendente");
    // Conexão aceita: o modal não mostra mais e-mail/telefone, só o título
    // "Vocês estão conectados" (a conversa é pelo chat)
    const acceptedText = modal.getByRole("heading", { name: "Vocês estão conectados" });

    // Idempotente: se uma execução anterior já deixou a solicitação pendente
    // (ou aceita), não tentamos enviar de novo — só confirmamos o estado.
    await expect(requestBtn.or(pendingText).or(acceptedText)).toBeVisible({
      timeout: 10000,
    });

    if (await requestBtn.isVisible()) {
      // O pedido agora exige uma mensagem de 20 a 300 caracteres
      await requestBtn.click();
      await modal
        .locator(".conn-request-textarea")
        .fill("Oi! Teste automatizado do Language Exchange, pode ignorar.");
      await modal.getByRole("button", { name: "Enviar pedido" }).click();
      await expect(pendingText).toBeVisible();
      await page.getByRole("button", { name: "OK" }).click().catch(() => {});
    }

    await modal.locator(".close-modal-btn").click();
    await expect(testPartnerCard.locator(".connect-btn")).toContainText(
      /Pendente|Conectado/,
    );
  });
});
