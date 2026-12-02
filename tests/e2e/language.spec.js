import { test, expect } from "./fixtures";
import { login } from "./helpers";
import { getOwnProfile, setPreferredLanguage } from "./testData";

test.describe("Idioma", () => {
  test("?lng= troca o idioma da tela de login", async ({ page }) => {
    await page.goto("/login?lng=en");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Forgot your password?" })).toBeVisible();

    await page.goto("/login?lng=es");
    await expect(page.getByRole("button", { name: "¿Olvidaste tu contraseña?" })).toBeVisible();

    await page.goto("/login?lng=pt");
    await expect(page.getByRole("button", { name: "Esqueceu sua senha?" })).toBeVisible();
  });

  test.describe("logado", () => {
    // Volta o idioma salvo da conta de teste para pt, mesmo se o teste falhar
    // no meio.
    test.afterEach(async () => {
      await setPreferredLanguage("pt");
    });

    test("seletor de idioma troca a tela e salva no perfil", async ({ page }) => {
      await login(page);

      await page.getByRole("button", { name: "English" }).first().click();
      await expect(page.getByRole("heading", { name: /Hi,/ })).toBeVisible();
      // O site salva a escolha no perfil (decide o idioma de e-mail/push)
      await expect
        .poll(async () => (await getOwnProfile()).preferred_language)
        .toBe("en");

      await page.getByRole("button", { name: "Español" }).first().click();
      await expect(page.getByRole("heading", { name: /¡Hola,/ })).toBeVisible();
      await expect
        .poll(async () => (await getOwnProfile()).preferred_language)
        .toBe("es");

      await page.getByRole("button", { name: "Português" }).first().click();
      await expect(page.getByRole("heading", { name: /Olá,/ })).toBeVisible();
    });
  });
});
