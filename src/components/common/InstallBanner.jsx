import React, { useEffect, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Smartphone, X } from "lucide-react";
import { useInstallPrompt } from "../../hooks/useInstallPrompt";
import {
  canShowInstallInvite,
  isLoggedAreaReady,
  markInstallInviteNotNow,
  markInstallInviteShown,
  subscribeLoggedAreaReady,
} from "../../utils/installInvite";
import "./PushPrompt.css";

// =========================
// FAIXA "INSTALE O APP" (montada uma vez em App.jsx)
// =========================
// Aparece ~3 s depois de abrir a área logada, só com o app NÃO instalado e
// num navegador que instala (Chrome/Edge… ou iPhone/iPad). Frequência em
// utils/installInvite.js. Fica em App.jsx (e não no DashboardLayout, que
// cada página monta de novo) para não sumir ao trocar de página.

const LOGGED_AREA_PATHS = [
  "/dashboard",
  "/messages",
  "/partners",
  "/sessions",
  "/comunidade",
  "/resources",
  "/profile",
  "/help",
  "/admin",
];

const isLoggedAreaPath = (path) =>
  LOGGED_AREA_PATHS.some((base) => path === base || path.startsWith(`${base}/`));

// Conversa aberta em Mensagens: a faixa atrapalharia o campo de digitar
const isChatOpenPath = (path) => /^\/messages\/[^/]+/.test(path);

// Qualquer modal aberto (nossos modais têm aria-modal; os alertas são Swal)
const isModalOpen = () =>
  Boolean(document.querySelector('[aria-modal="true"], .swal2-container'));

const SHOW_DELAY_MS = 3000;
const CHECK_EVERY_MS = 1000;

const InstallBannerHost = () => {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { canInstall, install } = useInstallPrompt();
  const ready = useSyncExternalStore(subscribeLoggedAreaReady, isLoggedAreaReady);

  // "waiting" (ainda não apareceu) → "visible" → "done" (fechou/instalou)
  const [phase, setPhase] = useState("waiting");
  const [modalOpen, setModalOpen] = useState(false);

  const allowedHere = isLoggedAreaPath(pathname) && !isChatOpenPath(pathname);

  // =========================
  // QUANDO APARECER
  // =========================
  useEffect(() => {
    if (phase !== "waiting" || !ready || !canInstall || !allowedHere) return;
    if (!canShowInstallInvite()) return;

    let interval = null;
    // Com modal aberto, espera ele fechar
    const tryShow = () => {
      if (isModalOpen()) return false;
      markInstallInviteShown();
      setPhase("visible");
      return true;
    };
    const timer = setTimeout(() => {
      if (!tryShow()) {
        interval = setInterval(() => {
          if (tryShow()) clearInterval(interval);
        }, CHECK_EVERY_MS);
      }
    }, SHOW_DELAY_MS);

    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [phase, ready, canInstall, allowedHere]);

  // Visível: se um modal abrir por cima, a faixa se esconde até ele fechar
  useEffect(() => {
    if (phase !== "visible") return;
    const interval = setInterval(() => setModalOpen(isModalOpen()), CHECK_EVERY_MS);
    return () => clearInterval(interval);
  }, [phase]);

  if (phase !== "visible" || !canInstall || !allowedHere || modalOpen) return null;

  // =========================
  // AÇÕES
  // =========================
  const handleNotNow = () => {
    markInstallInviteNotNow();
    setPhase("done");
  };

  const handleInstall = async () => {
    setPhase("done");
    const result = await install();
    // Fechou a janela de instalação do navegador sem instalar = "Agora não"
    if (result === "dismissed") markInstallInviteNotNow();
  };

  return (
    <aside className="install-banner" aria-labelledby="install-banner-text">
      <span className="install-banner__icon">
        <Smartphone size={22} aria-hidden="true" />
      </span>
      <p id="install-banner-text" className="install-banner__text">
        {t("install.banner.text")}
      </p>
      <button
        type="button"
        className="btn btn-ghost btn-ghost--icon install-banner__close"
        onClick={handleNotNow}
        aria-label={t("close")}
      >
        <X size={18} aria-hidden="true" />
      </button>
      <div className="install-banner__actions">
        <button type="button" className="btn btn-ghost" onClick={handleNotNow}>
          {t("install.banner.notNow")}
        </button>
        <button type="button" className="btn btn-primary" onClick={handleInstall}>
          {t("install.banner.install")}
        </button>
      </div>
    </aside>
  );
};

export default InstallBannerHost;
