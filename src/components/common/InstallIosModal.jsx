import React from "react";
import { useTranslation } from "react-i18next";
import { Share, SquarePlus, Smartphone } from "lucide-react";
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
    <div className="push-modal-overlay" onClick={onClose}>
      <div className="card push-modal" onClick={(e) => e.stopPropagation()}>
        <h2>{t("install.iosTitle")}</h2>
        <ol className="install-steps">
          {steps.map((step, index) => (
            <li key={index}>
              <span className="install-step-icon">{step.icon}</span>
              <span>{step.text}</span>
            </li>
          ))}
        </ol>
        <div className="push-modal-actions">
          <button type="button" className="btn push-btn-primary" onClick={onClose}>
            {t("install.gotIt")}
          </button>
        </div>
      </div>
    </div>
  );
};

export default InstallIosModal;
