import { buildPushHTTPRequest } from "npm:@pushforge/builder@2.0.5";
import type { SupabaseClient } from "@supabase/supabase-js";

// Envio de notificações Web Push para todos os aparelhos de uma pessoa
// (tabela push_subscriptions). Usado pelas Edge Functions notify-* e
// call-reminders sempre DEPOIS do e-mail e sempre "best-effort": nenhuma
// falha aqui lança erro — no máximo vira console.error nos logs da função.
//
// Secrets necessários (Supabase → Edge Functions → Secrets):
// - VAPID_PRIVATE_KEY: a chave privada em JWK (JSON de uma linha) gerada
//   por `npx @pushforge/builder vapid`
// - VAPID_CONTACT: e-mail de contato (com ou sem "mailto:") exigido pelo
//   protocolo — os serviços de push usam se precisarem falar com a gente.
// Sem eles, o push fica desligado e só os e-mails saem.

export type PushMessage = {
  title: string;
  body: string;
  // Caminho do app aberto ao tocar no aviso (ex.: "/sessions#calls")
  url: string;
  // Avisos com a mesma tag substituem o anterior em vez de empilhar
  tag: string;
};

// Quanto tempo o serviço de push guarda o aviso se o aparelho estiver
// desligado. Padrão: 1 dia; o lembrete de call passa um valor menor.
const DEFAULT_TTL_SECONDS = 24 * 60 * 60;

export const sendPushToUser = async (
  adminClient: SupabaseClient,
  userId: string,
  message: PushMessage,
  ttlSeconds = DEFAULT_TTL_SECONDS,
) => {
  try {
    const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
    const contact = Deno.env.get("VAPID_CONTACT");
    if (!privateKey || !contact) {
      console.warn("Push desligado: VAPID_PRIVATE_KEY/VAPID_CONTACT não configurados.");
      return;
    }

    const { data: subscriptions, error } = await adminClient
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("user_id", userId);

    if (error) throw error;
    // Sem inscrição (nunca ativou, ou desativou): nada a fazer, sem erro
    if (!subscriptions || subscriptions.length === 0) return;

    const privateJWK = JSON.parse(privateKey);
    const adminContact = contact.startsWith("mailto:") ? contact : `mailto:${contact}`;

    await Promise.all(
      subscriptions.map(async (subscription) => {
        try {
          const { endpoint, headers, body } = await buildPushHTTPRequest({
            privateJWK,
            subscription: {
              endpoint: subscription.endpoint,
              keys: { p256dh: subscription.p256dh, auth: subscription.auth },
            },
            message: {
              payload: message,
              adminContact,
              options: { ttl: ttlSeconds, urgency: "high" },
            },
          });

          const response = await fetch(endpoint, { method: "POST", headers, body });

          // 404/410 = o navegador cancelou essa inscrição (desinstalou o app,
          // limpou os dados do site, bloqueou as notificações...). Ela nunca
          // mais vai funcionar, então sai da tabela.
          if (response.status === 404 || response.status === 410) {
            await adminClient.from("push_subscriptions").delete().eq("id", subscription.id);
            return;
          }

          if (!response.ok) {
            console.error(
              `Push recusado (status ${response.status}) para a inscrição ${subscription.id}:`,
              await response.text(),
            );
            return;
          }

          await adminClient
            .from("push_subscriptions")
            .update({ last_used_at: new Date().toISOString() })
            .eq("id", subscription.id);
        } catch (err) {
          console.error(`Erro ao enviar push para a inscrição ${subscription.id}:`, err);
        }
      }),
    );
  } catch (err) {
    console.error(`Erro ao enviar push para ${userId}:`, err);
  }
};

// =========================
// PROTEÇÃO CONTRA REPETIÇÃO
// =========================
// "Reserva" um aviso pela chave (ex.: "connection_accepted:<id>") na tabela
// push_dedup. Devolve true só para a primeira chamada com aquela chave — as
// seguintes batem na PRIMARY KEY (erro 23505) e devolvem false.
// Qualquer outro erro (ex.: tabela ainda não criada) devolve true: melhor
// arriscar um aviso repetido do que deixar de mandar o e-mail.
export const claimNotification = async (adminClient: SupabaseClient, key: string) => {
  const { error } = await adminClient.from("push_dedup").insert({ key });
  if (!error) return true;
  if (error.code === "23505") return false;
  console.error(`Erro na proteção contra repetição (${key}):`, error);
  return true;
};
