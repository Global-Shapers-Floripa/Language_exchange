import { defineConfig, devices } from "@playwright/test";
import dotenv from "dotenv";

// Credenciais de teste (usuário dedicado no Supabase) ficam em .env.test,
// que não é commitado — ver .env.test.example para o formato esperado.
dotenv.config({ path: ".env.test" });
// URL/chave pública do Supabase — usadas pelo cliente de preparação/limpeza
// dos testes (tests/e2e/testData.js), o mesmo projeto que o site usa.
dotenv.config({ path: ".env" });

export default defineConfig({
  testDir: "./tests/e2e",
  // Trava de segurança + limpeza de sobras antes da suíte (ver o arquivo)
  globalSetup: "./tests/e2e/globalSetup.js",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: "html",

  use: {
    baseURL: "http://localhost:5173",
    trace: "on-first-retry",
    // O site detecta o idioma pelo navegador, e o Chrome do Playwright abre
    // em inglês — os testes procuram os textos em português.
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
  },

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  webServer: {
    command: "npm run dev",
    url: "http://localhost:5173",
    reuseExistingServer: !process.env.CI,
    timeout: 30 * 1000,
  },
});
