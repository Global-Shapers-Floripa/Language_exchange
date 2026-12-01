import { supabase } from "../services/supabaseClient";
import { SUPPORTED_LANGUAGES } from "../i18n";

// Notificações push (Web Push) NESTE aparelho/navegador. Cada aparelho em
// que a pessoa ativa vira uma linha em push_subscriptions; quem envia os
// avisos são as Edge Functions (supabase/functions/_shared/push.ts). O
// código que mostra o aviso na tela fica em public/push-sw.js.

// Chave pública VAPID (a privada fica só nos Secrets do Supabase). Sem ela
// (ex.: .env local sem a variável), o push é tratado como "não suportado".
const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY;

// =========================
// DETECÇÃO
// =========================
// iPadOS se apresenta como "Macintosh" — o toque é o que denuncia.
export const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// App instalado (aberto pelo ícone): display-mode no Android/computador,
// navigator.standalone no iPhone.
export const isStandalone = () =>
  window.matchMedia?.("(display-mode: standalone)").matches ||
  window.navigator.standalone === true;

const hasPushApis = () =>
  Boolean(VAPID_PUBLIC_KEY) &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

// Espera o service worker ficar ativo, sem travar para sempre (em
// `npm run dev` ele não é registrado).
const getReadyRegistration = () =>
  Promise.race([
    navigator.serviceWorker.ready,
    new Promise((resolve) => setTimeout(() => resolve(null), 3000)),
  ]);

// Pergunta ao service worker ativo se ele já tem o código de push
// (public/push-sw.js). Quem ainda está com a versão antiga do app (não
// clicou em "Atualizar") não tem — se ativasse agora, os avisos chegariam
// como uma notificação genérica do navegador.
const workerHandlesPush = (registration) =>
  new Promise((resolve) => {
    if (!registration?.active) return resolve(false);
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(false), 1000);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(event.data?.type === "PUSH_PONG");
    };
    registration.active.postMessage({ type: "PUSH_PING" }, [channel.port2]);
  });

// Situação do push neste aparelho:
// - "ios-needs-install": iPhone/iPad fora do app instalado (lá o Safari só
//   permite push para app na Tela de Início)
// - "unsupported": navegador sem push (ou service worker ainda antigo)
// - "denied": a pessoa bloqueou as notificações do site no navegador
// - "enabled": já ativado neste aparelho
// - "available": dá para ativar
export const getPushStatus = async () => {
  if (isIos() && !isStandalone()) return "ios-needs-install";
  if (!hasPushApis()) return "unsupported";
  if (Notification.permission === "denied") return "denied";

  const registration = await getReadyRegistration();
  if (!registration || !(await workerHandlesPush(registration))) return "unsupported";

  const subscription = await registration.pushManager.getSubscription();
  return subscription && Notification.permission === "granted" ? "enabled" : "available";
};

// =========================
// ATIVAR / DESATIVAR
// =========================
// A chave pública vem em base64url; o navegador quer os bytes.
const base64UrlToUint8Array = (base64Url) => {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
};

const saveSubscription = (userId, subscription) => {
  const { endpoint, keys } = subscription.toJSON();
  return supabase
    .from("push_subscriptions")
    .insert([
      {
        user_id: userId,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        user_agent: navigator.userAgent.slice(0, 500),
      },
    ])
    .select();
};

// Chamar direto no clique de "Ativar": o pedido de permissão do navegador
// precisa ser a primeira coisa (no iPhone ele só abre a partir de um toque).
// `lang` = idioma atual da tela, salvo em preferred_language para os avisos
// e e-mails saírem no mesmo idioma.
// Devolve o novo status ("enabled", "denied" ou "available" se a pessoa
// fechou o pedido sem escolher). Lança erro se algo falhar no meio.
export const enablePush = async (lang) => {
  const permission = await Notification.requestPermission();
  if (permission === "denied") return "denied";
  if (permission !== "granted") return "available";

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Usuário não autenticado.");

  const registration = await navigator.serviceWorker.ready;
  const subscribe = () =>
    registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToUint8Array(VAPID_PUBLIC_KEY),
    });

  let subscription = (await registration.pushManager.getSubscription()) || (await subscribe());

  // Se já existe linha minha com esse endpoint, apaga e recria (não há
  // UPDATE na tabela) — garante as chaves atuais.
  await supabase.from("push_subscriptions").delete().eq("endpoint", subscription.endpoint);
  let { data, error } = await saveSubscription(user.id, subscription);

  // 23505 = endpoint ainda registrado para OUTRA conta (o logout dela neste
  // navegador não conseguiu apagar). Troca a inscrição do navegador por uma
  // nova — a antiga para de funcionar e a Edge Function a remove no próximo
  // envio (resposta 410).
  if (error?.code === "23505") {
    await subscription.unsubscribe();
    subscription = await subscribe();
    ({ data, error } = await saveSubscription(user.id, subscription));
  }

  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error("Não foi possível salvar a inscrição (permissão negada).");
  }

  // Best-effort: o push já está ativo mesmo se isso falhar
  if (SUPPORTED_LANGUAGES.includes(lang)) {
    const { error: langError } = await supabase
      .from("profiles")
      .update({ preferred_language: lang })
      .eq("id", user.id);
    if (langError) console.error("Erro ao salvar idioma preferido:", langError);
  }

  return "enabled";
};

// Apaga a inscrição DESTE aparelho (no banco e no navegador). Usado pela
// chave do Perfil e no logout — neste caso ANTES do signOut, porque a RLS
// só deixa apagar a própria linha estando logado. Nunca lança erro: o
// logout não pode travar por causa disso.
export const disablePushOnThisDevice = async () => {
  try {
    if (!("serviceWorker" in navigator)) return;
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    if (!subscription) return;

    const { error } = await supabase
      .from("push_subscriptions")
      .delete()
      .eq("endpoint", subscription.endpoint);
    if (error) console.error("Erro ao apagar inscrição de push:", error);

    await subscription.unsubscribe();
  } catch (err) {
    console.error("Erro ao desativar notificações neste aparelho:", err);
  }
};

// =========================
// "AGORA NÃO" (30 dias)
// =========================
// Vale para o convite (modal) e para o cartão do Início. localStorage pode
// falhar (aba anônima, dados bloqueados) — aí o convite simplesmente volta.
const DISMISS_KEY = "pushPromptDismissedAt";
const DISMISS_DAYS = 30;

export const isPushPromptDismissed = () => {
  try {
    const dismissedAt = Number(localStorage.getItem(DISMISS_KEY));
    return Boolean(dismissedAt) && Date.now() - dismissedAt < DISMISS_DAYS * 24 * 60 * 60 * 1000;
  } catch {
    return false;
  }
};

export const dismissPushPrompt = () => {
  try {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
  } catch {
    // sem storage: o convite volta a aparecer, sem problema
  }
};

// =========================
// CONVITE DEPOIS DE UMA AÇÃO
// =========================
// Chamado depois de enviar um pedido de conexão ou um convite de call. Quem
// decide se mostra (suporte, já ativado, "agora não" recente) e mostra o
// modal é o PushPromptHost, montado uma vez só em App.jsx — por isso um
// evento, e não estado: a página que chamou pode estar trocando de rota.
export const PUSH_INVITE_EVENT = "push-invite";

export const requestPushInvite = () => {
  window.dispatchEvent(new Event(PUSH_INVITE_EVENT));
};
