/// <reference no-default-lib="true"/>
/// <reference lib="deno.ns" />

import { createClient } from "@supabase/supabase-js";
import { DATE_LOCALE, firstName, formatCallDate, type Lang, resolveLang } from "../_shared/format.ts";
import { sendPushToUser } from "../_shared/push.ts";
import { buildPush } from "../_shared/pushTexts.ts";

// Avisos por e-mail (e push, quando a pessoa ativou) dos convites de call
// (tabela call_invites). O site manda
// só { invite_id, event } — todo o resto (destinatários, horários, link da
// videochamada, fusos) é lido do banco aqui dentro. Assim ninguém consegue
// usar esta função para mandar um e-mail "Entrar na call" com um link
// qualquer: o link vem da linha do convite, que passou pelos CHECKs da
// migration 20261015120000_add_call_invites.sql.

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

// O link do botão do e-mail não vem de quem chama (evita apontar o botão
// pra outro site) — vem do secret APP_URL ou do domínio de produção.
const APP_URL =
  Deno.env.get("APP_URL") ?? "https://languageexchange.globalshapersflorianopolis.com.br";

// =========================
// EVENTOS
// =========================
// Cada evento só é aceito se o convite estiver no status correspondente e
// quem chama for a pessoa que de fato fez aquela ação.
type Event = "invite" | "confirmed" | "declined" | "cancelled";

const EVENT_RULES: Record<Event, { status: string; actor: "sender" | "receiver" | "canceller" }> = {
  invite: { status: "pendente", actor: "sender" },
  confirmed: { status: "confirmado", actor: "receiver" },
  declined: { status: "recusado", actor: "receiver" },
  cancelled: { status: "cancelado", actor: "canceller" },
};

const EVENT_TEMPLATE: Record<Event, string> = {
  invite: "call_invite",
  confirmed: "call_confirmed",
  declined: "call_declined",
  cancelled: "call_cancelled",
};

// =========================
// IDIOMA / FORMATAÇÃO
// =========================
// Data, fuso e idioma vêm de ../_shared/format.ts (mesmo formato do push).

// Códigos de src/constants/languages.js que não são ISO 639 (ou que o
// Intl.DisplayNames não conhece) — o resto é traduzido automaticamente.
const LANGUAGE_CODE_FIXES: Record<string, string> = { dk: "da", cz: "cs", gr: "el" };
const LANGUAGE_NAME_OVERRIDES: Record<string, Record<Lang, string>> = {
  "zh-cn": { pt: "mandarim", en: "Mandarin", es: "mandarín" },
  kea: { pt: "crioulo cabo-verdiano", en: "Cape Verdean Creole", es: "criollo caboverdiano" },
};

// Os nomes entram no meio da frase ("call de prática de inglês"): em
// português e espanhol nome de idioma é minúsculo; em inglês, maiúsculo.
const languageName = (code: string, lang: Lang) => {
  let name: string | undefined = LANGUAGE_NAME_OVERRIDES[code]?.[lang];
  if (!name) {
    try {
      name = new Intl.DisplayNames([DATE_LOCALE[lang]], { type: "language" }).of(
        LANGUAGE_CODE_FIXES[code] ?? code,
      );
    } catch {
      return code;
    }
  }
  if (!name) return code;
  return lang === "en"
    ? name.charAt(0).toUpperCase() + name.slice(1)
    : name.charAt(0).toLowerCase() + name.slice(1);
};

const formatLanguages = (codes: string | null, lang: Lang) =>
  (codes || "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => languageName(c, lang))
    .join(", ");

// =========================
// HANDLER
// =========================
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

    const { invite_id: inviteId, event } = await req.json();
    if (!inviteId || !EVENT_RULES[event as Event]) {
      return jsonResponse({ error: "invite_id e event válidos são obrigatórios." }, 400);
    }
    const rule = EVENT_RULES[event as Event];

    // Client "no contexto do chamador": identifica quem chama e lê o convite
    // respeitando a RLS — só funciona se ele for sender ou receiver.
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

    const { data: invite, error: inviteError } = await callerClient
      .from("call_invites")
      .select("*")
      .eq("id", inviteId)
      .single();

    if (inviteError || !invite) {
      return jsonResponse({ error: "Convite não encontrado." }, 404);
    }

    const actorId =
      rule.actor === "sender"
        ? invite.sender_id
        : rule.actor === "receiver"
          ? invite.receiver_id
          : invite.cancelled_by;

    if (invite.status !== rule.status || actorId !== caller.id) {
      return jsonResponse(
        { error: "Esse aviso não corresponde ao estado atual do convite." },
        403,
      );
    }

    // A partir daqui usamos a service role: para marcar o aviso como
    // enviado (ninguém tem UPDATE direto na tabela) e para ler o e-mail das
    // duas pessoas em profile_contacts.
    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    // "Reserva" o aviso antes de enviar: se a mesma chamada chegar duas
    // vezes, só a primeira consegue mudar notified_status — a segunda volta
    // vazia e não envia nada (evita spam de e-mails repetidos).
    const { data: claimed, error: claimError } = await adminClient
      .from("call_invites")
      .update({ notified_status: invite.status })
      .eq("id", invite.id)
      .eq("status", invite.status)
      .or(`notified_status.is.null,notified_status.neq.${invite.status}`)
      .select("id");

    if (claimError) throw claimError;
    if (!claimed || claimed.length === 0) {
      return jsonResponse({ success: true, skipped: true }, 200);
    }

    const ids = [invite.sender_id, invite.receiver_id];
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
        timeZone: id === invite.sender_id ? invite.sender_timezone : invite.receiver_timezone,
      };
    };

    const sender = person(invite.sender_id);
    const receiver = person(invite.receiver_id);
    // Calls ficam no topo da página Sessões (id="calls" em Sessoes.jsx)
    const appUrl = `${APP_URL}/sessions#calls`;

    // =========================
    // MONTAR E-MAILS (um por destinatário)
    // =========================
    type Recipient = ReturnType<typeof person>;
    const messages: { to: Recipient; other: Recipient; data: Record<string, string> }[] = [];

    if (event === "invite") {
      // O fuso de quem recebe ainda não é conhecido — as opções saem no
      // fuso de quem propôs (com o nome do fuso escrito); o app mostra no
      // fuso local de quem abrir.
      messages.push({
        to: receiver,
        other: sender,
        data: {
          languages: formatLanguages(invite.languages, receiver.lang),
          options: (invite.proposed_times as string[])
            .map((iso) => formatCallDate(iso, receiver.lang, invite.sender_timezone))
            .join("\n"),
        },
      });
    } else if (event === "confirmed") {
      for (const [to, other] of [[sender, receiver], [receiver, sender]] as const) {
        messages.push({
          to,
          other,
          data: {
            date: formatCallDate(invite.chosen_time, to.lang, to.timeZone),
            duration: String(invite.duration_minutes),
            startIso: invite.chosen_time,
            languages: formatLanguages(invite.languages, to.lang),
            meetingLink: invite.meeting_link || "",
          },
        });
      }
    } else if (event === "declined") {
      messages.push({ to: sender, other: receiver, data: {} });
    } else {
      const canceller = invite.cancelled_by === sender.id ? sender : receiver;
      const other = canceller === sender ? receiver : sender;
      messages.push({
        to: other,
        other: canceller,
        data: invite.chosen_time
          ? { date: formatCallDate(invite.chosen_time, other.lang, other.timeZone) }
          : {},
      });
    }

    // =========================
    // ENVIAR (via send-email, com a service role)
    // =========================
    const failures: string[] = [];

    for (const { to, other, data } of messages) {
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
          template: EVENT_TEMPLATE[event as Event],
          to: to.email,
          lang: to.lang,
          data: {
            recipientName: firstName(to.fullName),
            partnerName: firstName(other.fullName),
            appUrl,
            ...data,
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
    // Mesmos destinatários do e-mail. sendPushToUser nunca lança erro, então
    // não interfere na resposta abaixo.
    const pushKind =
      event === "invite"
        ? "call_invite"
        : event === "confirmed"
          ? "call_confirmed"
          : event === "declined"
            ? "call_declined"
            : invite.chosen_time
              ? "call_cancelled"
              : "call_invite_cancelled";

    await Promise.all(
      messages.map(({ to, other, data }) =>
        sendPushToUser(
          adminClient,
          to.id,
          buildPush(pushKind, to.lang, { name: firstName(other.fullName), date: data.date || "" }),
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
