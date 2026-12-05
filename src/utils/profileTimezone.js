import { supabase } from "../services/supabaseClient";
import { getBrowserTimeZone } from "./calendar";
import { timeZoneLabel } from "./timeZoneName";

// =========================
// FUSO DO PERFIL (profiles.timezone)
// =========================
// Migration 20261219120000_profile_get_to_know.sql. Guardado como nome IANA
// (ex.: "America/Sao_Paulo"). O site preenche com o fuso do aparelho quando
// está vazio (DashboardLayout) e a pessoa pode trocar em Editar perfil.
// Mesmo formato do CHECK do banco; Intl confere se o fuso existe de verdade.
const TIMEZONE_FORMAT = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/;

export const isValidTimeZone = (timeZone) => {
  if (!timeZone || timeZone.length > 64 || !TIMEZONE_FORMAT.test(timeZone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
};

// Trava por pessoa (várias páginas montam o DashboardLayout seguidas)
let timezoneSyncedFor = null;

// Best-effort, nunca lança erro. Só grava se o perfil ainda não tem fuso:
// depois disso quem manda é a escolha da pessoa no perfil.
export const saveTimezoneIfMissing = async (userId) => {
  if (!userId || timezoneSyncedFor === userId) return;
  timezoneSyncedFor = userId;

  const timeZone = getBrowserTimeZone();
  if (!isValidTimeZone(timeZone)) return;

  try {
    const { error } = await supabase
      .from("profiles")
      .update({ timezone: timeZone })
      .eq("id", userId)
      .is("timezone", null)
      .select("id");
    if (error) throw error;
  } catch (err) {
    console.error("Erro ao salvar o fuso do perfil:", err);
  }
};

// =========================
// DIFERENÇA DE HORÁRIO
// =========================
// Minutos à frente de UTC naquele fuso, no instante dado (horário de verão
// incluso).
const offsetMinutes = (timeZone, date) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date);
  const get = (type) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  const base = new Date(date);
  base.setSeconds(0, 0);
  return Math.round((asUtc - base.getTime()) / 60000);
};

// "4h", "3h30"
const formatDiff = (minutes) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}min`;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, "0")}`;
};

// Fuso da outra pessoa comparado ao do aparelho de quem está vendo.
// null = sem fuso válido (a linha não aparece).
// { same: true } ou { same: false, ahead, time, diff }.
export const describeTimeDifference = (theirTimeZone, locale, now = new Date()) => {
  if (!isValidTimeZone(theirTimeZone)) return null;
  const myTimeZone = getBrowserTimeZone();
  if (!isValidTimeZone(myTimeZone)) return null;

  try {
    const delta = offsetMinutes(theirTimeZone, now) - offsetMinutes(myTimeZone, now);
    if (delta === 0) return { same: true };

    const time = new Intl.DateTimeFormat(locale, {
      timeZone: theirTimeZone,
      hour: "numeric",
      minute: "2-digit",
    }).format(now);

    return { same: false, ahead: delta > 0, time, diff: formatDiff(Math.abs(delta)) };
  } catch {
    return null;
  }
};

// =========================
// LISTA PARA O PERFIL
// =========================
// Todos os fusos que o navegador conhece, com o nome amigável no idioma da
// tela (mesmo texto das calls). Fuso salvo fora da lista entra também.
export const getTimeZoneOptions = (locale, current) => {
  let zones = [];
  try {
    zones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  } catch {
    zones = [];
  }
  const all = new Set(zones);
  all.add("UTC");
  const browser = getBrowserTimeZone();
  if (isValidTimeZone(browser)) all.add(browser);
  if (isValidTimeZone(current)) all.add(current);

  return [...all]
    .map((code) => {
      const label = timeZoneLabel(code, locale);
      const city = (code.split("/").pop() || code).replace(/_/g, " ");
      // O id ajuda a distinguir rótulos genéricos iguais (ex.: vários
      // "horário do Brasil") e deixa buscar pela cidade
      return { code, name: label.toLowerCase().includes(city.toLowerCase()) ? label : `${label} (${code.replace(/_/g, " ")})` };
    })
    .sort((a, b) => a.name.localeCompare(b.name, locale));
};
