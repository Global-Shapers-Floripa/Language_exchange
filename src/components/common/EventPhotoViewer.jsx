import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { notifyError } from "../../utils/alerts";
import { Download, X } from "lucide-react";
import { buildEventPhotoFileName, downloadEventPhoto } from "../../utils/events";
// Mesmo visual da foto ampliada das sessões (CommunitySessionModal)
import "./CommunitySessionModal.css";
import "./EventDetailsModal.css";

// Imagem do evento em tela cheia + "Baixar foto" (arquivo original do
// bucket, com nome evento-<título>-<data>.jpg). Fecha no X, no Esc e
// clicando fora.
const EventPhotoViewer = ({ url, event, onClose }) => {
  const { t } = useTranslation("dashboard");
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    // Captura: o Esc fecha só a foto, não o modal de detalhes embaixo
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose]);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await downloadEventPhoto(url, buildEventPhotoFileName(event));
    } catch (err) {
      console.error("Erro ao baixar a foto do evento:", err);
      notifyError(t("communityPage.events.errors.title"), t("communityPage.events.errors.download"));
    } finally {
      setDownloading(false);
    }
  };

  return createPortal(
    <div className="le-modal-overlay csm-image-modal-overlay" onClick={onClose}>
      <div
        className="le-modal le-modal--photo"
        role="dialog"
        aria-modal="true"
        aria-label={event.title}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="btn btn-ghost btn-ghost--icon le-modal__close"
          onClick={onClose}
          aria-label={t("communityPage.events.close")}
        >
          <X size={18} aria-hidden="true" />
        </button>
        <img src={url} alt={event.title} className="le-modal__photo" />
        <div className="le-modal__footer">
          <button type="button" className="btn btn-primary" onClick={handleDownload} disabled={downloading}>
            <Download size={18} aria-hidden="true" />
            {downloading ? t("communityPage.events.downloading") : t("communityPage.events.downloadPhoto")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default EventPhotoViewer;
