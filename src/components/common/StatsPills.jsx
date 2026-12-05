import React from "react";
import { useTranslation } from "react-i18next";
import { Share2, ImageUp, Clock, Globe } from "lucide-react";
import { useCountryProgress } from "../../hooks/useCountryProgress";
import { getFlagUrl } from "../../utils/countryFlag";
import "./StatsPills.css";

// =========================
// NÚMEROS COMPACTOS (topo de Sessões e de Conexões)
// =========================
// Os números que ficavam no Início, numa linha de mini-cards baixos. Mesmos
// cálculos de antes: sessões/horas/países = sessões que EU registrei
// (useCountryProgress, user_id = eu); conexões = pedidos aceitos nas duas
// direções. 0 aparece normalmente.

// Bandeiras visíveis no card de países; o resto vira "+N"
const MAX_FLAGS = 6;

const formatPracticedTime = (totalMinutes) => {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}h`;
};

// items: [{ key, label, value, icon (componente do lucide), extra? }]
const StatsPills = ({ items, loading = false }) => (
  <div className="stats-pills">
    {items.map(({ key, label, value, icon, extra }) => (
      <div key={key} className="stats-pill">
        {React.createElement(icon, { size: 18, className: "stats-pill-icon", "aria-hidden": true })}
        <span className="stats-pill-value">{loading ? "…" : value}</span>
        <span className="stats-pill-label">{label}</span>
        {!loading && extra}
      </div>
    ))}
  </div>
);

// Sessões registradas · Horas praticadas · Países alcançados (com bandeiras)
export const SessionStatsPills = ({ reloadKey = 0 }) => {
  const { t } = useTranslation("dashboard");
  const { t: tc } = useTranslation("constants");
  const { countries, sessionsCount, totalMinutes, loading } = useCountryProgress(reloadKey);

  const codes = countries.map((country) => country.code);
  const visibleFlags = codes.slice(0, MAX_FLAGS);
  const hiddenFlags = codes.length - visibleFlags.length;

  const flags =
    codes.length > 0 ? (
      <span className="stats-pill-flags">
        {visibleFlags.map((code) => {
          const flagUrl = getFlagUrl(code);
          return flagUrl ? (
            <img
              key={code}
              src={flagUrl}
              alt={tc(`countries.${code}`)}
              title={tc(`countries.${code}`)}
              className="stats-pill-flag"
            />
          ) : null;
        })}
        {hiddenFlags > 0 && <span className="stats-pill-more">+{hiddenFlags}</span>}
      </span>
    ) : null;

  return (
    <StatsPills
      loading={loading}
      items={[
        {
          key: "sessions",
          label: t("dashboardPage.stats.sessionsLogged"),
          value: sessionsCount,
          icon: ImageUp,
        },
        {
          key: "hours",
          label: t("dashboardPage.stats.hoursPracticed"),
          value: formatPracticedTime(totalMinutes),
          icon: Clock,
        },
        {
          key: "countries",
          label: t("dashboardPage.stats.countriesReached"),
          value: codes.length,
          icon: Globe,
          extra: flags,
        },
      ]}
    />
  );
};

// Conexões (o número vem de quem já tem a lista: Parceiros.jsx)
export const ConnectionStatsPills = ({ count, loading }) => {
  const { t } = useTranslation("dashboard");
  return (
    <StatsPills
      loading={loading}
      items={[
        {
          key: "connections",
          label: t("dashboardPage.stats.connections"),
          value: count,
          icon: Share2,
        },
      ]}
    />
  );
};
