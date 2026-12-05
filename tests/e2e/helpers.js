const TEST_EMAIL = process.env.E2E_TEST_EMAIL;
const TEST_PASSWORD = process.env.E2E_TEST_PASSWORD;

export const login = async (page) => {
  if (!TEST_EMAIL || !TEST_PASSWORD) {
    throw new Error(
      "E2E_TEST_EMAIL / E2E_TEST_PASSWORD não configurados. Copie .env.test.example para .env.test e preencha com um usuário de teste aprovado no Supabase.",
    );
  }
  await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
};

// Login com outra conta de teste (ex.: "E2E Test Partner" no teste de conexão)
export const loginAs = async (page, email, password) => {
  await page.goto("/login");
  await page.getByPlaceholder("seu@email.com").fill(email);
  await page.getByPlaceholder("••••••••").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/dashboard$/);
};
