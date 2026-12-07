import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { BellRing, X } from "lucide-react";
import { usePushNotifications } from "../../hooks/usePushNotifications";
import { dismissPushPrompt, isPushPromptDismissed } from "../../utils/push";
import InstallIosModal from "./InstallIosModal";
import "./PushPrompt.css";

// Cartão "Não perca nenhuma call" no Início, logo abaixo do quadro "O que
// precisa de você". Só aparece para quem pode ativar e ainda não ativou;
// some ao ativar ou ao fechar no × (mesma regra de 30 dias do convite).
const PushCard = () => {
  const { t } = useTranslation();
  const { status, busy, enable } = usePushNotifications();
  const [dismissed, setDismissed] = useState(isPushPromptDismissed);
  const [showInstallSteps, setShowInstallSteps] = useState(false);

  if (dismissed || (status !== "available" && status !== "ios-needs-install")) return null;

  const handleDismiss = () => {
    dismissPushPrompt();
    setDismissed(true);
  };

  return (
    <div className="push-card">
      <span className="push-card-icon">
        <BellRing size={22} />
      </span>
      <div className="push-card-body">
        <h3>{t("push.cardTitle")}</h3>
        <p>{status === "ios-needs-install" ? t("push.iosInstallFirst") : t("push.text")}</p>
      </div>
      {status === "ios-needs-install" ? (
        <button type="button" className="btn btn-primary" onClick={() => setShowInstallSteps(true)}>
          {t("install.button")}
        </button>
      ) : (
        <button type="button" className="btn btn-primary" onClick={enable} disabled={busy}>
          {t("push.enable")}
        </button>
      )}
      <button
        type="button"
        className="btn btn-ghost btn-ghost--icon push-card-close"
        onClick={handleDismiss}
        aria-label={t("push.close")}
        title={t("push.close")}
      >
        <X size={18} />
      </button>

      {showInstallSteps && <InstallIosModal onClose={() => setShowInstallSteps(false)} />}
    </div>
  );
};

export default PushCard;
