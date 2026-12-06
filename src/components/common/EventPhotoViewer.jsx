import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import Swal from "sweetalert2";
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
      Swal.fire({
        icon: "error",
        titleText: t("communityPage.events.errors.title"),
        text: t("communityPage.events.errors.download"),
        confirmButtonColor: "#FF8400",
      });
    } finally {
      setDownloading(false);
    }
  };

  return createPortal(
    <div className="csm-image-modal-overlay" onClick={onClose}>
      <div className="csm-image-modal" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="btn btn-ghost--icon csm-image-modal-close"
          onClick={onClose}
          aria-label={t("communityPage.events.close")}
        >
          <X size={22} />
        </button>
        <img src={url} alt={event.title} />
        <div className="event-photo-viewer-actions">
          <button type="button" className="event-btn event-btn--attend" onClick={handleDownload} disabled={downloading}>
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
