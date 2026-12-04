/// <reference no-default-lib="true"/>
/// <reference lib="deno.ns" />

import { createClient } from "@supabase/supabase-js";
import { resolveLang } from "../_shared/format.ts";
import { claimNotification, sendPushToUser } from "../_shared/push.ts";
import { buildPush } from "../_shared/pushTexts.ts";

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
//
// Eventos do Admin (aba Sessões), recebem { session_ids: [...] } em vez de
// session_id — quem chama precisa ter profiles.is_admin = true:
// - "approval_reminder": lembra o PARCEIRO de sessões 'pendente_aprovacao'
//   (é ele quem aprova, na página Sessões). Agrupa por pessoa: cada uma
//   recebe UM e-mail + push dizendo quantas sessões esperam por ela. No
//   máximo 1 lembrete por sessão por dia (UTC), via push_dedup
//   (session_approval_reminder:<id>:<dia>).
// - "approval_reminder_status": só diz quais dessas sessões já foram
//   lembradas hoje (o site não lê push_dedup, que não tem policies) — usado
//   pro botão "Lembrado hoje".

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
type AdminEvent = "approval_reminder" | "approval_reminder_status";

const ADMIN_EVENTS: string[] = ["approval_reminder", "approval_reminder_status"];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Teto por chamada (o "Lembrar todos" manda todas as pendentes de uma vez)
const MAX_REMINDER_SESSIONS = 200;

const reminderKey = (sessionId: string, day: string) =>
  `session_approval_reminder:${sessionId}:${day}`;

// Para cada evento: quem pode chamar, em quais status, e quem recebe
const EVENT_RULES: Record<
  Event,
  { actor: "user_id" | "partner_id"; statuses: string[]; recipient: "user_id" | "partner_id" }
> = {
  request: { actor: "user_id", statuses: ["pendente_aprovacao"], recipient: "partner_id" },
  decision: { actor: "partner_id", statuses: ["publica", "privada"], recipient: "user_id" },
};

// =========================
// LEMBRETE DE APROVAÇÃO (ADMIN)
// =========================
const handleAdminReminder = async (
  authHeader: string,
  event: AdminEvent,
  rawSessionIds: unknown,
) => {
  const sessionIds = Array.isArray(rawSessionIds)
    ? [...new Set(rawSessionIds.filter((id) => typeof id === "string" && UUID_PATTERN.test(id)))]
    : [];

  if (sessionIds.length === 0 || sessionIds.length > MAX_REMINDER_SESSIONS) {
    return jsonResponse(
      { error: `session_ids deve ter de 1 a ${MAX_REMINDER_SESSIONS} ids válidos.` },
      400,
    );
  }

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

  const adminClient = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  );

  // is_admin conferido no servidor — esconder o botão no site não basta
  const { data: callerProfile } = await adminClient
    .from("profiles")
    .select("is_admin")
    .eq("id", caller.id)
    .maybeSingle();

  if (!callerProfile?.is_admin) {
    return jsonResponse({ error: "Apenas admins podem enviar lembretes." }, 403);
  }

  const today = new Date().toISOString().slice(0, 10);

  if (event === "approval_reminder_status") {
    const { data: rows, error } = await adminClient
      .from("push_dedup")
      .select("key")
      .in("key", sessionIds.map((id) => reminderKey(id, today)));

    if (error) {
      return jsonResponse({ error: "Não foi possível ler os lembretes de hoje." }, 500);
    }

    const remindedKeys = new Set((rows || []).map((row) => row.key));
    return jsonResponse(
      { reminded_today: sessionIds.filter((id) => remindedKeys.has(reminderKey(id, today))) },
      200,
    );
  }

  // Só sessões que ainda esperam aprovação; destinatário = parceiro, sempre
  // tirado do banco (nunca de quem chama)
  const { data: sessions, error: sessionsError } = await adminClient
    .from("sessions")
    .select("id, user_id, partner_id")
    .in("id", sessionIds)
    .eq("status", "pendente_aprovacao");

  if (sessionsError) {
    return jsonResponse({ error: "Não foi possível ler as sessões." }, 500);
  }

  // Reserva o lembrete de hoje de cada sessão; as já lembradas ficam de fora
  const claimedByPartner = new Map<
    string,
    { sessionIds: string[]; keys: string[]; ownerIds: string[] }
  >();
  for (const session of sessions || []) {
    const key = reminderKey(session.id, today);
    if (!(await claimNotification(adminClient, key))) continue;
    const entry = claimedByPartner.get(session.partner_id) ||
      { sessionIds: [], keys: [], ownerIds: [] };
    entry.sessionIds.push(session.id);
    entry.keys.push(key);
    entry.ownerIds.push(session.user_id);
    claimedByPartner.set(session.partner_id, entry);
  }

  if (claimedByPartner.size === 0) {
    return jsonResponse({ success: true, reminded_people: 0, reminded_sessions: [] }, 200);
  }

  const partnerIds = [...claimedByPartner.keys()];
  const ownerIds = [...new Set([...claimedByPartner.values()].flatMap((e) => e.ownerIds))];

  const [{ data: profiles }, { data: contacts }] = await Promise.all([
    adminClient
      .from("profiles")
      .select("id, full_name, preferred_language")
      .in("id", [...new Set([...partnerIds, ...ownerIds])]),
    adminClient.from("profile_contacts").select("user_id, email").in("user_id", partnerIds),
  ]);

  const profilesById = new Map((profiles || []).map((p) => [p.id, p]));
  const emailsById = new Map((contacts || []).map((c) => [c.user_id, c.email]));

  const remindedSessionIds: string[] = [];
  let remindedPeople = 0;
  let failedPeople = 0;

  // Um e-mail + push por pessoa, com a quantidade de sessões dela
  for (const [partnerId, entry] of claimedByPartner) {
    const recipient = profilesById.get(partnerId);
    const email = emailsById.get(partnerId);
    const lang = resolveLang(recipient?.preferred_language);
    const count = entry.sessionIds.length;
    const senderName = profilesById.get(entry.ownerIds[0])?.full_name || "";

    let sent = false;
    if (email) {
      const emailResponse = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
        },
        body: JSON.stringify({
          template: "session_approval_reminder",
          to: email,
          lang,
          data: {
            recipientName: recipient?.full_name || "",
            senderName,
            count: String(count),
            appUrl: `${APP_URL}/sessions`,
          },
        }),
      });
      sent = emailResponse.ok;
      if (!sent) {
        console.error(`Falha no e-mail de lembrete para ${partnerId}:`, await emailResponse.text());
      }
    }

    if (!sent) {
      // Libera a reserva de hoje para o admin poder tentar de novo
      await adminClient.from("push_dedup").delete().in("key", entry.keys);
      failedPeople += 1;
      continue;
    }

    // Push depois do e-mail, best-effort (só chega se a pessoa ativou)
    await sendPushToUser(
      adminClient,
      partnerId,
      count > 1
        ? buildPush("session_approval_reminder_many", lang, { count: String(count) })
        : buildPush("session_approval_reminder", lang, { name: senderName }),
    );

    remindedPeople += 1;
    remindedSessionIds.push(...entry.sessionIds);
  }

  return jsonResponse(
    {
      success: failedPeople === 0,
      reminded_people: remindedPeople,
      reminded_sessions: remindedSessionIds,
      failed_people: failedPeople,
    },
    failedPeople > 0 && remindedPeople === 0 ? 502 : 200,
  );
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

    const body = await req.json();
    const { session_id: sessionId, event } = body;

    if (ADMIN_EVENTS.includes(event)) {
      return await handleAdminReminder(authHeader, event as AdminEvent, body.session_ids);
    }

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

    const recipient = profiles?.find((p) => p.id === recipientId);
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
