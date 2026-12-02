// Datas e horários do chat, sempre no fuso de quem está vendo.

// Mesmo mapeamento usado nos e-mails/push (supabase/functions/_shared/format.ts)
const DATE_LOCALE = { pt: "pt-BR", en: "en-US", es: "es" };

export const toDateLocale = (language) => DATE_LOCALE[(language || "").slice(0, 2)] || "en-US";

// "2026-12-03" no fuso local — identifica o dia de uma mensagem
export const dayKey = (value) => {
  const date = new Date(value);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
};

const yesterdayKey = (today) => {
  const date = new Date(today);
  date.setDate(date.getDate() - 1);
  return dayKey(date);
};

export const formatTime = (iso, locale) =>
  new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

// Separador de dia: "Hoje", "Ontem" ou a data (com o ano só se for outro)
export const formatDayLabel = (iso, today, locale, t) => {
  const key = dayKey(iso);
  if (key === dayKey(today)) return t("today");
  if (key === yesterdayKey(today)) return t("yesterday");

  const date = new Date(iso);
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(date.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
  }).format(date);
};

// Hora/data da lista de conversas: hora (hoje), "Ontem" ou a data curta
export const formatListTime = (iso, today, locale, t) => {
  const key = dayKey(iso);
  if (key === dayKey(today)) return formatTime(iso, locale);
  if (key === yesterdayKey(today)) return t("yesterday");
  return new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit" }).format(new Date(iso));
};
