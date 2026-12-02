import { test, expect } from "./fixtures";
import { login } from "./helpers";
import { TEST_SESSION_NOTES, deleteTestSessions } from "./testData";

// Alvo fixo criado em E2E_TEST_DATA_SETUP.sql — evita depender de usuários
// reais aparecerem no dropdown de parceiros.
const TEST_PARTNER_LABEL = "E2E Test Partner (E2E-TEST)";

test.describe("Sessões", () => {
  // Apaga as sessões criadas aqui (marcadas pela nota de teste), para não
  // acumularem a cada execução.
  test.afterAll(async () => {
    await deleteTestSessions();
  });

  test.beforeEach(async ({ page }) => {
    await login(page);
    await page.goto("/sessions");
  });

  test("registrar uma nova sessão válida aparece na lista", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "Nova Sessão" }).click();

    const modal = page.locator(".session-modal-content");
    await expect(modal).toBeVisible();

    // Parceiro (SearchableSelect)
    await modal.getByText("Buscar conexão por nome ou hub...").click();
    await page.getByRole("button", { name: TEST_PARTNER_LABEL }).click();

    // Data: mantém o valor padrão (hoje) já preenchido pelo form.

    // Duração
    await modal.locator("#duration").fill("45");

    // Idiomas (SearchableSelect multi)
    await modal.getByText("Selecione os idiomas...").click();
    await modal.locator(".searchable-select-option", { hasText: /^Português$/ }).click();
    // Fecha o dropdown de idiomas clicando fora, antes de mexer nas notas.
    await modal.locator("h2", { hasText: "Registrar Nova Sessão" }).click();

    // Notas (identificável para limpeza manual futura)
    await modal.locator("#notes").fill(TEST_SESSION_NOTES);

    await page.getByRole("button", { name: "Registrar Sessão" }).click();

    await expect(modal).not.toBeVisible();
    await expect(
      page.locator(".session-card-v2", { hasText: "E2E Test Partner" }).first(),
    ).toBeVisible();
  });

  test("sessão registrada hoje aparece com a data de hoje", async ({ page }) => {
    // "Hoje" no fuso do navegador do teste (America/Sao_Paulo, ver
    // playwright.config.js). Antes da correção, o card mostrava o dia
    // anterior: a data só-dia era lida como meia-noite UTC.
    const now = new Date();
    const inSaoPaulo = (options) =>
      new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", ...options }).format(now);
    const todayInput = `${inSaoPaulo({ year: "numeric" })}-${inSaoPaulo({ month: "2-digit" })}-${inSaoPaulo({ day: "2-digit" })}`;
    const todayShown = inSaoPaulo({ day: "2-digit", month: "2-digit", year: "numeric" });
    // Duração diferente das outras sessões de teste, para achar o card certo
    const duration = "37";

    await page.getByRole("button", { name: "Nova Sessão" }).click();

    const modal = page.locator(".session-modal-content");
    await expect(modal).toBeVisible();

    // O campo de data já vem com hoje no fuso local (não o "hoje" em UTC)
    await expect(modal.locator("#date")).toHaveValue(todayInput);

    await modal.getByText("Buscar conexão por nome ou hub...").click();
    await page.getByRole("button", { name: TEST_PARTNER_LABEL }).click();
    await modal.locator("#duration").fill(duration);
    await modal.getByText("Selecione os idiomas...").click();
    await modal.locator(".searchable-select-option", { hasText: /^Português$/ }).click();
    await modal.locator("h2", { hasText: "Registrar Nova Sessão" }).click();
    await modal.locator("#notes").fill(TEST_SESSION_NOTES);

    await page.getByRole("button", { name: "Registrar Sessão" }).click();
    await expect(modal).not.toBeVisible();

    const card = page.locator(".session-card-v2", { hasText: `${duration} min` }).first();
    await expect(card).toBeVisible();
    await expect(card).toContainText(todayShown);
  });

  test("submeter sem selecionar parceiro mostra erro e não salva", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "Nova Sessão" }).click();

    const modal = page.locator(".session-modal-content");
    await expect(modal).toBeVisible();

    // Deixa o parceiro sem selecionar; preenche o resto normalmente.
    await modal.locator("#duration").fill("30");

    await modal.getByText("Selecione os idiomas...").click();
    await modal.locator(".searchable-select-option", { hasText: /^Português$/ }).click();
    await modal.locator("h2", { hasText: "Registrar Nova Sessão" }).click();

    await page.getByRole("button", { name: "Registrar Sessão" }).click();

    await expect(
      modal.getByText("Por favor, selecione uma conexão"),
    ).toBeVisible();
    await expect(modal).toBeVisible();
  });
});
