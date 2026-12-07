import React from "react";
import { useTranslation } from "react-i18next";
import { Share, SquarePlus, Smartphone, X } from "lucide-react";
import "./PushPrompt.css";

// Passo a passo de instalação no iPhone/iPad (o Safari não tem botão de
// instalar que o site possa chamar). Aberto pelo botão "Instalar app" e
// pelo convite de notificações quando o app ainda não está instalado.
const InstallIosModal = ({ onClose }) => {
  const { t } = useTranslation();

  const steps = [
    { icon: <Share size={18} />, text: t("install.step1") },
    { icon: <SquarePlus size={18} />, text: t("install.step2") },
    { icon: <Smartphone size={18} />, text: t("install.step3") },
  ];

  return (
    <div className="le-modal-overlay push-modal-overlay" onClick={onClose}>
      <div
        className="le-modal install-ios-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-ios-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="btn btn-ghost btn-ghost--icon le-modal__close"
          onClick={onClose}
          aria-label={t("close")}
        >
          <X size={18} aria-hidden="true" />
        </button>
        <div className="le-modal__header">
          <h2 id="install-ios-modal-title" className="le-modal__title">
            {t("install.iosTitle")}
          </h2>
        </div>
        <ol className="install-steps">
          {steps.map((step, index) => (
            <li key={index}>
              <span className="install-step-icon">{step.icon}</span>
              <span>{step.text}</span>
            </li>
          ))}
        </ol>
        <div className="le-modal__footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {t("install.gotIt")}
          </button>
        </div>
      </div>
    </div>
  );
};

export default InstallIosModal;
