/// <reference no-default-lib="true"/>
/// <reference lib="deno.ns" />

import { createClient } from "@supabase/supabase-js";
import { resolveLang } from "../_shared/format.ts";
import { claimNotification } from "../_shared/push.ts";

// E-mail "seu perfil foi aprovado". A aprovação em si continua sendo a RPC
// approve_profile, chamada pelo painel /admin (Admin.jsx); logo depois o
// site chama esta função com { user_id }. Antes o painel chamava a
// send-email direto, escolhendo destinatário e link.
// - Quem chama precisa ser admin (profiles.is_admin), como no
//   admin-delete-user.
// - A pessoa precisa já estar aprovada (is_approved = true).
// - Uma vez só por pessoa, para sempre (push_dedup 'user_approved:<id>').
// Destinatário, nome e idioma vêm do banco; o link é o APP_URL.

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

    const { user_id: targetId } = await req.json();
    if (!targetId) {
      return jsonResponse({ error: "user_id é obrigatório." }, 400);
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

    const { data: callerProfile, error: callerProfileError } = await callerClient
      .from("profiles")
      .select("is_admin")
      .eq("id", caller.id)
      .single();

    if (callerProfileError || !callerProfile?.is_admin) {
      return jsonResponse({ error: "Apenas admins podem avisar sobre aprovação." }, 403);
    }

    // Service role: proteção contra repetição (push_dedup não tem policies)
    // e leitura do e-mail da pessoa em profile_contacts.
    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    const [{ data: target }, { data: targetContact }] = await Promise.all([
      adminClient
        .from("profiles")
        .select("id, full_name, preferred_language, is_approved")
        .eq("id", targetId)
        .maybeSingle(),
      adminClient
        .from("profile_contacts")
        .select("email")
        .eq("user_id", targetId)
        .maybeSingle(),
    ]);

    if (!target) {
      return jsonResponse({ error: "Perfil não encontrado." }, 404);
    }

    if (!target.is_approved) {
      return jsonResponse({ error: "Esse perfil ainda não foi aprovado." }, 403);
    }

    if (!targetContact?.email) {
      return jsonResponse({ error: "Destinatário não tem e-mail cadastrado." }, 404);
    }

    // Uma vez só por pessoa, mesmo que o painel chame de novo
    const claimed = await claimNotification(adminClient, `user_approved:${target.id}`);
    if (!claimed) {
      return jsonResponse({ success: true, skipped: true }, 200);
    }

    // =========================
    // E-MAIL
    // =========================
    const emailResponse = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
      },
      body: JSON.stringify({
        template: "approval",
        to: targetContact.email,
        lang: resolveLang(target.preferred_language),
        data: {
          recipientName: target.full_name || "",
          appUrl: APP_URL,
        },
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
