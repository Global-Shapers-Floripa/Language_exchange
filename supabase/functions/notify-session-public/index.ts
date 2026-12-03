/// <reference no-default-lib="true"/>
/// <reference lib="deno.ns" />

import { createClient } from "@supabase/supabase-js";
import { resolveLang } from "../_shared/format.ts";
import { claimNotification } from "../_shared/push.ts";

// E-mails do fluxo "tornar sessão pública". Antes o navegador chamava a
// send-email direto, escolhendo destinatário, nomes e link — e isso deixava
// a send-email aberta para qualquer um. Agora o site manda só
// { session_id, event } e todo o resto vem do banco:
// - event "request": quem chama é o DONO da sessão (user_id), que acabou de
//   pedir para torná-la pública (status 'pendente_aprovacao'). O e-mail vai
//   para o parceiro (partner_id).
// - event "decision": quem chama é o PARCEIRO, que acabou de decidir pela
//   RPC approve_public_session (status 'publica' = aprovou, 'privada' =
//   manteve privada). O e-mail vai para o dono. Aprovada/rejeitada sai do
//   status real da sessão, não de quem chama.
//
// Anti-spam: no máximo 1 e-mail por sessão, por tipo, por dia (UTC), via
// push_dedup. Não é "uma vez para sempre" porque o dono pode pedir de novo
// depois de uma recusa.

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

type Event = "request" | "decision";

// Para cada evento: quem pode chamar, em quais status, e quem recebe
const EVENT_RULES: Record<
  Event,
  { actor: "user_id" | "partner_id"; statuses: string[]; recipient: "user_id" | "partner_id" }
> = {
  request: { actor: "user_id", statuses: ["pendente_aprovacao"], recipient: "partner_id" },
  decision: { actor: "partner_id", statuses: ["publica", "privada"], recipient: "user_id" },
};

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

    const { session_id: sessionId, event } = await req.json();
    if (!sessionId || !EVENT_RULES[event as Event]) {
      return jsonResponse({ error: "session_id e event válidos são obrigatórios." }, 400);
    }

    const rule = EVENT_RULES[event as Event];

    // Client "no contexto do chamador": identifica quem chama e lê a sessão
    // respeitando a RLS de 'sessions'.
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

    const { data: session, error: sessionError } = await callerClient
      .from("sessions")
      .select("id, user_id, partner_id, status")
      .eq("id", sessionId)
      .single();

    if (sessionError || !session) {
      return jsonResponse({ error: "Sessão não encontrada." }, 404);
    }

    // A RLS também deixa qualquer pessoa logada ler sessões públicas — por
    // isso o papel de quem chama é conferido aqui, não só pela leitura.
    if (session[rule.actor] !== caller.id || !rule.statuses.includes(session.status)) {
      return jsonResponse(
        { error: "Esse aviso não corresponde ao estado atual da sessão." },
        403,
      );
    }

    // Service role: proteção contra repetição (push_dedup não tem policies)
    // e leitura do e-mail de quem recebe em profile_contacts.
    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    const recipientId = session[rule.recipient];
    const otherId = session[rule.actor];

    const [{ data: profiles }, { data: recipientContact }] = await Promise.all([
      adminClient
        .from("profiles")
        .select("id, full_name, preferred_language")
        .in("id", [recipientId, otherId]),
      adminClient
        .from("profile_contacts")
        .select("email")
        .eq("user_id", recipientId)
        .maybeSingle(),
    ]);

    if (!recipientContact?.email) {
      return jsonResponse({ error: "Destinatário não tem e-mail cadastrado." }, 404);
    }

    const today = new Date().toISOString().slice(0, 10);
    const claimed = await claimNotification(
      adminClient,
      `session_public_${event}:${session.id}:${today}`,
    );
    if (!claimed) {
      return jsonResponse({ success: true, skipped: true }, 200);
    }

    const recipient =profiles?.find((p) => p.id === recipientId);
    const other = profiles?.find((p) => p.id === otherId);

    // =========================
    // E-MAIL
    // =========================
    // Mesmos dados que o site mandava antes (nomes completos, link /sessions)
    const emailBody =
      event === "request"
        ? {
            template: "session_public_request",
            data: {
              recipientName: recipient?.full_name || "",
              senderName: other?.full_name || "",
              appUrl: `${APP_URL}/sessions`,
            },
          }
        : {
            template: "session_public_decision",
            data: {
              recipientName: recipient?.full_name || "",
              partnerName: other?.full_name || "",
              decision: session.status === "publica" ? "aprovada" : "rejeitada",
              appUrl: `${APP_URL}/sessions`,
            },
          };

    const emailResponse = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
      },
      body: JSON.stringify({
        ...emailBody,
        to: recipientContact.email,
        lang: resolveLang(recipient?.preferred_language),
      }),
    });

    if (!emailResponse.ok) {
      return jsonResponse({ error: `Falha ao enviar e-mail: ${await emailResponse.text()}` }, 502);
    }

    return jsonResponse({ success: true }, 200);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro desconhecido";
    return jsonResponse({ error: message }, 500);
  }
});
