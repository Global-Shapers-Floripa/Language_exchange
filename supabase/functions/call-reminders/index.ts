/// <reference no-default-lib="true"/>
/// <reference lib="deno.ns" />

import { createClient } from "@supabase/supabase-js";
import { firstName, formatCallTime, resolveLang } from "../_shared/format.ts";
import { sendPushToUser } from "../_shared/push.ts";
import { buildPush } from "../_shared/pushTexts.ts";

// Lembrete push "sua call é daqui a 1 hora", para as duas pessoas de cada
// call confirmada. Quem chama esta função é só o agendamento pg_cron
// (migration 20261201120100_schedule_call_reminders.sql), a cada 5 minutos
// e só quando existe alguma call na janela — não é chamada pelo site.
//
// Autenticação: o agendamento manda o header x-cron-secret, que precisa ser
// igual ao secret CRON_SECRET desta função (o mesmo valor fica no Vault do
// banco). É um segredo só para isso: se vazar, o máximo que alguém consegue
// é adiantar em alguns minutos lembretes que já iam sair.
//
// Quais calls entram e a garantia de "uma vez só" ficam no banco, em
// claim_due_call_reminders() (migration 20261201120000): ela marca
// reminder_sent_at e devolve só as linhas que ESTA chamada marcou.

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

    const { data: invites, error } = await adminClient.rpc("claim_due_call_reminders");
    if (error) throw error;

    if (!invites || invites.length === 0) {
      return new Response(JSON.stringify({ success: true, sent: 0 }), { status: 200 });
    }

    const ids = [...new Set(invites.flatMap((i: { sender_id: string; receiver_id: string }) => [i.sender_id, i.receiver_id]))];
    const { data: profiles } = await adminClient
      .from("profiles")
      .select("id, full_name, preferred_language")
      .in("id", ids);

    const profileOf = (id: string) => profiles?.find((p) => p.id === id);

    // O aviso some da fila do serviço de push se não for entregue até a
    // hora da call — lembrete atrasado não serve pra nada.
    const ttlFor = (chosenTime: string) =>
      Math.max(60, Math.floor((new Date(chosenTime).getTime() - Date.now()) / 1000));

    const sends = invites.flatMap((invite: Record<string, string>) =>
      [
        { to: invite.sender_id, other: invite.receiver_id, timeZone: invite.sender_timezone },
        { to: invite.receiver_id, other: invite.sender_id, timeZone: invite.receiver_timezone },
      ].map(({ to, other, timeZone }) => {
        const lang = resolveLang(profileOf(to)?.preferred_language);
        return sendPushToUser(
          adminClient,
          to,
          {
            ...buildPush("call_reminder", lang, {
              name: firstName(profileOf(other)?.full_name),
              time: formatCallTime(invite.chosen_time, lang, timeZone),
            }),
            // Tag própria de cada call: o lembrete não substitui nenhum
            // outro aviso (nem o lembrete de outra call no mesmo horário).
            tag: `call-reminder-${invite.id}`,
          },
          ttlFor(invite.chosen_time),
        );
      }),
    );

    await Promise.all(sends);

    return new Response(JSON.stringify({ success: true, sent: invites.length }), { status: 200 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro desconhecido";
    console.error("Erro nos lembretes de call:", message);
    return new Response(JSON.stringify({ error: message }), { status: 500 });
  }
});
