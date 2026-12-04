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
    <div className="badge-detail-modal-overlay" onClick={onClose}>
      <div
        className="badge-detail-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="btn btn-ghost--icon badge-detail-modal-close"
          onClick={onClose}
        >
          <X size={22} />
        </button>

        <BadgeMedallion
          badgeId={achievement.badgeId}
          photoUrl={achievement.photoUrl}
          personId={achievement.profileId}
          personName={achievement.name}
          size={100}
          showPhoto={hasPerson}
        />

        <h3 className="badge-detail-modal-name">{badgeName}</h3>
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
