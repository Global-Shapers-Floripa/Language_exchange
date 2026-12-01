// Utilidades de data/calendário dos convites de call (call_invites).
// Tudo roda no navegador — o .ics é gerado como Blob, sem servidor.
//
// O link do Google Calendar também é montado na Edge Function send-email
// (template call_confirmed); os dois precisam do mesmo formato de datas
// (YYYYMMDDTHHMMSSZ, sempre em UTC).

// =========================
// FUSO / FORMATAÇÃO
// =========================
export const getBrowserTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

// Ex. (pt): "qua., 21 de out., 19:00". Sempre no fuso local de quem vê.
export const formatCallDate = (iso, locale) =>
  new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));

// "YYYY-MM-DD" no fuso local — mesmo formato do campo de data do
// AddSessionModal e de como sessions.date é comparado na parte D.
export const toLocalDateString = (iso) => {
  const date = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

// Valor mínimo do <input type="datetime-local"> (agora + `minutesAhead`, no
// fuso local)
export const nowAsDateTimeLocal = (minutesAhead = 0) => {
  const now = new Date(Date.now() + minutesAhead * 60_000);
  now.setSeconds(0, 0);
  const offsetMs = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 16);
};

export const getCallEnd = (invite) =>
  new Date(new Date(invite.chosen_time).getTime() + invite.duration_minutes * 60_000);

// =========================
// GOOGLE CALENDAR / .ICS
// =========================
const toCalendarStamp = (date) =>
  date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export const buildGoogleCalendarUrl = ({ title, start, durationMinutes, details, location }) => {
  const startDate = new Date(start);
  const endDate = new Date(startDate.getTime() + durationMinutes * 60_000);
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    dates: `${toCalendarStamp(startDate)}/${toCalendarStamp(endDate)}`,
    details,
  });
  if (location) params.set("location", location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
};

// Escapa texto conforme a RFC 5545 (vírgula, ponto e vírgula, barra e
// quebra de linha têm significado especial dentro do .ics)
const escapeIcsText = (value) =>
  String(value || "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");

export const downloadIcsFile = ({ uid, title, start, durationMinutes, details, location }) => {
  const startDate = new Date(start);
  const endDate = new Date(startDate.getTime() + durationMinutes * 60_000);

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Global Shapers Floripa//Language Exchange//PT",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}@languageexchange.globalshapersflorianopolis.com.br`,
    `DTSTAMP:${toCalendarStamp(new Date())}`,
    `DTSTART:${toCalendarStamp(startDate)}`,
    `DTEND:${toCalendarStamp(endDate)}`,
    `SUMMARY:${escapeIcsText(title)}`,
    `DESCRIPTION:${escapeIcsText(details)}`,
    ...(location ? [`LOCATION:${escapeIcsText(location)}`, `URL:${location}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "language-exchange-call.ics";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

// =========================
// SALA JITSI
// =========================
const JITSI_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export const generateJitsiLink = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  const suffix = Array.from(bytes, (b) => JITSI_ALPHABET[b % JITSI_ALPHABET.length]).join("");
  return `https://meet.jit.si/LanguageExchangeGSF-${suffix}`;
};
