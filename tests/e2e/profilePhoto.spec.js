import path from "node:path";
import { test, expect } from "./fixtures";
import { login } from "./helpers";

// Sobe uma imagem como foto da conta de teste. Confere o caminho inteiro
// (recorte → compressão → upload no bucket profile-photos), incluindo as
// regras do Storage, que só deixam cada pessoa gravar profiles/<id dela>.jpg.
// Sobrescreve sempre o mesmo arquivo da conta de teste; o perfil em si não é
// salvo (a edição é cancelada no fim).
const IMAGE_PATH = path.resolve("public/icons/icon-512.png");

test.describe("Foto de perfil", () => {
  test("trocar a foto sobe a imagem recortada", async ({ page }) => {
    await login(page);
    await page.goto("/profile");

    await page.getByRole("button", { name: "Editar perfil" }).click();
    await page.locator(".upload-btn input[type=file]").setInputFiles(IMAGE_PATH);

    const cropModal = page.locator(".crop-modal");
    await expect(cropModal).toBeVisible();

    const uploadResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/storage/v1/object/profile-photos/profiles/") &&
        response.request().method() === "POST",
    );
    await cropModal.getByRole("button", { name: "Salvar foto" }).click();

    expect((await uploadResponse).ok()).toBe(true);
    await expect(page.getByRole("heading", { name: "Foto Adicionada!" })).toBeVisible();
    await expect(cropModal).toHaveCount(0);
  });
});
