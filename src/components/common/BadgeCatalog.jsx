import React from "react";
import { useTranslation } from "react-i18next";
import BadgeMedallion from "./BadgeMedallion";
import { getBadgeDefinition } from "../../constants/badges";
import { ACTIVE_BADGE_IDS } from "../../services/badgeService";
import "./BadgeCatalog.css";

// "Insígnias para conquistar" (aba Insígnias da Comunidade): todas as
// insígnias ativas, com o mesmo medalhão do mural (só o ícone), o nome, como
// conquistar e quantas pessoas já têm. Os números da frase (níveis/limite)
// vêm de constants/badges.js — a mesma fonte que o cálculo usa
// (badgeService.js) —, então mudar um nível lá já muda o texto aqui.
// `holderCounts` vem de useCommunityBadges (mesmas pessoas do mural:
// aprovadas, sem contas de teste).
const BadgeCatalog = ({ holderCounts, loading }) => {
  const { t, i18n } = useTranslation("dashboard");
  const { t: tc } = useTranslation("constants");

  const formatLevels = (levels) =>
    new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(levels.map(String));

  return (
    <div className="badge-catalog-section">
      <h2 className="badge-wall-title">{t("badgeCatalog.title")}</h2>

      <ul className="badge-catalog-grid">
        {ACTIVE_BADGE_IDS.map((badgeId) => {
          const { levels, threshold } = getBadgeDefinition(badgeId);
          return (
            <li key={badgeId} className="badge-catalog-card">
              <BadgeMedallion badgeId={badgeId} size={44} showPhoto={false} />
              <div className="badge-catalog-text">
                <p className="badge-catalog-name">{tc(`badges.${badgeId}.name`)}</p>
                <p className="badge-catalog-howto">
                  {tc(`badges.${badgeId}.howTo`, {
                    levels: levels ? formatLevels(levels) : "",
                    threshold,
                  })}
                </p>
                {!loading && (
                  <p className="badge-catalog-holders">
                    {t("badgeCatalog.holders", { count: holderCounts[badgeId] || 0 })}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default BadgeCatalog;
