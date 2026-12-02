// Formatação de datas/horários e idioma compartilhada pelas Edge Functions
// (notify-call-invite, call-reminders, e os textos de push). Mantém e-mail
// e push no mesmo formato: data no fuso de quem recebe, com o nome do fuso
// escrito no idioma de quem lê ("horário de Brasília", "Lisbon time" —
// ver timeZoneName.ts).

import { timeZoneLabel } from "./timeZoneName.ts";

// =========================
// IDIOMA
// =========================
// Mesmo conjunto de SUPPORTED_LANGUAGES (src/i18n/index.js) e do CHECK de
// profiles.preferred_language.
export type Lang = "pt" | "en" | "es";
export const resolveLang = (lang: unknown): Lang =>
  lang === "pt" || lang === "en" || lang === "es" ? lang : "en";

export const DATE_LOCALE: Record<Lang, string> = { pt: "pt-BR", en: "en-US", es: "es" };

export const firstName = (fullName: string | null | undefined) =>
  (fullName || "").trim().split(" ")[0];

// =========================
// FUSO HORÁRIO
// =========================
export const isValidTimeZone = (tz: string | null): tz is string => {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

// Pedaços da data (weekday, day, month, hour, minute, dayPeriod) já no
// idioma e fuso certos — a frase é montada à mão em formatCallDate pra não
// depender de como cada versão do Intl junta as partes.
const dateParts = (date: Date, lang: Lang, options: Intl.DateTimeFormatOptions) =>
  Object.fromEntries(
    new Intl.DateTimeFormat(DATE_LOCALE[lang], options)
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );

// =========================
// DATAS
// =========================
// Só o horário: pt "21h51", en "9:51 PM", es "21:51"
const timeText = (p: Record<string, string>, lang: Lang) => {
  if (lang === "en") return `${p.hour}:${p.minute} ${p.dayPeriod}`;
  return lang === "pt" ? `${p.hour}h${p.minute}` : `${p.hour}:${p.minute}`;
};

const timeOptions = (lang: Lang, zone: string): Intl.DateTimeFormatOptions =>
  lang === "en"
    ? { timeZone: zone, hour: "numeric", minute: "2-digit", hour12: true }
    : { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" };

// Ex.: pt "segunda-feira, 30/11, 21h51 (horário de Brasília)"
//      en "Monday, Nov 30, 9:51 PM (São Paulo time)"
//      es "lunes, 30/11, 21:51 (hora de São Paulo)"
// Sem fuso conhecido, usa UTC.
export const formatCallDate = (iso: string, lang: Lang, timeZone: string | null) => {
  const date = new Date(iso);
  const zone = isValidTimeZone(timeZone) ? timeZone : "UTC";

  if (lang === "en") {
    const p = dateParts(date, lang, { ...timeOptions(lang, zone), weekday: "long", month: "short", day: "numeric" });
    return `${p.weekday}, ${p.month} ${p.day}, ${timeText(p, lang)} (${timeZoneLabel(zone, lang)})`;
  }

  const p = dateParts(date, lang, { ...timeOptions(lang, zone), weekday: "long", day: "2-digit", month: "2-digit" });
  return `${p.weekday}, ${p.day}/${p.month}, ${timeText(p, lang)} (${timeZoneLabel(zone, lang)})`;
};

// Ex.: pt "21h51 (horário de Brasília)", en "9:51 PM (São Paulo time)"
export const formatCallTime = (iso: string, lang: Lang, timeZone: string | null) => {
  const zone = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const p = dateParts(new Date(iso), lang, timeOptions(lang, zone));
  return `${timeText(p, lang)} (${timeZoneLabel(zone, lang)})`;
};
