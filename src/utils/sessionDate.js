import { toLocalDateString } from "./calendar";

// =========================
// DATA SÓ-DIA DAS SESSÕES
// =========================
// sessions.date é timestamptz, mas o site só grava o dia ("AAAA-MM-DD"), que
// o Postgres guarda como meia-noite UTC desse dia. Ler esse valor com
// new Date() e mostrar no fuso local desloca o dia (no Brasil, 21h do dia
// anterior). Por isso a data de sessão é sempre tratada como "só o dia":
// pega a parte AAAA-MM-DD e formata em UTC, sem converter de fuso.

// Formato de data por idioma da tela: pt e es em dd/mm/aaaa, en no formato
// americano (mm/dd/aaaa).
const DATE_LOCALES = { pt: "pt-BR", en: "en-US", es: "es-ES" };

// "AAAA-MM-DD" do valor gravado ("2026-12-02T00:00:00+00:00" ou "2026-12-02")
export const sessionDay = (value) => (typeof value === "string" ? value.slice(0, 10) : "");

// Data da sessão para exibir, no formato do idioma da tela
export const formatSessionDate = (value, lang) => {
  const day = sessionDay(value);
  if (!day) return "";

  return new Intl.DateTimeFormat(DATE_LOCALES[lang] || DATE_LOCALES.pt, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
};

// "Hoje" no fuso de quem está usando, no formato do <input type="date">
export const todayLocal = () => toLocalDateString(new Date());
