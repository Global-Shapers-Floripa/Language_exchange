import { supabase } from "../services/supabaseClient";

// Utilidades dos EVENTOS (migration 20261220120000_events.sql): imagens do
// bucket event-images, fim do evento, link do Meet, horário de Brasília do
// formulário do Admin e a contagem regressiva da Comunidade.

// =========================
// IMAGENS (bucket público event-images)
// =========================
// Nomes aceitos pelas policies e pelos CHECKs do banco:
// covers/<uuid>.jpg (capa) e photos/<uuid>.jpg (print do evento passado)
export const EVENT_IMAGES_BUCKET = "event-images";
export const EVENT_IMAGE_MAX_DIMENSION = 1600;
export const EVENT_IMAGE_JPEG_QUALITY = 0.82;

export const getEventImageUrl = (path) =>
  path ? supabase.storage.from(EVENT_IMAGES_BUCKET).getPublicUrl(path).data.publicUrl : null;

export const buildEventImagePath = (kind) =>
  `${kind === "photo" ? "photos" : "covers"}/${crypto.randomUUID()}.jpg`;

// =========================
// TEMPO
// =========================
export const getEventEnd = (event) =>
  new Date(new Date(event.starts_at).getTime() + event.duration_minutes * 60_000);

// Passa para "Eventos passados" quando starts_at + duração < agora
export const isEventPast = (event, now = Date.now()) => getEventEnd(event).getTime() < now;

// Ex.: 90 → "1h30", 60 → "1h", 45 → "45 min"
export const formatEventDuration = (minutes) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, "0")}`;
};

// Contagem regressiva (só para quem confirmou). Devolve a chave de tradução
// e as variáveis, ou null depois que o evento termina.
export const getEventCountdown = (event, now = Date.now()) => {
  const start = new Date(event.starts_at).getTime();
  const end = getEventEnd(event).getTime();
  if (now >= end) return null;
  if (now >= start) return { key: "happeningNow" };

  const totalMinutes = Math.ceil((start - now) / 60_000);
  if (totalMinutes < 60) return { key: "minutesLeft", vars: { count: totalMinutes } };
  if (totalMinutes < 24 * 60) {
    return {
      key: "hoursLeft",
      vars: { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 },
    };
  }
  const days = Math.floor(totalMinutes / (24 * 60));
  return days >= 2 ? { key: "daysLeft", vars: { count: days } } : { key: "oneDayLeft" };
};

// =========================
// LINK DO GOOGLE MEET
// =========================
// Mesma regra do CHECK events_meet_url_check
export const EVENT_MEET_URL_MAX_LENGTH = 500;
const MEET_URL_PATTERN = /^https:\/\/meet\.google\.com\/[A-Za-z0-9_-]+([/?#][^\s]*)?$/;

export const isValidEventMeetUrl = (value) => {
  const link = (value || "").trim();
  return link.length <= EVENT_MEET_URL_MAX_LENGTH && MEET_URL_PATTERN.test(link);
};

// =========================
// HORÁRIO DE BRASÍLIA (formulário do Admin)
// =========================
// Brasília é UTC−3 o ano todo (sem horário de verão desde 2019), então a
// conversão é direta e não depende do fuso do computador do admin.
const BRASILIA_TIME_ZONE = "America/Sao_Paulo";

// "2026-12-20" + "19:30" → ISO com -03:00 (o banco guarda como timestamptz)
export const brasiliaInputsToIso = (date, time) =>
  new Date(`${date}T${time}:00-03:00`).toISOString();

// ISO → { date: "2026-12-20", time: "19:30" } em Brasília
export const isoToBrasiliaInputs = (iso) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: BRASILIA_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
};

export const formatInBrasilia = (iso, locale) =>
  new Intl.DateTimeFormat(locale, {
    timeZone: BRASILIA_TIME_ZONE,
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
