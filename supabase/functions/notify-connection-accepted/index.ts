/// <reference no-default-lib="true"/>
/// <reference lib="deno.ns" />

import { createClient } from "@supabase/supabase-js";
import { firstName, resolveLang } from "../_shared/format.ts";
import { claimNotification, sendPushToUser } from "../_shared/push.ts";
import { buildPush } from "../_shared/pushTexts.ts";

// Aviso (e-mail + push) de conexão aceita. O aceite em si continua
// acontecendo direto do navegador (PartnerModal.jsx, UPDATE em
// connection_requests); logo depois, o site chama esta função com
// { request_id, mutual }:
// - aceite pelo botão "Aceitar" (mutual = false): avisa só quem enviou o
//   pedido — quem aceitou acabou de ver a confirmação na tela.
// - match mútuo (mutual = true: as duas pessoas pediram, e o segundo pedido
//   virou aceite automático): avisa as duas.
// Quem chama precisa ser o receiver de uma solicitação já 'aceito' — nos
// dois casos é essa pessoa que faz o UPDATE.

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

    const { request_id: requestId, mutual } = await req.json();
    if (!requestId) {
      return jsonResponse({ error: "request_id é obrigatório." }, 400);
    }

    // Client "no contexto do chamador": identifica quem chama e lê a
    // solicitação respeitando a RLS (só os dois envolvidos enxergam a linha).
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
      return jsonResponse({ error: "Não foi possível identificar o usuário chamador." }, 401);
    }

    const { data: request, error: requestError } = await callerClient
      .from("connection_requests")
      .select("id, sender_id, receiver_id, status")
      .eq("id", requestId)
      .single();

    if (requestError || !request) {
      return jsonResponse({ error: "Solicitação de conexão não encontrada." }, 404);
    }

    if (request.receiver_id !== caller.id || request.status !== "aceito") {
      return jsonResponse(
        { error: "Só quem aceitou a solicitação pode notificar o aceite." },
        403,
      );
    }

    // Service role: proteção contra repetição (push_dedup não tem policies)
    // e leitura do e-mail das duas pessoas em profile_contacts.
    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    // Uma vez só por solicitação, mesmo que o site chame de novo
    const claimed = await claimNotification(adminClient, `connection_accepted:${request.id}`);
    if (!claimed) {
      return jsonResponse({ success: true, skipped: true }, 200);
    }

    const ids = [request.sender_id, request.receiver_id];
    const [{ data: profiles }, { data: contacts }] = await Promise.all([
      adminClient.from("profiles").select("id, full_name, preferred_language").in("id", ids),
      adminClient.from("profile_contacts").select("user_id, email").in("user_id", ids),
    ]);

    const person = (id: string) => {
      const profile = profiles?.find((p) => p.id === id);
      return {
        id,
        fullName: profile?.full_name || "",
        lang: resolveLang(profile?.preferred_language),
        email: contacts?.find((c) => c.user_id === id)?.email || null,
      };
    };

    const sender = person(request.sender_id);
    const receiver = person(request.receiver_id);

    const messages = [{ to: sender, other: receiver }];
    if (mutual === true) messages.push({ to: receiver, other: sender });

    // =========================
    // E-MAIL
    // =========================
    const failures: string[] = [];

    for (const { to, other } of messages) {
      if (!to.email) {
        failures.push(`destinatário ${to.id} sem e-mail cadastrado`);
        continue;
      }

      const emailResponse = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
        },
        body: JSON.stringify({
          template: "connection_accepted",
          to: to.email,
          lang: to.lang,
          data: {
            recipientName: firstName(to.fullName),
            partnerName: firstName(other.fullName),
            // A mensagem do pedido já está no chat (trigger do aceite)
            appUrl: `${APP_URL}/messages/${other.id}`,
          },
        }),
      });

      if (!emailResponse.ok) {
        failures.push(await emailResponse.text());
      }
    }

    // =========================
    // PUSH (best-effort, depois do e-mail)
    // =========================
    await Promise.all(
      messages.map(({ to, other }) =>
        sendPushToUser(
          adminClient,
          to.id,
          {
            ...buildPush("connection_accepted", to.lang, { name: firstName(other.fullName) }),
            url: `/messages/${other.id}`,
          },
        ),
      ),
    );

    if (failures.length > 0) {
      return jsonResponse({ error: `Falha ao enviar e-mail: ${failures.join(" | ")}` }, 502);
    }

    return jsonResponse({ success: true }, 200);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro desconhecido";
    return jsonResponse({ error: message }, 500);
  }
});
