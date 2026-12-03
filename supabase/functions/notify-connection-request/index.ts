/// <reference no-default-lib="true"/>
/// <reference lib="deno.ns" />

import { createClient } from "@supabase/supabase-js";
import { firstName, resolveLang } from "../_shared/format.ts";
import { claimNotification, sendPushToUser } from "../_shared/push.ts";
import { buildPush } from "../_shared/pushTexts.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const jsonResponse = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

// O link do botão do e-mail não vem de quem chama — vem do secret APP_URL
// ou do domínio de produção (mesmo padrão do notify-call-invite).
const APP_URL =
  Deno.env.get("APP_URL") ?? "https://languageexchange.globalshapersflorianopolis.com.br";

Deno.serve(async (req: Request) => {
  // Lida com o preflight do CORS
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return jsonResponse({ error: "Token de autenticação ausente." }, 401);
    }

    // Um "app_url" vindo do site é ignorado de propósito: o link do e-mail
    // sai sempre do APP_URL (antes, quem chamava podia apontar o botão de um
    // e-mail legítimo nosso para qualquer site).
    const { request_id: requestId } = await req.json();
    if (!requestId) {
      return jsonResponse({ error: "request_id é obrigatório." }, 400);
    }

    // Client "no contexto do chamador": usa a anon key + repassa o JWT do
    // request, pra identificar quem está chamando e ler dados respeitando RLS.
    const callerClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      { global: { headers: { Authorization: authHeader } } },
    );

    const {
      data: { user: caller },
      error: callerError,
    } = await callerClient.auth.getUser();

    if (callerError || !caller) {
      return jsonResponse(
        { error: "Não foi possível identificar o usuário chamador." },
        401,
      );
    }

    // A RLS de connection_requests ("Permitir leitura para os usuários
    // envolvidos") só deixa o caller enxergar esta linha se ele for
    // sender_id ou receiver_id — isso já serve como checagem de posse.
    const { data: request, error: requestError } = await callerClient
      .from("connection_requests")
      .select("id, sender_id, receiver_id, status")
      .eq("id", requestId)
      .single();

    if (requestError || !request) {
      return jsonResponse(
        { error: "Solicitação de conexão não encontrada." },
        404,
      );
    }

    if (request.sender_id !== caller.id || request.status !== "pendente") {
      return jsonResponse(
        {
          error:
            "Você só pode notificar sobre uma solicitação pendente enviada por você mesmo.",
        },
        403,
      );
    }

    // A partir daqui usamos a service role: para a proteção contra
    // repetição (push_dedup não tem policies) e para ler o contato do
    // destinatário — 'profile_contacts' tem RLS restrita e o remetente não
    // pode lê-lo antes da conexão ser aceita.
    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    // Uma vez só por solicitação: chamar a função de novo com o mesmo
    // request_id não reenvia e-mail nem push.
    const claimed = await claimNotification(adminClient, `connection_request:${request.id}`);
    if (!claimed) {
      return jsonResponse({ success: true, skipped: true }, 200);
    }

    // Nomes vêm de 'profiles', que tem leitura pública — não precisa de
    // service role aqui. preferred_language do receiver decide o idioma do
    // e-mail e do push (send-email cai em 'en' se vier ausente/inválido).
    const [{ data: senderProfile }, { data: receiverProfile }] =
      await Promise.all([
        callerClient
          .from("profiles")
          .select("full_name")
          .eq("id", request.sender_id)
          .single(),
        callerClient
          .from("profiles")
          .select("full_name, preferred_language")
          .eq("id", request.receiver_id)
          .single(),
      ]);

    const { data: receiverContact } = await adminClient
      .from("profile_contacts")
      .select("email")
      .eq("user_id", request.receiver_id)
      .single();

    // =========================
    // E-MAIL
    // =========================
    let emailError: string | null = null;

    if (!receiverContact?.email) {
      emailError = "Destinatário não tem e-mail cadastrado.";
    } else {
      const emailResponse = await fetch(
        `${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
          },
          body: JSON.stringify({
            template: "connection_request",
            to: receiverContact.email,
            lang: receiverProfile?.preferred_language,
            data: {
              recipientName: receiverProfile?.full_name || "",
              senderName: senderProfile?.full_name || "",
              appUrl: `${APP_URL}/partners?tab=connections&requests=received`,
            },
          }),
        },
      );

      if (!emailResponse.ok) {
        emailError = `Falha ao enviar e-mail: ${await emailResponse.text()}`;
      }
    }

    // =========================
    // PUSH (best-effort, depois do e-mail)
    // =========================
    // Sai mesmo se o e-mail falhou; sendPushToUser nunca lança erro.
    await sendPushToUser(
      adminClient,
      request.receiver_id,
      buildPush("connection_request", resolveLang(receiverProfile?.preferred_language), {
        name: firstName(senderProfile?.full_name),
      }),
    );

    if (emailError) {
      return jsonResponse({ error: emailError }, receiverContact?.email ? 502 : 404);
    }

    return jsonResponse({ success: true }, 200);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro desconhecido";
    return jsonResponse({ error: message }, 500);
  }
});
