import type { Lang } from "./format.ts";
import type { PushMessage } from "./push.ts";

// Textos das notificações push (pt/en/es). Ficam aqui, e não nos JSON de
// src/i18n/locales, pelo mesmo motivo dos textos de e-mail do send-email:
// quem monta a mensagem é o servidor, que não enxerga os arquivos do front.

export type PushKind =
  | "connection_request"
  | "connection_accepted"
  | "connection_not_available"
  | "connection_not_available_many"
  | "connection_request_reminder"
  | "connection_request_reminder_many"
  | "call_invite"
  | "call_confirmed"
  | "call_declined"
  | "call_cancelled"
  | "call_invite_cancelled"
  | "call_reminder"
  | "chat_message"
  | "chat_message_no_preview"
  | "session_approval_reminder"
  | "session_approval_reminder_many"
  | "event_new"
  | "event_cancelled"
  | "event_rescheduled"
  | "event_reminder_tomorrow"
  | "event_reminder_today"
  | "event_reminder_hour"
  | "event_reminder_soon"
  | "admin_pending_signup";

type Texts = Record<Lang, { title: string; body: string }>;

const TEXTS: Record<PushKind, Texts> = {
  connection_request: {
    pt: { title: "Novo pedido de conexão", body: "{{name}} quer praticar idiomas com você." },
    en: { title: "New connection request", body: "{{name}} wants to practice languages with you." },
    es: { title: "Nueva solicitud de conexión", body: "{{name}} quiere practicar idiomas contigo." },
  },
  connection_accepted: {
    pt: { title: "Conexão aceita! 🎉", body: "Você e {{name}} agora estão conectados. A conversa de vocês já está no chat." },
    en: { title: "Connection accepted! 🎉", body: "You and {{name}} are now connected. Your conversation is already in the chat." },
    es: { title: "¡Conexión aceptada! 🎉", body: "Tú y {{name}} ya están conectados. Su conversación ya está en el chat." },
  },
  // Recusa ("Agora não" ou bloqueio) e expiração usam o MESMO texto: o aviso
  // nunca revela se foi bloqueio (connection-request-notices)
  connection_not_available: {
    pt: { title: "Pedido de conexão", body: "{{name}} não pode aceitar sua conexão agora. Que tal conhecer outras pessoas da comunidade?" },
    en: { title: "Connection request", body: "{{name}} can't accept your connection right now. Why not meet other people in the community?" },
    es: { title: "Solicitud de conexión", body: "{{name}} no puede aceptar tu conexión ahora. ¿Qué tal conocer a otras personas de la comunidad?" },
  },
  connection_not_available_many: {
    pt: { title: "Pedidos de conexão", body: "Algumas pessoas não podem aceitar sua conexão agora. Que tal conhecer outras pessoas da comunidade?" },
    en: { title: "Connection requests", body: "Some people can't accept your connection right now. Why not meet other people in the community?" },
    es: { title: "Solicitudes de conexión", body: "Algunas personas no pueden aceptar tu conexión ahora. ¿Qué tal conocer a otras personas de la comunidad?" },
  },
  // Lembrete de 3 dias para quem recebeu (uma vez por pedido)
  connection_request_reminder: {
    pt: { title: "Pedido de conexão esperando", body: "{{name}} está esperando sua resposta ao pedido de conexão." },
    en: { title: "Connection request waiting", body: "{{name}} is waiting for your reply to their connection request." },
    es: { title: "Solicitud de conexión esperando", body: "{{name}} está esperando tu respuesta a su solicitud de conexión." },
  },
  connection_request_reminder_many: {
    pt: { title: "Pedidos de conexão esperando", body: "Você tem {{count}} pedidos de conexão esperando sua resposta." },
    en: { title: "Connection requests waiting", body: "You have {{count}} connection requests waiting for your reply." },
    es: { title: "Solicitudes de conexión esperando", body: "Tienes {{count}} solicitudes de conexión esperando tu respuesta." },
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
  // Eventos (notify-event / event-reminders). {{date}} e {{time}} já vêm no
  // fuso e idioma de quem recebe (format.ts)
  event_new: {
    pt: { title: "Novo evento: {{title}}", body: "{{date}}. Confirme sua presença na Comunidade!" },
    en: { title: "New event: {{title}}", body: "{{date}}. RSVP in the Community!" },
    es: { title: "Nuevo evento: {{title}}", body: "{{date}}. ¡Confirma tu asistencia en la Comunidad!" },
  },
  event_cancelled: {
    pt: { title: "Evento cancelado", body: "O evento \"{{title}}\" de {{date}} foi cancelado." },
    en: { title: "Event cancelled", body: "The event \"{{title}}\" on {{date}} was cancelled." },
    es: { title: "Evento cancelado", body: "El evento \"{{title}}\" del {{date}} fue cancelado." },
  },
  event_rescheduled: {
    pt: { title: "Evento com novo horário", body: "\"{{title}}\" agora é {{date}}." },
    en: { title: "Event time changed", body: "\"{{title}}\" is now {{date}}." },
    es: { title: "Evento con nuevo horario", body: "\"{{title}}\" ahora es el {{date}}." },
  },
  event_reminder_tomorrow: {
    pt: { title: "Amanhã: {{title}}", body: "Às {{time}}. Te vemos lá!" },
    en: { title: "Tomorrow: {{title}}", body: "At {{time}}. See you there!" },
    es: { title: "Mañana: {{title}}", body: "A las {{time}}. ¡Nos vemos allí!" },
  },
  // Quem confirmou no mesmo dia (menos de 24 h antes, mas o evento é hoje)
  event_reminder_today: {
    pt: { title: "Hoje: {{title}}", body: "Às {{time}}. Te vemos lá!" },
    en: { title: "Today: {{title}}", body: "At {{time}}. See you there!" },
    es: { title: "Hoy: {{title}}", body: "A las {{time}}. ¡Nos vemos allí!" },
  },
  event_reminder_hour: {
    pt: { title: "Começa em 1 hora: {{title}}", body: "Às {{time}}. O link do Meet está na Comunidade." },
    en: { title: "Starts in 1 hour: {{title}}", body: "At {{time}}. The Meet link is in the Community." },
    es: { title: "Empieza en 1 hora: {{title}}", body: "A las {{time}}. El enlace de Meet está en la Comunidad." },
  },
  // Confirmou em cima da hora: o lembrete sai com os minutos que faltam
  event_reminder_soon: {
    pt: { title: "Começa em {{minutes}} min: {{title}}", body: "Às {{time}}. O link do Meet está na Comunidade." },
    en: { title: "Starts in {{minutes}} min: {{title}}", body: "At {{time}}. The Meet link is in the Community." },
    es: { title: "Empieza en {{minutes}} min: {{title}}", body: "A las {{time}}. El enlace de Meet está en la Comunidad." },
  },
  // Só para admins: alguém confirmou o e-mail e espera aprovação
  // (notify-admins-pending-signup)
  admin_pending_signup: {
    pt: { title: "Cadastro aguardando aprovação", body: "{{name}} está esperando sua aprovação." },
    en: { title: "Sign-up waiting for approval", body: "{{name}} is waiting for your approval." },
    es: { title: "Registro esperando aprobación", body: "{{name}} está esperando tu aprobación." },
  },
};

// Caminho (sempre relativo ao domínio do app) aberto ao tocar no aviso —
// o service worker (public/push-sw.js) só aceita caminhos começando com "/".
const URLS: Record<PushKind, string> = {
  connection_request: "/partners?tab=connections&requests=received",
  // notify-connection-accepted troca pelo link da conversa (/messages/<id>)
  connection_accepted: "/partners?tab=connections",
  connection_not_available: "/partners?tab=explore",
  connection_not_available_many: "/partners?tab=explore",
  connection_request_reminder: "/partners?tab=connections&requests=received",
  connection_request_reminder_many: "/partners?tab=connections&requests=received",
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
  event_new: "/comunidade?tab=eventos",
  event_cancelled: "/comunidade?tab=eventos",
  event_rescheduled: "/comunidade?tab=eventos",
  event_reminder_tomorrow: "/comunidade?tab=eventos",
  event_reminder_today: "/comunidade?tab=eventos",
  event_reminder_hour: "/comunidade?tab=eventos",
  event_reminder_soon: "/comunidade?tab=eventos",
  admin_pending_signup: "/admin?tab=usuarios",
};

// A tag agrupa avisos do mesmo tipo: um aviso novo substitui o anterior com
// a mesma tag em vez de empilhar. Os dois tipos de cancelamento contam como um.
const TAGS: Partial<Record<PushKind, string>> = {
  call_invite_cancelled: "call_cancelled",
  session_approval_reminder_many: "session_approval_reminder",
  connection_not_available_many: "connection_not_available",
  connection_request_reminder_many: "connection_request_reminder",
  // As funções de evento trocam por uma tag por evento (event-<id>), para o
  // aviso de um evento não substituir o de outro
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
