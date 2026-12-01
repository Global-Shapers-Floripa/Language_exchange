import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { usePushNotifications } from "../../hooks/usePushNotifications";
import InstallIosModal from "./InstallIosModal";
import "./PushPrompt.css";

// Chave "Notificações neste aparelho" do Perfil. Vale só para o aparelho/
// navegador atual: desligar apaga a inscrição DESTE aparelho; os outros
// continuam recebendo.
const PushSetting = () => {
  const { t } = useTranslation();
  const { status, busy, enable, disable } = usePushNotifications();
  const [showInstallSteps, setShowInstallSteps] = useState(false);

  // Ainda verificando: não mostra nada, para não piscar
  if (status === null) return null;

  const renderControl = () => {
    if (status === "denied") {
      return <p className="push-setting-message">{t("push.blocked")}</p>;
    }
    if (status === "unsupported") {
      return <p className="push-setting-message">{t("push.unsupported")}</p>;
    }
    if (status === "ios-needs-install") {
      return (
        <>
          <p className="push-setting-message">{t("push.iosInstallFirst")}</p>
          <button type="button" className="btn push-btn-primary" onClick={() => setShowInstallSteps(true)}>
            {t("install.button")}
          </button>
        </>
      );
    }

    return (
      <label className="push-switch">
        <input
          type="checkbox"
          role="switch"
          checked={status === "enabled"}
          disabled={busy}
          onChange={(e) => (e.target.checked ? enable() : disable())}
          aria-label={t("push.profileLabel")}
        />
        <span className="push-switch-track" />
      </label>
    );
  };

  const hasSwitch = status === "enabled" || status === "available";

  return (
    <div className="card card--profile push-setting-card">
      {hasSwitch ? (
        <div className="push-setting-row">
          <span className="push-setting-label">{t("push.profileLabel")}</span>
          {renderControl()}
        </div>
      ) : (
        <>
          <h2 className="section-title">{t("push.profileLabel")}</h2>
          {renderControl()}
        </>
      )}

      {showInstallSteps && <InstallIosModal onClose={() => setShowInstallSteps(false)} />}
    </div>
  );
};

export default PushSetting;
