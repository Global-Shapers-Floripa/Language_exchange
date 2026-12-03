import { test, expect } from "./fixtures";

// Prefixo/hub identificáveis caso alguma conta escape para o banco (não
// deveria: o cadastro válido é interceptado, ver mockAuth abaixo).
const uniqueEmail = () => `e2e.signup.${Date.now()}@e2etest.local`;
const TEST_HUB = "E2E-TEST";
const TEST_PASSWORD = "TesteE2E123";

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "POST, GET, OPTIONS",
};

// =========================
// SUPABASE AUTH INTERCEPTADO
// =========================
// Com "Confirm email" ligado, todo cadastro de verdade manda um e-mail pelo
// SMTP (Resend) — para @e2etest.local isso volta como bounce e prejudica a
// reputação do domínio. Por isso /auth/v1/signup, /auth/v1/resend e o login
// "não confirmado" são respondidos aqui mesmo: nenhuma conta é criada e
// nenhum e-mail sai. A resposta do signup imita a do Supabase com a
// confirmação ligada (usuário criado, sem sessão).
const mockAuth = async (page) => {
  const calls = { signup: [], resend: [] };

  const fulfillJson = (route, status, body) =>
    route.fulfill({
      status,
      headers: CORS_HEADERS,
      contentType: "application/json",
      body: JSON.stringify(body),
    });

  await page.route("**/auth/v1/signup**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return fulfillJson(route, 200, {});
    const body = request.postDataJSON();
    calls.signup.push(body);
    return fulfillJson(route, 200, {
      id: "00000000-0000-4000-8000-000000000e2e",
      aud: "authenticated",
      role: "authenticated",
      email: body.email,
      email_confirmed_at: null,
      confirmation_sent_at: new Date().toISOString(),
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: body.data || {},
      identities: [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  });

  await page.route("**/auth/v1/resend**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return fulfillJson(route, 200, {});
    calls.resend.push(request.postDataJSON());
    return fulfillJson(route, 200, {});
  });

  await page.route("**/auth/v1/token?grant_type=password**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return fulfillJson(route, 200, {});
    return fulfillJson(route, 400, {
      code: 400,
      error_code: "email_not_confirmed",
      msg: "Email not confirmed",
    });
  });

  return calls;
};

const fillSignupForm = async (page, { email, password, confirmPassword }) => {
  await page.locator('input[name="name"]').fill("E2E Teste");
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="hub"]').fill(TEST_HUB);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('input[name="confirmPassword"]').fill(confirmPassword);
};

test.describe("Signup", () => {
  test("cadastro válido pede para confirmar o e-mail e reenviar respeita a espera", async ({
    page,
  }) => {
    const calls = await mockAuth(page);
    await page.clock.install();
    await page.goto("/signup");

    const email = uniqueEmail();
    await fillSignupForm(page, {
      email,
      password: TEST_PASSWORD,
      confirmPassword: TEST_PASSWORD,
    });

    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Solicitar Acesso" }).click();

    await expect(page.getByText("Confira seu e-mail")).toBeVisible();
    await expect(page.getByText(email)).toBeVisible();

    // O perfil vai nos metadados (o gatilho do banco cria) e o link leva
    // para /email-confirmed
    expect(calls.signup).toHaveLength(1);
    expect(calls.signup[0].data).toMatchObject({
      // o campo de nome remove números ("E2E Teste" vira "EE Teste")
      full_name: "EE Teste",
      hub: TEST_HUB,
      preferred_language: "pt",
    });

    // Acabou de enviar: reenviar fica bloqueado por 60 s
    const resendButton = page.getByRole("button", { name: /Reenviar em \d+ s/ });
    await expect(resendButton).toBeDisabled();

    await page.clock.fastForward(61_000);

    await page.getByRole("button", { name: "Reenviar e-mail" }).click();
    await expect(page.getByText(/Enviamos um novo link/)).toBeVisible();
    expect(calls.resend).toHaveLength(1);
    expect(calls.resend[0]).toMatchObject({ type: "signup", email });
  });

  test("login com e-mail não confirmado explica e oferece reenviar", async ({
    page,
  }) => {
    const calls = await mockAuth(page);
    await page.goto("/login");

    await page.getByPlaceholder("seu@email.com").fill("e2e.naoconfirmado@e2etest.local");
    await page.getByPlaceholder("••••••••").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Entrar" }).click();

    await expect(page.getByText(/Seu e-mail ainda não foi confirmado/)).toBeVisible();
    await page.getByRole("button", { name: "Reenviar e-mail" }).click();
    await expect(page.getByText(/Enviamos um novo link/)).toBeVisible();
    expect(calls.resend).toHaveLength(1);
    await expect(page).toHaveURL(/\/login$/);
  });

  test("link de confirmação expirado mostra a tela de link inválido", async ({
    page,
  }) => {
    await page.goto(
      "/email-confirmed#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired",
    );

    await expect(page.getByRole("heading", { name: "Link inválido" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Reenviar e-mail" })).toBeDisabled();
  });

  test("submeter sem aceitar os termos mantém o botão bloqueado", async ({
    page,
  }) => {
    await page.goto("/signup");

    await fillSignupForm(page, {
      email: uniqueEmail(),
      password: TEST_PASSWORD,
      confirmPassword: TEST_PASSWORD,
    });

    // Checkbox de termos não é marcado neste cenário.
    await expect(
      page.getByText("Aceite os termos e condições para continuar."),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Solicitar Acesso" }),
    ).toBeDisabled();
    await expect(page).toHaveURL(/\/signup$/);
  });

  test("senha e confirmação diferentes mostram erro e não prosseguem", async ({
    page,
  }) => {
    await page.goto("/signup");

    await fillSignupForm(page, {
      email: uniqueEmail(),
      password: TEST_PASSWORD,
      confirmPassword: TEST_PASSWORD + "x",
    });

    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Solicitar Acesso" }).click();

    await expect(page.getByText("As senhas não coincidem!")).toBeVisible();
    await expect(page).toHaveURL(/\/signup$/);
  });
});
