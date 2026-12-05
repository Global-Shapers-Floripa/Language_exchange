import { createClient } from "@supabase/supabase-js";

// Cliente Supabase do lado do teste (Node), logado como a conta de teste de
// LOGIN — só com a chave pública (anon), sem service role. Serve para
// preparar e limpar o que os testes criam; a RLS continua valendo, então ele
// só consegue mexer no que a própria conta de teste pode mexer.

export const TEST_HUB = "E2E-TEST";
export const TEST_PARTNER_NAME = "E2E Test Partner";
// Marca as sessões criadas pelos testes — a limpeza apaga só as que têm
// exatamente esta nota.
export const TEST_SESSION_NOTES = "[TESTE AUTOMATIZADO E2E — pode excluir]";
export const TEST_CHAT_PREFIX = "[E2E]";

let clientPromise = null;

const createClientFor = async (email, password) => {
  const url = process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY não encontrados no .env.");
  }

  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;

  return { client, userId: data.user.id };
};

const createTestClient = () =>
  createClientFor(process.env.E2E_TEST_EMAIL, process.env.E2E_TEST_PASSWORD);

export const getTestClient = () => {
  if (!clientPromise) clientPromise = createTestClient();
  return clientPromise;
};

// Segunda conta de teste ("E2E Test Partner"), usada só pelo teste de
// pedido de conexão: é ela quem aceita. Credenciais em .env.test
// (E2E_PARTNER_EMAIL / E2E_PARTNER_PASSWORD).
let partnerClientPromise = null;

export const hasPartnerCredentials = () =>
  Boolean(process.env.E2E_PARTNER_EMAIL && process.env.E2E_PARTNER_PASSWORD);

export const getPartnerClient = () => {
  if (!hasPartnerCredentials()) {
    throw new Error(
      "E2E_PARTNER_EMAIL / E2E_PARTNER_PASSWORD não configurados no .env.test (conta \"E2E Test Partner\").",
    );
  }
  if (!partnerClientPromise) {
    partnerClientPromise = (async () => {
      const partner = await createClientFor(
        process.env.E2E_PARTNER_EMAIL,
        process.env.E2E_PARTNER_PASSWORD,
      );
      // Mesma trava da conta de login: só segue se for a conta de teste
      const { data, error } = await partner.client
        .from("profiles")
        .select("full_name, hub")
        .eq("id", partner.userId)
        .single();
      if (error) throw error;
      if (data.hub !== TEST_HUB || data.full_name !== TEST_PARTNER_NAME) {
        throw new Error(
          `E2E_PARTNER_EMAIL não é a conta "${TEST_PARTNER_NAME}" do hub ${TEST_HUB}.`,
        );
      }
      return partner;
    })();
  }
  return partnerClientPromise;
};

// =========================
// LEITURAS
// =========================

export const getOwnProfile = async () => {
  const { client, userId } = await getTestClient();
  const { data, error } = await client
    .from("profiles")
    .select("id, full_name, hub, preferred_language")
    .eq("id", userId)
    .single();
  if (error) throw error;
  return data;
};

export const getTestPartnerId = async () => {
  const { client } = await getTestClient();
  const { data, error } = await client
    .from("profiles")
    .select("id")
    .eq("hub", TEST_HUB)
    .eq("full_name", TEST_PARTNER_NAME)
    .single();
  if (error) throw error;
  return data.id;
};

// Trava de segurança: os testes só seguem se a conta de login for mesmo uma
// conta de teste (hub E2E-TEST). Senão ela aparece para as pessoas reais.
export const assertTestAccount = async () => {
  const profile = await getOwnProfile();
  if (profile.hub !== TEST_HUB) {
    throw new Error(
      `A conta de login dos testes está no hub "${profile.hub}", não em "${TEST_HUB}". ` +
        "Ajuste o hub dela antes de rodar a suíte (ver E2E_TEST_DATA_SETUP.sql).",
    );
  }
  return profile;
};

// =========================
// LIMPEZA
// =========================

export const deleteTestSessions = async () => {
  const { client, userId } = await getTestClient();
  const { error } = await client
    .from("sessions")
    .delete()
    .eq("user_id", userId)
    .eq("notes", TEST_SESSION_NOTES);
  if (error) throw error;
};

// Encerra convites de call pendentes entre as duas contas de teste (sobra
// de uma execução que falhou no meio). Só existe 1 pendente por dupla, então
// sem isso o teste de calls não consegue criar outro. As linhas ficam como
// 'cancelado'/'recusado' — não há DELETE em call_invites.
export const closePendingTestInvites = async () => {
  const { client, userId } = await getTestClient();
  const partnerId = await getTestPartnerId();

  const { data, error } = await client
    .from("call_invites")
    .select("id, sender_id")
    .eq("status", "pendente")
    .or(
      `and(sender_id.eq.${userId},receiver_id.eq.${partnerId}),and(sender_id.eq.${partnerId},receiver_id.eq.${userId})`,
    );
  if (error) throw error;

  for (const invite of data || []) {
    const { error: rpcError } =
      invite.sender_id === userId
        ? await client.rpc("cancel_call_invite", { p_invite_id: invite.id })
        : await client.rpc("respond_call_invite", {
            p_invite_id: invite.id,
            p_chosen_time: null,
          });
    if (rpcError) throw rpcError;
  }
};

export const setPreferredLanguage = async (lang) => {
  const { client, userId } = await getTestClient();
  const { error } = await client
    .from("profiles")
    .update({ preferred_language: lang })
    .eq("id", userId);
  if (error) throw error;
};

// =========================
// CONEXÃO ENTRE AS DUAS CONTAS DE TESTE
// =========================
// O estado "normal" da dupla é CONECTADA (chat, calls e sessões dependem
// disso). O teste de pedido de conexão desfaz e refaz; estas funções levam a
// dupla para "sem conexão" no começo e de volta para "conectada" no fim (e no
// globalSetup, se uma execução anterior parou no meio).
const TEST_REQUEST_MESSAGE = "[E2E] Pedido automático de teste, pode ignorar.";

const getPairRows = async () => {
  const { client, userId } = await getTestClient();
  const partnerId = await getTestPartnerId();
  const { data, error } = await client
    .from("connection_requests")
    .select("id, sender_id, receiver_id, status")
    .or(
      `and(sender_id.eq.${userId},receiver_id.eq.${partnerId}),and(sender_id.eq.${partnerId},receiver_id.eq.${userId})`,
    );
  if (error) throw error;
  return { rows: data || [], userId, partnerId };
};

// Recusa/expiração deixam a dupla travada por 30 dias (não dá para apagar
// pelo site). O teste nunca recusa; se aparecer, é para arrumar à mão.
const assertNoClosedRows = (rows) => {
  const closed = rows.filter((r) => r.status === "rejeitado" || r.status === "expirado");
  if (closed.length > 0) {
    throw new Error(
      "Há pedido recusado/expirado entre as contas de teste — a dupla fica travada. " +
        "Apague à mão no SQL Editor: DELETE FROM public.connection_requests WHERE id IN (" +
        closed.map((r) => `'${r.id}'`).join(", ") +
        ");",
    );
  }
};

const deleteRow = async (client, id) => {
  const { data, error } = await client
    .from("connection_requests")
    .delete()
    .eq("id", id)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) throw new Error(`Não consegui apagar o pedido ${id}.`);
};

const acceptAsPartner = async (id) => {
  const { client } = await getPartnerClient();
  const { data, error } = await client
    .from("connection_requests")
    .update({ status: "aceito" })
    .eq("id", id)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) throw new Error(`Não consegui aceitar o pedido ${id}.`);
};

// Começo do teste: nenhuma linha entre as duas (desfaz a conexão aceita e
// cancela pedidos pendentes dos dois lados)
export const resetTestPairToNoConnection = async () => {
  const { rows, userId } = await getPairRows();
  assertNoClosedRows(rows);
  const { client } = await getTestClient();
  const { client: partnerClient } = await getPartnerClient();

  for (const row of rows) {
    // Conexão aceita: qualquer lado desfaz. Pendente: só quem enviou cancela.
    const owner = row.status === "pendente" && row.sender_id !== userId ? partnerClient : client;
    await deleteRow(owner, row.id);
  }
};

// Fim do teste (e globalSetup): garante a conexão aceita
export const ensureTestPairConnected = async () => {
  const { rows, userId } = await getPairRows();
  assertNoClosedRows(rows);
  if (rows.some((r) => r.status === "aceito")) return;

  const { client } = await getTestClient();
  // Pendente do parceiro para mim: eu aceito (sou o receiver)
  const fromPartner = rows.find((r) => r.status === "pendente" && r.sender_id !== userId);
  if (fromPartner) {
    const { data, error } = await client
      .from("connection_requests")
      .update({ status: "aceito" })
      .eq("id", fromPartner.id)
      .select("id");
    if (error) throw error;
    if (!data || data.length === 0) throw new Error("Não consegui aceitar o pedido do parceiro.");
    return;
  }

  let mine = rows.find((r) => r.status === "pendente" && r.sender_id === userId);
  if (!mine) {
    const partnerId = await getTestPartnerId();
    const { data, error } = await client.rpc("send_connection_request", {
      p_receiver: partnerId,
      p_message: TEST_REQUEST_MESSAGE,
    });
    if (error) throw error;
    mine = data?.request;
    if (data?.mutual) return;
  }
  await acceptAsPartner(mine.id);
};
