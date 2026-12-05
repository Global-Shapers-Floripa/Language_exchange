import dotenv from "dotenv";
import {
  assertTestAccount,
  closePendingTestInvites,
  deleteTestSessions,
  ensureTestPairConnected,
  hasPartnerCredentials,
} from "./testData";

// Roda uma vez antes da suíte inteira:
// 1. confere que a conta de login é mesmo uma conta de teste (hub E2E-TEST)
//    — se não for, nenhum teste roda;
// 2. limpa sobras de execuções anteriores que falharam no meio (sessões com
//    a nota de teste, convite de call pendente entre as contas de teste);
// 3. garante que as duas contas de teste estão conectadas (o teste de pedido
//    de conexão desfaz e refaz — se ele parou no meio, conserta aqui).
export default async function globalSetup() {
  dotenv.config({ path: ".env.test" });
  dotenv.config({ path: ".env" });

  if (!process.env.E2E_TEST_EMAIL || !process.env.E2E_TEST_PASSWORD) {
    throw new Error(
      "E2E_TEST_EMAIL / E2E_TEST_PASSWORD não configurados. Copie .env.test.example para .env.test e preencha com um usuário de teste aprovado no Supabase.",
    );
  }

  await assertTestAccount();
  await deleteTestSessions();
  await closePendingTestInvites();

  if (hasPartnerCredentials()) {
    await ensureTestPairConnected();
  } else {
    console.warn(
      "[E2E] E2E_PARTNER_EMAIL / E2E_PARTNER_PASSWORD ausentes: o teste de pedido de conexão será pulado.",
    );
  }
}
