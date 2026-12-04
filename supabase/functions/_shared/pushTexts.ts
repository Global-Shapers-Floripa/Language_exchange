import type { Lang } from "./format.ts";
import type { PushMessage } from "./push.ts";

// Textos das notificações push (pt/en/es). Ficam aqui, e não nos JSON de
// src/i18n/locales, pelo mesmo motivo dos textos de e-mail do send-email:
// quem monta a mensagem é o servidor, que não enxerga os arquivos do front.

export type PushKind =
  | "connection_request"
  | "connection_accepted"
  | "call_invite"
  | "call_confirmed"
  | "call_declined"
  | "call_cancelled"
  | "call_invite_cancelled"
  | "call_reminder"
  | "chat_message"
  | "chat_message_no_preview"
  | "session_approval_reminder"
  | "session_approval_reminder_many";

type Texts = Record<Lang, { title: string; body: string }>;

const TEXTS: Record<PushKind, Texts> = {
  connection_request: {
    pt: { title: "Novo pedido de conexão", body: "{{name}} quer praticar idiomas com você." },
    en: { title: "New connection request", body: "{{name}} wants to practice languages with you." },
    es: { title: "Nueva solicitud de conexión", body: "{{name}} quiere practicar idiomas contigo." },
  },
  connection_accepted: {
    pt: { title: "Conexão aceita! 🎉", body: "Você e {{name}} agora estão conectados. Que tal mandar um oi?" },
    en: { title: "Connection accepted! 🎉", body: "You and {{name}} are now connected. Why not say hi?" },
    es: { title: "¡Conexión aceptada! 🎉", body: "Tú y {{name}} ya están conectados. ¿Qué tal saludar?" },
  },
  call_invite: {
    pt: { title: "Convite de call", body: "{{name}} sugeriu horários para uma call. Escolha um!" },
    en: { title: "Call invite", body: "{{name}} suggested times for a call. Pick one!" },
    es: { title: "Invitación de llamada", body: "{{name}} sugirió horarios para una llamada. ¡Elige uno!" },
  },
  call_confirmed: {
    pt: { title: "Call confirmada ✅", body: "{{name}} confirmou: {{date}}." },
    en: { title: "Call confirmed ✅", body: "{{name}} confirmed: {{date}}." },
    es: { title: "Llamada confirmada ✅", body: "{{name}} confirmó: {{date}}." },
  },
  call_declined: {
    pt: { title: "Nenhum horário serviu", body: "{{name}} pediu outros horários. Que tal mandar um oi?" },
    en: { title: "None of the times worked", body: "{{name}} asked for other times. Why not say hi?" },
    es: { title: "Ningún horario funcionó", body: "{{name}} pidió otros horarios. ¿Qué tal saludar?" },
  },
  call_cancelled: {
    pt: { title: "Call cancelada", body: "{{name}} cancelou a call de {{date}}." },
    en: { title: "Call cancelled", body: "{{name}} cancelled the call on {{date}}." },
    es: { title: "Llamada cancelada", body: "{{name}} canceló la llamada del {{date}}." },
  },
  // Convite ainda pendente (sem horário escolhido) cancelado por quem propôs
  call_invite_cancelled: {
    pt: { title: "Call cancelada", body: "{{name}} cancelou o convite de call." },
    en: { title: "Call cancelled", body: "{{name}} cancelled the call invite." },
    es: { title: "Llamada cancelada", body: "{{name}} canceló la invitación de llamada." },
  },
  call_reminder: {
    pt: { title: "Sua call é daqui a 1 hora ⏰", body: "Com {{name}}, às {{time}}. Bom papo!" },
    en: { title: "Your call is in 1 hour ⏰", body: "With {{name}} at {{time}}. Enjoy!" },
    es: { title: "Tu llamada es en 1 hora ⏰", body: "Con {{name}} a las {{time}}. ¡Disfruta!" },
  },
  // Como no WhatsApp: o título é só o nome de quem mandou (aparece mesmo
  // com o aviso encolhido) e o corpo é o começo da mensagem
  // (notify-chat-message corta em ~100 caracteres)
  chat_message: {
    pt: { title: "{{name}}", body: "{{text}}" },
    en: { title: "{{name}}", body: "{{text}}" },
    es: { title: "{{name}}", body: "{{text}}" },
  },
  // Mesma coisa quando não dá para mostrar a prévia
  chat_message_no_preview: {
    pt: { title: "{{name}}", body: "te mandou uma mensagem" },
    en: { title: "{{name}}", body: "sent you a message" },
    es: { title: "{{name}}", body: "te envió un mensaje" },
  },
  // Lembrete do Admin (notify-session-public, approval_reminder): 1 sessão
  // cita quem registrou; várias mostram só a quantidade
  session_approval_reminder: {
    pt: { title: "Sessão esperando sua aprovação", body: "{{name}} registrou uma sessão com você e ela está esperando sua aprovação para aparecer na Comunidade." },
    en: { title: "Session waiting for your approval", body: "{{name}} logged a session with you and it's waiting for your approval to appear in the Community." },
    es: { title: "Sesión esperando tu aprobación", body: "{{name}} registró una sesión contigo y está esperando tu aprobación para aparecer en la Comunidad." },
  },
  session_approval_reminder_many: {
    pt: { title: "Sessões esperando sua aprovação", body: "Você tem {{count}} sessões esperando sua aprovação para aparecer na Comunidade." },
    en: { title: "Sessions waiting for your approval", body: "You have {{count}} sessions waiting for your approval to appear in the Community." },
    es: { title: "Sesiones esperando tu aprobación", body: "Tienes {{count}} sesiones esperando tu aprobación para aparecer en la Comunidad." },
  },
};

// Caminho (sempre relativo ao domínio do app) aberto ao tocar no aviso —
// o service worker (public/push-sw.js) só aceita caminhos começando com "/".
const URLS: Record<PushKind, string> = {
  connection_request: "/partners?tab=connections&requests=received",
  connection_accepted: "/partners?tab=connections",
  call_invite: "/sessions#calls",
  call_confirmed: "/sessions#calls",
  call_declined: "/sessions#calls",
  call_cancelled: "/sessions#calls",
  call_invite_cancelled: "/sessions#calls",
  call_reminder: "/sessions#calls",
  // notify-chat-message troca pelo link da conversa (/messages/<id>)
  chat_message: "/messages",
  chat_message_no_preview: "/messages",
  session_approval_reminder: "/sessions",
  session_approval_reminder_many: "/sessions",
};

// A tag agrupa avisos do mesmo tipo: um aviso novo substitui o anterior com
// a mesma tag em vez de empilhar. Os dois tipos de cancelamento contam como um.
const TAGS: Partial<Record<PushKind, string>> = {
  call_invite_cancelled: "call_cancelled",
  session_approval_reminder_many: "session_approval_reminder",
};

const fill = (text: string, vars: Record<string, string>) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key] ?? "");

export const buildPush = (
  kind: PushKind,
  lang: Lang,
  vars: Record<string, string>,
): PushMessage => ({
  title: fill(TEXTS[kind][lang].title, vars),
  body: fill(TEXTS[kind][lang].body, vars),
  url: URLS[kind],
  tag: TAGS[kind] ?? kind,
});
