import React, { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import BadgeMedallion from "./BadgeMedallion";
import "./BadgeDetailModal.css";

// Modal pequeno de detalhe de um badge — aberto ao clicar numa medalha,
// tanto na grade do próprio perfil (BadgeGrid) quanto no mural da
// Comunidade (BadgeWall). Recebe o mesmo formato de `achievement` usado
// pelo mural ({ profileId, name, photoUrl, badgeId, level }); no perfil,
// quem chama monta esse objeto a partir dos dados da própria conta.
// 'progressText' (opcional, ex: "3 de 5 sessões") só vem da grade do
// perfil — o mural só mostra badges já conquistados.
//
// Catálogo ("Insígnias para conquistar", BadgeCatalog): `achievement` vem
// sem pessoa (sem profileId) → só o ícone, sem foto nem nome de pessoa;
// `descriptionText` troca a descrição padrão pelo "como conquistar" e
// `footerText` mostra "X pessoas já conquistaram".
const BadgeDetailModal = ({ achievement, progressText, descriptionText, footerText, onClose }) => {
  const { t } = useTranslation("constants");
  const isOpen = Boolean(achievement);

  // Esc fecha
  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!achievement) return null;

  const hasPerson = Boolean(achievement.profileId);
  const badgeName = t(`badges.${achievement.badgeId}.name`);
  const description = descriptionText || t(`badges.${achievement.badgeId}.description`);

  return (
    <div className="le-modal-overlay badge-detail-modal-overlay" onClick={onClose}>
      <div
        className="le-modal le-modal--confirm badge-detail-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="badge-detail-modal-name"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="btn btn-ghost btn-ghost--icon le-modal__close"
          onClick={onClose}
          aria-label={t("close", { ns: "common" })}
        >
          <X size={18} aria-hidden="true" />
        </button>

        <BadgeMedallion
          badgeId={achievement.badgeId}
          photoUrl={achievement.photoUrl}
          personId={achievement.profileId}
          personName={achievement.name}
          size={100}
          showPhoto={hasPerson}
        />

        <h2 id="badge-detail-modal-name" className="le-modal__title badge-detail-modal-name">{badgeName}</h2>
        {hasPerson && <p className="badge-detail-modal-person">{achievement.name}</p>}
        <p className="badge-detail-modal-description">{description}</p>
        {progressText && (
          <p className="badge-detail-modal-progress">{progressText}</p>
        )}
        {footerText && <p className="badge-detail-modal-footer">{footerText}</p>}
      </div>
    </div>
  );
};

export default BadgeDetailModal;
