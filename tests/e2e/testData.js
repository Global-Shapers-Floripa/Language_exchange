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

const createTestClient = async () => {
  const url = process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY não encontrados no .env.");
  }

  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await client.auth.signInWithPassword({
    email: process.env.E2E_TEST_EMAIL,
    password: process.env.E2E_TEST_PASSWORD,
  });
  if (error) throw error;

  return { client, userId: data.user.id };
};

export const getTestClient = () => {
  if (!clientPromise) clientPromise = createTestClient();
  return clientPromise;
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
