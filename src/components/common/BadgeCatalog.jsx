import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import BadgeMedallion from "./BadgeMedallion";
import BadgeDetailModal from "./BadgeDetailModal";
import { getBadgeDefinition } from "../../constants/badges";
import { ACTIVE_BADGE_IDS } from "../../services/badgeService";
import "./BadgeGrid.css";

// "Insígnias para conquistar" (aba Insígnias da Comunidade): todas as
// insígnias ativas no mesmo visual da grade do Perfil (reaproveita as
// classes .badge-grid/.badge-card de BadgeGrid.css), sempre coloridas por
// ser o catálogo, com "X pessoas" embaixo do nome. Clicar abre o
// BadgeDetailModal sem pessoa, com o "como conquistar" e quantas pessoas já
// têm. Os números da regra (níveis/limite) vêm de constants/badges.js — a
// mesma fonte que o cálculo usa (badgeService.js). `holderCounts` vem de
// useCommunityBadges (mesmas pessoas do mural: aprovadas, sem contas de
// teste).
const BadgeCatalog = ({ holderCounts, loading }) => {
  const { t, i18n } = useTranslation("dashboard");
  const { t: tc } = useTranslation("constants");
  const [selectedId, setSelectedId] = useState(null);

  const formatLevels = (levels) =>
    new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(levels.map(String));

  const howTo = (badgeId) => {
    const { levels, threshold } = getBadgeDefinition(badgeId);
    return tc(`badges.${badgeId}.howTo`, {
      levels: levels ? formatLevels(levels) : "",
      threshold,
    });
  };

  const count = (badgeId) => holderCounts[badgeId] || 0;

  return (
    <div className="badge-catalog-section">
      <h2 className="badge-wall-title">{t("badgeCatalog.title")}</h2>

      <div className="badge-grid">
        {ACTIVE_BADGE_IDS.map((badgeId) => {
          const name = tc(`badges.${badgeId}.name`);
          return (
            <div
              key={badgeId}
              role="button"
              tabIndex={0}
              className="badge-card badge-card--achieved"
              aria-label={name}
              onClick={() => setSelectedId(badgeId)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setSelectedId(badgeId);
                }
              }}
            >
              <BadgeMedallion badgeId={badgeId} showPhoto={false} size={80} />
              <p className="badge-card-name">{name}</p>
              {!loading && (
                <p className="badge-card-progress">
                  {t("badgeCatalog.holdersShort", { count: count(badgeId) })}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <BadgeDetailModal
        achievement={selectedId ? { badgeId: selectedId } : null}
        descriptionText={selectedId ? howTo(selectedId) : null}
        footerText={
          selectedId && !loading ? t("badgeCatalog.holders", { count: count(selectedId) }) : null
        }
        onClose={() => setSelectedId(null)}
      />
    </div>
  );
};

export default BadgeCatalog;
