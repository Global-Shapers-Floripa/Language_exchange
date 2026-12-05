import React from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { COUNTRIES } from "../../constants/countries";
import { getFlagUrl } from "../../utils/countryFlag";
import "./FlagMapPreview.css";

// =========================
// PRÉVIA DO MAPA DE BANDEIRAS (fim da página Sessões)
// =========================
// Mesma ordenação da versão completa (Perfil): desbloqueados primeiro (mais
// sessões -> menos), depois bloqueados — só uma amostra, sem os ~67 países.
// Só decorativa: o detalhe e o clique ficam no Perfil.
// countryProgress vem de useCountryProgress (o mesmo das pílulas).
const PREVIEW_SIZE = 12;

const FlagMapPreview = ({ countryProgress, loading }) => {
  const { t } = useTranslation("dashboard");
  const { t: tc } = useTranslation("constants");

  const progressMap = new Map((countryProgress || []).map((c) => [c.code, c]));

  const unlocked = COUNTRIES.filter((c) => progressMap.has(c.code)).sort(
    (a, b) => progressMap.get(b.code).count - progressMap.get(a.code).count,
  );
  const locked = COUNTRIES.filter((c) => !progressMap.has(c.code));
  const preview = [...unlocked, ...locked].slice(0, PREVIEW_SIZE);

  return (
    <section className="flag-map-preview">
      <div className="flag-map-preview-header">
        <div className="flag-map-preview-heading">
          <h2>{t("dashboardPage.flagMap.title")}</h2>
          {!loading && (
            <span className="flag-map-preview-count">
              {t("dashboardPage.flagMap.count", {
                count: unlocked.length,
                total: COUNTRIES.length,
              })}
            </span>
          )}
        </div>
        <Link to="/profile?scrollTo=mapa-bandeiras">{t("dashboardPage.flagMap.viewAll")}</Link>
      </div>
      <div className="flag-map-preview-row">
        {loading ? (
          <p className="flag-map-preview-empty">{t("dashboardPage.flagMap.loading")}</p>
        ) : preview.length === 0 ? (
          <p className="flag-map-preview-empty">{t("dashboardPage.flagMap.empty")}</p>
        ) : (
          preview.map((country) => {
            const flagUrl = getFlagUrl(country.code);
            const isUnlocked = progressMap.has(country.code);
            return flagUrl ? (
              <img
                key={country.code}
                src={flagUrl}
                alt={tc(`countries.${country.code}`)}
                title={tc(`countries.${country.code}`)}
                className={`flag-map-preview-flag${isUnlocked ? "" : " flag-map-preview-flag--locked"}`}
              />
            ) : null;
          })
        )}
      </div>
    </section>
  );
};

export default FlagMapPreview;
