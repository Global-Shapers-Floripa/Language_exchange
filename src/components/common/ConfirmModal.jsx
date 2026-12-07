import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
// Carrega o SweetAlert2 (e o CSS dele, injetado no import): o ícone
// animado abaixo reaproveita as classes swal2-icon do Swal.
import "../../utils/alerts";
import "./ConfirmModal.css";

// Modal de confirmação genérico para ações destrutivas/importantes —
// substitui o confirm() nativo do navegador em qualquer fluxo do projeto.
// Mesmo desenho dos alertas do Swal (ícone animado, título e texto
// centralizados). danger (padrão): botão vermelho + ícone de aviso; para
// uma confirmação comum (ex.: publicar evento) passe danger={false}.
const ConfirmModal = ({
  title,
  message,
  confirmText,
  cancelText,
  onConfirm,
  onClose,
  danger = true,
}) => {
  const { t } = useTranslation("dashboard");
  const [isConfirming, setIsConfirming] = useState(false);

  const effectiveConfirmText = confirmText || t("confirmModal.confirm");
  const effectiveCancelText = cancelText || t("confirmModal.cancel");

  const handleConfirm = async () => {
    setIsConfirming(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setIsConfirming(false);
    }
  };

  return (
    <div className="le-modal-overlay confirm-modal-overlay" onClick={onClose}>
      <div
        className="le-modal le-modal--confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-modal-title"
        aria-describedby="confirm-modal-text"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`swal2-icon ${danger ? "swal2-warning" : "swal2-question"} swal2-icon-show`}
          aria-hidden="true"
        >
          <div className="swal2-icon-content">{danger ? "!" : "?"}</div>
        </div>
        <div className="le-modal__header">
          <h2 id="confirm-modal-title" className="le-modal__title">{title}</h2>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-ghost--icon le-modal__close"
          onClick={onClose}
          disabled={isConfirming}
          aria-label={t("closeModal")}
        >
          <X size={20} />
        </button>
        <p id="confirm-modal-text" className="le-modal__text">{message}</p>
        <div className="le-modal__footer">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            disabled={isConfirming}
          >
            {effectiveCancelText}
          </button>
          <button
            type="button"
            className={danger ? "btn btn-danger--solid" : "btn btn-primary"}
            onClick={handleConfirm}
            disabled={isConfirming}
          >
            {isConfirming ? t("confirmModal.confirming") : effectiveConfirmText}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ConfirmModal;
