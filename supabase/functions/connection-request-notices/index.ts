/// <reference no-default-lib="true"/>
/// <reference lib="deno.ns" />

import { createClient } from "@supabase/supabase-js";
import { firstName, resolveLang } from "../_shared/format.ts";
import { claimNotification, sendPushToUser } from "../_shared/push.ts";
import { buildPush } from "../_shared/pushTexts.ts";

// Avisos por push dos pedidos de conexão (sem e-mail). Quem chama é só o
// banco, pelo pg_net (migration 20261216120100_connection_request_notices.sql):
// - "declined": o trigger da recusa ("Agora não" ou bloqueio) → avisa quem
//   pediu;
// - "expired": o agendamento horário, para os pedidos que fizeram 60 dias →
//   avisa quem pediu, com o MESMO texto da recusa;
// - "reminder": o agendamento horário, para os pedidos com 3 dias sem
//   resposta → lembra quem recebeu (uma vez por pedido).
// O aviso de recusa/expiração nunca diz se foi bloqueio: o texto é um só.
//
// Autenticação: header x-cron-secret igual ao secret CRON_SECRET (o mesmo
// valor do Vault usado pelo call-reminders e pelo push do chat).
//
// O corpo só diz QUAIS pedidos; o estado de cada um é relido aqui com a
// service role e conferido — um id fora do estado esperado é ignorado. Cada
// pedido avisa uma vez só (push_dedup). Avisos para a mesma pessoa na mesma
// chamada viram um push só.

type RequestRow = {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: string;
  closed_at: string | null;
  reminder_sent_at: string | null;
};

const EVENTS = {
  declined: { status: "rejeitado", dedup: "connection_closed", notify: "sender" },
  expired: { status: "expirado", dedup: "connection_closed", notify: "sender" },
  reminder: { status: "pendente", dedup: "connection_reminder", notify: "receiver" },
} as const;

type EventName = keyof typeof EVENTS;

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  try {
    const cronSecret = Deno.env.get("CRON_SECRET");
    if (!cronSecret || req.headers.get("x-cron-secret") !== cronSecret) {
      return json({ error: "Não autorizado." }, 401);
    }

    const { event, request_ids: requestIds } = await req.json();
    if (!(event in EVENTS) || !Array.isArray(requestIds) || requestIds.length === 0) {
      return json({ error: "event e request_ids são obrigatórios." }, 400);
    }
    const config = EVENTS[event as EventName];

    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    const { data: rows, error } = await adminClient
      .from("connection_requests")
      .select("id, sender_id, receiver_id, status, closed_at, reminder_sent_at")
      .in("id", requestIds.slice(0, 500));
    if (error) throw error;

    // Só o que está no estado certo: recusa/expiração com closed_at (as que
    // expiraram em silêncio na migration têm NULL), lembrete já marcado
    const valid = ((rows || []) as RequestRow[]).filter((r) =>
      r.status === config.status &&
      (config.notify === "sender" ? r.closed_at !== null : r.reminder_sent_at !== null)
    );

    // =========================
    // UMA VEZ POR PEDIDO
    // =========================
    const claimed: RequestRow[] = [];
    for (const row of valid) {
      if (await claimNotification(adminClient, `${config.dedup}:${row.id}`)) claimed.push(row);
    }
    if (claimed.length === 0) return json({ success: true, sent: 0 }, 200);

    // =========================
    // AGRUPAR POR QUEM RECEBE O AVISO
    // =========================
    const byRecipient = new Map<string, RequestRow[]>();
    claimed.forEach((row) => {
      const to = config.notify === "sender" ? row.sender_id : row.receiver_id;
      byRecipient.set(to, [...(byRecipient.get(to) || []), row]);
    });

    const ids = [...new Set(claimed.flatMap((r) => [r.sender_id, r.receiver_id]))];
    const { data: profiles } = await adminClient
      .from("profiles")
      .select("id, full_name, preferred_language")
      .in("id", ids);
    const profileOf = (id: string) => profiles?.find((p) => p.id === id);

    await Promise.all(
      [...byRecipient].map(([to, list]) => {
        const lang = resolveLang(profileOf(to)?.preferred_language);
        // O "outro lado" de um aviso só: quem não pôde aceitar / quem pediu
        const other = config.notify === "sender" ? list[0].receiver_id : list[0].sender_id;
        const single = list.length === 1;
        const kind = config.notify === "sender"
          ? (single ? "connection_not_available" : "connection_not_available_many")
          : (single ? "connection_request_reminder" : "connection_request_reminder_many");

        return sendPushToUser(
          adminClient,
          to,
          buildPush(kind, lang, {
            name: firstName(profileOf(other)?.full_name),
            count: String(list.length),
          }),
        );
      }),
    );

    return json({ success: true, sent: byRecipient.size }, 200);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro desconhecido";
    console.error("Erro nos avisos de pedido de conexão:", message);
    return json({ error: message }, 500);
  }
});
