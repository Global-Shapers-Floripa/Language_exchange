/// <reference no-default-lib="true"/>
/// <reference lib="deno.ns" />

import { createClient } from "@supabase/supabase-js";
import { formatCallDate, resolveLang } from "../_shared/format.ts";
import { claimNotification, sendPushToUser } from "../_shared/push.ts";
import { buildPush, type PushKind } from "../_shared/pushTexts.ts";

// Avisos push dos EVENTOS (migration 20261220120000_events.sql). Sem e-mail.
// Quem chama é o Admin (aba Eventos), logo depois de salvar, mandando só
// { event_id, event } — tudo o mais (título, data, quem recebe) vem do banco:
// - "published":   evento publicado (published_at preenchido; rascunho não
//                  avisa ninguém) → todas as pessoas aprovadas (menos quem
//                  chamou). Só enquanto o evento não foi cancelado nem terminou.
// - "cancelled":   evento cancelado → só quem tinha confirmado.
// - "rescheduled": data/hora mudou → só quem tinha confirmado (vale também
//                  para rascunho: lá só admin confirma, para testar). Os lembretes
//                  (reminded_*) já foram zerados pelo trigger
//                  events_reset_reminders no mesmo UPDATE.
//
// O sininho NÃO depende desta função: ele monta os itens direto das tabelas
// (created_at / cancelled_at / rescheduled_at). Aqui é só o push, e só chega
// a quem ativou as notificações (push_subscriptions). Não existem
// preferências de notificação no app — quem não quer, desativa o push.
//
// Quem chama precisa ter profiles.is_admin = true (conferido no servidor).
// Uma vez só por evento/tipo (push_dedup): published:<id>, cancelled:<id>,
// rescheduled:<id>:<rescheduled_at> (cada troca de horário avisa uma vez).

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

type Event = "published" | "cancelled" | "rescheduled";
const EVENTS: Event[] = ["published", "cancelled", "rescheduled"];
const PUSH_KIND: Record<Event, PushKind> = {
  published: "event_new",
  cancelled: "event_cancelled",
  rescheduled: "event_rescheduled",
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEST_HUB = "E2E-TEST";
// Quantos envios de push correm ao mesmo tempo
const BATCH_SIZE = 20;
const DAY_SECONDS = 24 * 60 * 60;

type Profile = {
  id: string;
  preferred_language: string | null;
  timezone: string | null;
  hub: string | null;
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return jsonResponse({ error: "Token de autenticação ausente." }, 401);
    }

    const { event_id: eventId, event } = await req.json();
    if (typeof eventId !== "string" || !UUID_PATTERN.test(eventId) || !EVENTS.includes(event)) {
      return jsonResponse({ error: "event_id e event válidos são obrigatórios." }, 400);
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

    // is_admin conferido no servidor — esconder a aba no site não basta
    const { data: callerProfile } = await adminClient
      .from("profiles")
      .select("is_admin")
      .eq("id", caller.id)
      .maybeSingle();

    if (!callerProfile?.is_admin) {
      return jsonResponse({ error: "Apenas admins podem avisar sobre eventos." }, 403);
    }

    const { data: row, error: eventError } = await adminClient
      .from("events")
      .select("id, title, starts_at, duration_minutes, published_at, cancelled_at, rescheduled_at")
      .eq("id", eventId)
      .maybeSingle();

    if (eventError || !row) {
      return jsonResponse({ error: "Evento não encontrado." }, 404);
    }

    // O aviso precisa bater com o estado REAL do evento
    const endsAt = new Date(row.starts_at).getTime() + row.duration_minutes * 60_000;
    const ended = endsAt <= Date.now();
    const matches =
      event === "cancelled"
        ? Boolean(row.cancelled_at)
        : !row.cancelled_at &&
          !ended &&
          (event === "published" ? Boolean(row.published_at) : Boolean(row.rescheduled_at));

    if (!matches) {
      return jsonResponse({ error: "Esse aviso não corresponde ao estado atual do evento." }, 409);
    }

    const dedupKey =
      event === "rescheduled"
        ? `event_rescheduled:${row.id}:${new Date(row.rescheduled_at).getTime()}`
        : `event_${event}:${row.id}`;

    if (!(await claimNotification(adminClient, dedupKey))) {
      return jsonResponse({ success: true, skipped: true }, 200);
    }

    // =========================
    // QUEM RECEBE
    // =========================
    // Só quem tem push ativado: as outras pessoas veem pelo sininho
    let candidateIds: string[];
    if (event === "published") {
      const { data: subs, error } = await adminClient.from("push_subscriptions").select("user_id");
      if (error) throw error;
      candidateIds = [...new Set((subs || []).map((s) => s.user_id as string))];
    } else {
      const { data: rsvps, error } = await adminClient
        .from("event_rsvps")
        .select("user_id")
        .eq("event_id", row.id);
      if (error) throw error;
      candidateIds = (rsvps || []).map((r) => r.user_id as string);
    }
    // Quem publicou não precisa do aviso de "novo evento"; já os avisos de
    // mudança/cancelamento vão para todo mundo que confirmou (inclusive o
    // admin testando um rascunho)
    if (event === "published") candidateIds = candidateIds.filter((id) => id !== caller.id);

    const recipients: Profile[] = [];
    for (let i = 0; i < candidateIds.length; i += 200) {
      const { data, error } = await adminClient
        .from("profiles")
        .select("id, preferred_language, timezone, hub")
        .in("id", candidateIds.slice(i, i + 200))
        .eq("is_approved", true);
      if (error) throw error;
      recipients.push(...((data || []) as Profile[]).filter((p) => p.hub !== TEST_HUB));
    }

    // Aviso que chega depois do evento não serve: o serviço de push descarta
    const secondsToStart = Math.floor((new Date(row.starts_at).getTime() - Date.now()) / 1000);
    const ttl = Math.max(60, Math.min(DAY_SECONDS, secondsToStart));

    for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
      await Promise.all(
        recipients.slice(i, i + BATCH_SIZE).map((person) => {
          const lang = resolveLang(person.preferred_language);
          return sendPushToUser(
            adminClient,
            person.id,
            {
              ...buildPush(PUSH_KIND[event as Event], lang, {
                title: row.title,
                date: formatCallDate(row.starts_at, lang, person.timezone),
              }),
              tag: `event-${row.id}`,
            },
            ttl,
          );
        }),
      );
    }

    return jsonResponse({ success: true, recipients: recipients.length }, 200);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro desconhecido";
    console.error("Erro no aviso de evento:", message);
    return jsonResponse({ error: message }, 500);
  }
});
