/// <reference no-default-lib="true"/>
/// <reference lib="deno.ns" />

import { createClient } from "@supabase/supabase-js";
import { resolveLang } from "../_shared/format.ts";
import { claimNotification, sendPushToUser } from "../_shared/push.ts";
import { buildPush } from "../_shared/pushTexts.ts";

// Avisa TODOS os admins quando alguém confirma o e-mail e fica aguardando
// aprovação (e-mail no idioma de cada admin + push, se o admin ativou).
// Quem chama é só o trigger on_auth_user_email_confirmed_notify_admins
// (migration 20261221120000_notify_admins_pending_signup.sql), via pg_net —
// não é chamada pelo site.
//
// Autenticação: header x-cron-secret igual ao secret CRON_SECRET (o mesmo do
// call-reminders/notify-chat-message; o valor também fica no Vault do banco).
// Se vazar, o máximo que alguém consegue é reenviar o aviso de um cadastro
// pendente real, e só uma vez (push_dedup).
//
// Tudo vem do banco pelo user_id: a pessoa precisa existir, ter o e-mail
// confirmado e NÃO estar aprovada. Uma vez só por cadastro
// (push_dedup 'pending_signup:<id>'), mesmo que o trigger rode de novo.
// Contas de teste (@e2etest.local ou hub E2E-TEST) não avisam ninguém.

const APP_URL =
  Deno.env.get("APP_URL") ?? "https://languageexchange.globalshapersflorianopolis.com.br";
const ADMIN_USERS_PATH = "/admin?tab=usuarios";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEST_HUB = "E2E-TEST";
const TEST_EMAIL_DOMAIN = "@e2etest.local";
// Título do push / nome no e-mail quando a pessoa não tem nome no perfil
const FALLBACK_NAME = "Language Exchange";

const jsonResponse = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

Deno.serve(async (req: Request) => {
  try {
    const cronSecret = Deno.env.get("CRON_SECRET");
    if (!cronSecret || req.headers.get("x-cron-secret") !== cronSecret) {
      return jsonResponse({ error: "Não autorizado." }, 401);
    }

    const { user_id: userId } = await req.json().catch(() => ({}));
    if (typeof userId !== "string" || !UUID_PATTERN.test(userId)) {
      return jsonResponse({ error: "user_id válido é obrigatório." }, 400);
    }

    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    // =========================
    // CONFERE O CADASTRO
    // =========================
    const [{ data: profile, error: profileError }, { data: authData, error: authError }] =
      await Promise.all([
        adminClient
          .from("profiles")
          .select("id, full_name, hub, is_approved")
          .eq("id", userId)
          .maybeSingle(),
        adminClient.auth.admin.getUserById(userId),
      ]);

    if (profileError) throw profileError;
    if (authError) throw authError;

    const authUser = authData?.user;
    const email = (authUser?.email || "").trim().toLowerCase();
    const skip =
      !profile ||
      profile.is_approved ||
      !authUser?.email_confirmed_at ||
      email.endsWith(TEST_EMAIL_DOMAIN) ||
      profile.hub === TEST_HUB;

    if (skip) {
      return jsonResponse({ success: true, sent: false }, 200);
    }

    if (!(await claimNotification(adminClient, `pending_signup:${profile.id}`))) {
      return jsonResponse({ success: true, skipped: true }, 200);
    }

    // =========================
    // QUEM RECEBE: todos os admins
    // =========================
    const { data: admins, error: adminsError } = await adminClient
      .from("profiles")
      .select("id, preferred_language")
      .eq("is_admin", true);
    if (adminsError) throw adminsError;
    if (!admins?.length) {
      return jsonResponse({ success: true, recipients: 0 }, 200);
    }

    const { data: contacts, error: contactsError } = await adminClient
      .from("profile_contacts")
      .select("user_id, email")
      .in(
        "user_id",
        admins.map((a) => a.id),
      );
    if (contactsError) throw contactsError;
    const emailByAdmin = new Map((contacts || []).map((c) => [c.user_id, c.email]));

    const pendingName = profile.full_name?.trim() || FALLBACK_NAME;

    // =========================
    // E-MAIL + PUSH (um admin falhar não impede os outros)
    // =========================
    await Promise.all(
      admins.map(async (admin) => {
        const lang = resolveLang(admin.preferred_language);
        const to = emailByAdmin.get(admin.id);

        if (to) {
          try {
            const response = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
              },
              body: JSON.stringify({
                template: "admin_pending_signup",
                to,
                lang,
                data: {
                  pendingName,
                  pendingHub: profile.hub || "",
                  appUrl: `${APP_URL}${ADMIN_USERS_PATH}`,
                },
              }),
            });
            if (!response.ok) {
              console.error(`Falha no e-mail para o admin ${admin.id}:`, await response.text());
            }
          } catch (err) {
            console.error(`Erro no e-mail para o admin ${admin.id}:`, err);
          }
        }

        // Push depois do e-mail (sendPushToUser nunca lança erro)
        await sendPushToUser(adminClient, admin.id, {
          ...buildPush("admin_pending_signup", lang, { name: pendingName }),
          // Um aviso por cadastro: dois cadastros seguidos não se substituem
          tag: `admin-pending-signup-${profile.id}`,
        });
      }),
    );

    return jsonResponse({ success: true, recipients: admins.length }, 200);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro desconhecido";
    console.error("Erro no aviso de cadastro pendente:", message);
    return jsonResponse({ error: message }, 500);
  }
});
