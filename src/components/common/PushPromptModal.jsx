import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BellRing, X } from "lucide-react";
import { usePushNotifications } from "../../hooks/usePushNotifications";
import { dismissPushPrompt, isPushPromptDismissed, PUSH_INVITE_EVENT } from "../../utils/push";
import InstallIosModal from "./InstallIosModal";
import { canInstallNow, isMobileDevice } from "../../hooks/useInstallPrompt";
import {
  isInstallInviteRetired,
  markPushPromptShownThisSession,
  wasInstallInviteShownThisSession,
} from "../../utils/installInvite";
import "./PushPrompt.css";

// =========================
// MODAL
// =========================
// Convite suave para ativar as notificações. O pedido de permissão do
// navegador só acontece no clique em "Ativar".
const PushPromptModal = ({ status, busy, onEnable, onClose }) => {
  const { t } = useTranslation();
  const [showInstallSteps, setShowInstallSteps] = useState(false);

  if (showInstallSteps) {
    return <InstallIosModal onClose={onClose} />;
  }

  const handleNotNow = () => {
    dismissPushPrompt();
    onClose();
  };

  return (
    <div className="push-modal-overlay" onClick={handleNotNow}>
      <div
        className="card push-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="push-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="btn btn-ghost btn-ghost--icon push-modal-close"
          onClick={handleNotNow}
          aria-label={t("push.close")}
        >
          <X size={18} aria-hidden="true" />
        </button>
        <span className="push-modal-icon">
          <BellRing size={22} />
        </span>
        <h2 id="push-modal-title">{t("push.modalTitle")}</h2>
        <p>{status === "ios-needs-install" ? t("push.iosInstallFirst") : t("push.text")}</p>
        <div className="push-modal-actions">
          <button type="button" className="btn btn-secondary" onClick={handleNotNow} disabled={busy}>
            {t("push.notNow")}
          </button>
          {status === "ios-needs-install" ? (
            <button type="button" className="btn btn-primary" onClick={() => setShowInstallSteps(true)}>
              {t("install.button")}
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={onEnable} disabled={busy}>
              {t("push.enable")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

// =========================
// HOST (montado uma vez em App.jsx)
// =========================
// Escuta o evento de requestPushInvite() (disparado depois de enviar um
// pedido de conexão ou convite de call) e só abre o modal se der para
// ativar, a pessoa ainda não ativou e não disse "Agora não" nos últimos 30
// dias. Ordem com a faixa "Instale o app" (InstallBanner):
// - se a faixa apareceu nesta sessão, este convite não aparece;
// - no celular sem o app instalado, o convite de instalar tem prioridade —
//   este só volta depois de instalar (ou se a pessoa recusou a faixa 3 vezes).
const PushPromptHost = () => {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const handleInvite = () => {
      if (isPushPromptDismissed()) return;
      if (wasInstallInviteShownThisSession()) return;
      if (isMobileDevice() && canInstallNow() && !isInstallInviteRetired()) return;
      setOpen(true);
    };
    window.addEventListener(PUSH_INVITE_EVENT, handleInvite);
    return () => window.removeEventListener(PUSH_INVITE_EVENT, handleInvite);
  }, []);

  if (!open) return null;
  return <PushPromptGate onClose={close} />;
};

// Separado do host para o status ser verificado só quando o convite é
// pedido (usePushNotifications consulta o service worker ao montar).
const PushPromptGate = ({ onClose }) => {
  const { status, busy, enable } = usePushNotifications();
  const canOffer = status === "available" || status === "ios-needs-install";

  // Já ativado/bloqueado/sem suporte: fecha sem mostrar nada (status null =
  // ainda verificando, espera).
  useEffect(() => {
    if (status !== null && !canOffer) onClose();
  }, [status, canOffer, onClose]);

  // Apareceu: a faixa "Instale o app" não aparece mais nesta sessão
  useEffect(() => {
    if (canOffer) markPushPromptShownThisSession();
  }, [canOffer]);

  if (!canOffer) return null;

  const handleEnable = async () => {
    await enable();
    onClose();
  };

  return <PushPromptModal status={status} busy={busy} onEnable={handleEnable} onClose={onClose} />;
};

export default PushPromptHost;
