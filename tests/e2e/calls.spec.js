import { test, expect } from "./fixtures";
import { login } from "./helpers";
import { closePendingTestInvites, getTestPartnerId } from "./testData";

// Convite de call só entre as duas contas de teste. O convite é criado e
// cancelado no mesmo teste — nunca é confirmado, então o lembrete de 1 hora
// (pg_cron, só para calls 'confirmado') nunca vale para ele. Os e-mails do
// convite/cancelamento saem pela notify-call-invite, chamada pelo navegador
// e bloqueada pela fixture.

// "AAAA-MM-DDTHH:mm" (formato do <input type="datetime-local">) daqui a 3
// dias, às 15h no fuso do navegador do teste (America/Sao_Paulo).
const threeDaysFromNowAt15h = () => {
  const date = new Date();
  date.setDate(date.getDate() + 3);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T15:00`;
};

test.describe("Calls", () => {
  test.afterEach(async () => {
    // Se o teste falhar no meio, não deixa um convite pendente para trás
    await closePendingTestInvites();
  });

  test("propor call pelo chat e cancelar em Sessões", async ({ page }) => {
    const partnerId = await getTestPartnerId();

    await login(page);
    await page.goto(`/messages/${partnerId}`);
    await page.getByRole("button", { name: "Propor horário" }).click();

    // No chat o formulário abre como modal (.le-modal)
    const form = page.locator(".propose-call-form--modal");
    await expect(form).toBeVisible();

    await form.locator('input[type="datetime-local"]').first().fill(threeDaysFromNowAt15h());

    // Pelo menos um idioma marcado (o form só pré-marca quando há troca
    // direta entre o que um fala e o outro aprende)
    if ((await form.locator(".propose-call-chip.is-selected input[type=checkbox]").count()) === 0) {
      await form.locator(".propose-call-chip input[type=checkbox]").first().check();
    }

    await form.getByRole("button", { name: "Enviar convite" }).click();

    await expect(page.getByRole("heading", { name: /Convite enviado!/ })).toBeVisible();
    await page.getByRole("button", { name: "OK" }).click();
    expect(page.blockedFunctionCalls).toContain("/functions/v1/notify-call-invite");

    // O convite aparece em Sessões → Calls, aguardando o parceiro
    await page.goto("/sessions#calls");
    const waitingCard = page.locator(".call-item--waiting", { hasText: "E2E" });
    await expect(waitingCard).toBeVisible();

    await waitingCard.getByRole("button", { name: "Cancelar call" }).click();
    await page.getByRole("button", { name: "Sim, cancelar" }).click();
    await expect(page.getByRole("heading", { name: "Call cancelada." })).toBeVisible();
    await page.getByRole("button", { name: "OK" }).click();

    await expect(waitingCard).toHaveCount(0);
  });
});
