import { test, expect } from "./fixtures";
import { login } from "./helpers";
import { TEST_CHAT_PREFIX, getTestPartnerId } from "./testData";

// Conversa só entre as duas contas de teste (conexão aceita criada em
// E2E_TEST_DATA_SETUP.sql). As mensagens não podem ser apagadas pelo site
// (sem DELETE em chat_messages) — somem sozinhas em 90 dias. O push do chat
// (gatilho no banco) só dispara se o "E2E Test Partner" tiver push ativado,
// e a conta dele não deve ter (ver tests/e2e/README.md).
test.describe("Mensagens", () => {
  test("enviar mensagem para o parceiro de teste aparece na conversa", async ({ page }) => {
    const partnerId = await getTestPartnerId();
    const text = `${TEST_CHAT_PREFIX} mensagem automática ${Date.now()}`;

    await login(page);
    await page.goto(`/messages/${partnerId}`);

    await expect(page.locator(".chat-header-name")).toHaveText("E2E Test Partner");

    const input = page.getByPlaceholder("Escreva uma mensagem...");
    await input.fill(text);
    await page.getByRole("button", { name: "Enviar", exact: true }).click();

    await expect(
      page.locator(".chat-bubble-row--mine .chat-bubble-text", { hasText: text }),
    ).toBeVisible();
    await expect(input).toHaveValue("");

    // Recarregar a página traz a mensagem do banco (não só do estado local)
    await page.reload();
    await expect(
      page.locator(".chat-bubble-row--mine .chat-bubble-text", { hasText: text }),
    ).toBeVisible();
  });
});
