/// <reference no-default-lib="true"/>
/// <reference lib="deno.ns" />

import { createClient } from "@supabase/supabase-js";
import { resolveLang } from "../_shared/format.ts";
import { sendPushToUser } from "../_shared/push.ts";
import { buildPush } from "../_shared/pushTexts.ts";

// Push de mensagem nova do chat (título = nome de quem mandou, corpo =
// começo da mensagem). Quem chama esta função é só o
// trigger chat_messages_push (migration 20261203120100_chat_push_trigger.sql),
// via pg_net, depois de cada mensagem de texto — e só quando quem recebe tem
// push ativado e não está com a conversa aberta. Não é chamada pelo site.
// Sem e-mail: mensagem nova só avisa por push.
//
// Autenticação: o trigger manda o header x-cron-secret, que precisa ser
// igual ao secret CRON_SECRET (o mesmo do call-reminders; o valor fica
// também no Vault do banco). Se vazar, o máximo que alguém consegue é
// reenviar o aviso de uma mensagem que já existe.
//
// Tudo (texto, quem mandou, para quem) vem do banco pelo message_id —
// nunca de quem chamou.

// Tamanho máximo do trecho da mensagem mostrado no aviso
const PREVIEW_MAX_CHARS = 100;
// Título quando a pessoa não tem nome no perfil
const FALLBACK_NAME = "Language Exchange";

// Corta em caracteres "de verdade" ([...texto] não parte um emoji ao meio)
// e junta as quebras de linha num espaço só.
const buildPreview = (text: string) => {
  const chars = [...text.replace(/\s+/g, " ").trim()];
  if (chars.length <= PREVIEW_MAX_CHARS) return chars.join("");
  return `${chars.slice(0, PREVIEW_MAX_CHARS).join("").trimEnd()}…`;
};

Deno.serve(async (req: Request) => {
  try {
    const cronSecret = Deno.env.get("CRON_SECRET");
    if (!cronSecret || req.headers.get("x-cron-secret") !== cronSecret) {
      return new Response(JSON.stringify({ error: "Não autorizado." }), { status: 401 });
    }

    const { message_id: messageId } = await req.json().catch(() => ({}));
    if (!messageId) {
      return new Response(JSON.stringify({ error: "message_id é obrigatório." }), { status: 400 });
    }

    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    const { data: message, error: messageError } = await adminClient
      .from("chat_messages")
      .select("id, sender_id, recipient_id, kind, body")
      .eq("id", messageId)
      .maybeSingle();

    if (messageError) throw messageError;
    if (!message || message.kind !== "text" || !message.body) {
      return new Response(JSON.stringify({ success: true, sent: false }), { status: 200 });
    }

    // Confere de novo: a pessoa pode ter aberto a conversa entre o trigger
    // e agora (o pg_net leva alguns segundos para chamar).
    const { data: viewing } = await adminClient
      .from("chat_reads")
      .select("active_until")
      .eq("user_id", message.recipient_id)
      .eq("partner_id", message.sender_id)
      .gt("active_until", new Date().toISOString())
      .maybeSingle();

    if (viewing) {
      return new Response(JSON.stringify({ success: true, sent: false }), { status: 200 });
    }

    const { data: profiles } = await adminClient
      .from("profiles")
      .select("id, full_name, preferred_language")
      .in("id", [message.sender_id, message.recipient_id]);

    const sender = profiles?.find((p) => p.id === message.sender_id);
    const recipient = profiles?.find((p) => p.id === message.recipient_id);
    const lang = resolveLang(recipient?.preferred_language);

    // Nome completo, o mesmo do cabeçalho da conversa no app
    const name = (sender?.full_name || "").trim() || FALLBACK_NAME;
    const preview = buildPreview(message.body);

    await sendPushToUser(adminClient, message.recipient_id, {
      ...buildPush(preview ? "chat_message" : "chat_message_no_preview", lang, {
        name,
        text: preview,
      }),
      // Uma tag por conversa: 5 mensagens seguidas viram 1 aviso atualizado
      // (o service worker usa renotify, então cada troca ainda avisa).
      url: `/messages/${message.sender_id}`,
      tag: `chat-${message.sender_id}`,
    });

    return new Response(JSON.stringify({ success: true, sent: true }), { status: 200 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro desconhecido";
    console.error("Erro no aviso de mensagem do chat:", message);
    return new Response(JSON.stringify({ error: message }), { status: 500 });
  }
});
