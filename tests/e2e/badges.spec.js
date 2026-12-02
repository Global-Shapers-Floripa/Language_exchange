import { test, expect } from "./fixtures";
import { login } from "./helpers";
import { TEST_PARTNER_NAME } from "./testData";

test.describe("Insígnias e Comunidade", () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test("perfil mostra a grade com as 6 insígnias ativas", async ({ page }) => {
    await page.goto("/profile");

    await expect(page.getByRole("heading", { name: "Insígnias" })).toBeVisible();
    await expect(page.locator(".badge-grid .badge-card")).toHaveCount(6);
  });

  test("Comunidade carrega sem mostrar as contas de teste", async ({ page }) => {
    await page.goto("/comunidade");

    await expect(page.getByRole("heading", { name: "Mural de Conquistas" })).toBeVisible();
    // Espera o mural terminar de carregar antes de procurar
    await expect(page.locator(".badge-wall-section .loading-message")).toHaveCount(0, {
      timeout: 15000,
    });

    await expect(page.getByText(TEST_PARTNER_NAME)).toHaveCount(0);
  });
});
