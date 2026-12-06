/// <reference no-default-lib="true"/>
/// <reference lib="deno.ns" />

import { createClient } from "@supabase/supabase-js";
import { formatCallTime, isValidTimeZone, resolveLang } from "../_shared/format.ts";
import { sendPushToUser } from "../_shared/push.ts";
import { buildPush } from "../_shared/pushTexts.ts";

// Lembretes push dos EVENTOS para quem confirmou presença: 24 h antes
// ("Amanhã: {título} às {hora}") e 1 h antes ("Começa em 1 hora: {título}").
// Quem chama é só o pg_cron, a cada 10 minutos e só quando existe alguém
// na janela (migration 20261220120100_schedule_event_reminders.sql).
//
// Autenticação: header x-cron-secret igual ao secret CRON_SECRET (o mesmo
// das outras funções chamadas pelo banco).
//
// Quem entra e a garantia de "uma vez só" ficam no banco, em
// claim_due_event_reminders() (migration 20261220120000_events.sql): ela
// marca reminded_day_at / reminded_hour_at e devolve só o que ESTA chamada
// marcou. Quem confirmou com menos de 1 h para começar recebe só o de 1 h.
// As colunas são marcadas para todo mundo (com ou sem push): o sininho usa
// as mesmas colunas para mostrar o lembrete.

type Reminder = {
  event_id: string;
  user_id: string;
  kind: "day" | "hour";
  title: string;
  starts_at: string;
  duration_minutes: number;
  timezone: string | null;
  preferred_language: string | null;
};

const BATCH_SIZE = 20;

// "YYYY-MM-DD" naquele fuso
const dayIn = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(date);

Deno.serve(async (req: Request) => {
  try {
    const cronSecret = Deno.env.get("CRON_SECRET");
    if (!cronSecret || req.headers.get("x-cron-secret") !== cronSecret) {
      return new Response(JSON.stringify({ error: "Não autorizado." }), { status: 401 });
    }

    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    const { data, error } = await adminClient.rpc("claim_due_event_reminders");
    if (error) throw error;

    const reminders = (data || []) as Reminder[];
    if (reminders.length === 0) {
      return new Response(JSON.stringify({ success: true, sent: 0 }), { status: 200 });
    }

    const buildMessage = (reminder: Reminder) => {
      const lang = resolveLang(reminder.preferred_language);
      const zone = isValidTimeZone(reminder.timezone) ? reminder.timezone : "UTC";
      const start = new Date(reminder.starts_at);
      const vars = {
        title: reminder.title,
        time: formatCallTime(reminder.starts_at, lang, zone),
      };

      if (reminder.kind === "hour") {
        const minutes = Math.max(1, Math.round((start.getTime() - Date.now()) / 60_000));
        return minutes >= 45
          ? buildPush("event_reminder_hour", lang, vars)
          : buildPush("event_reminder_soon", lang, { ...vars, minutes: String(minutes) });
      }

      // Faltam menos de 24 h: "amanhã" ou "hoje", no fuso da pessoa
      const isToday = dayIn(start, zone) === dayIn(new Date(), zone);
      return buildPush(isToday ? "event_reminder_today" : "event_reminder_tomorrow", lang, vars);
    };

    // Lembrete atrasado não serve: some da fila na hora do evento
    const ttlFor = (startsAt: string) =>
      Math.max(60, Math.floor((new Date(startsAt).getTime() - Date.now()) / 1000));

    for (let i = 0; i < reminders.length; i += BATCH_SIZE) {
      await Promise.all(
        reminders.slice(i, i + BATCH_SIZE).map((reminder) =>
          sendPushToUser(
            adminClient,
            reminder.user_id,
            // Uma tag por evento: o de 1 h substitui o de 24 h do mesmo evento
            { ...buildMessage(reminder), tag: `event-${reminder.event_id}` },
            ttlFor(reminder.starts_at),
          )
        ),
      );
    }

    return new Response(JSON.stringify({ success: true, sent: reminders.length }), { status: 200 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro desconhecido";
    console.error("Erro nos lembretes de evento:", message);
    return new Response(JSON.stringify({ error: message }), { status: 500 });
  }
});
