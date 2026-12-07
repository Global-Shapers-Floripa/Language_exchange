import { useSyncExternalStore } from "react";
import { isIos, isStandalone } from "../utils/push";

// =========================
// INSTALAR O APP (lógica única)
// =========================
// Usado pelo botão "Instalar app" do menu, pelo card do Início
// (InstallCard) e pela faixa de convite (InstallBanner).
//
// O Chrome/Edge (Android e computador) avisam que o app pode ser instalado
// pelo evento `beforeinstallprompt` — que dispara UMA vez, logo no
// carregamento, possivelmente antes de qualquer tela montar. Por isso ele é
// guardado aqui no nível do módulo (este arquivo é importado na carga do app
// via App.jsx) e os componentes só leem.
// No iPhone/iPad não existe esse evento: install() abre o passo a passo
// (InstallIosModal, montado uma vez só pelo InstallIosHost em App.jsx).

// "Já instalou" fica salvo: o evento `appinstalled` só dispara uma vez, e
// no Android o app instalado divide o localStorage com o Chrome.
const INSTALLED_KEY = "appInstalled";

const readInstalledFlag = () => {
  try {
    return localStorage.getItem(INSTALLED_KEY) === "true";
  } catch {
    return false;
  }
};

const writeInstalledFlag = (value) => {
  try {
    if (value) localStorage.setItem(INSTALLED_KEY, "true");
    else localStorage.removeItem(INSTALLED_KEY);
  } catch {
    // storage indisponível — ignora
  }
};

let deferredPrompt = null;
let installed = typeof window !== "undefined" && readInstalledFlag();
let iosStepsOpen = false;
const listeners = new Set();
const notify = () => listeners.forEach((listener) => listener());

if (typeof window !== "undefined") {
  // Aberto pelo ícone (standalone): com certeza está instalado
  if (isStandalone()) {
    installed = true;
    writeInstalledFlag(true);
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    // Impede o mini-aviso automático do navegador: a instalação sai dos nossos botões
    event.preventDefault();
    deferredPrompt = event;
    // O navegador só oferece instalar se o app NÃO está instalado: se a
    // marca ficou de uma instalação antiga (a pessoa desinstalou), apaga.
    if (installed && !isStandalone()) {
      installed = false;
      writeInstalledFlag(false);
    }
    notify();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    installed = true;
    writeInstalledFlag(true);
    notify();
  });
}

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const getIsInstalled = () => installed || isStandalone();

// "ios": qualquer navegador no iPhone/iPad (passo a passo manual)
// "prompt": navegador com instalação própria (Chrome, Edge… no Android/computador)
// "none": navegador sem instalação (ex.: Firefox no computador)
const getPlatform = () => {
  if (isIos()) return "ios";
  return deferredPrompt ? "prompt" : "none";
};

const getIosStepsOpen = () => iosStepsOpen;

export const closeIosSteps = () => {
  iosStepsOpen = false;
  notify();
};

// Celular/tablet (para a ordem entre convite de instalar e de notificação)
export const isMobileDevice = () =>
  isIos() || /android/i.test(navigator.userAgent);

// Mesma regra do hook, para quem precisa decidir fora de um componente
// (ex.: PushPromptHost)
export const canInstallNow = () => !getIsInstalled() && getPlatform() !== "none";

// Abre a instalação. Devolve "accepted", "dismissed" (prompt nativo),
// "ios-steps" (abriu o passo a passo) ou "unavailable".
const install = async () => {
  if (getPlatform() === "ios") {
    iosStepsOpen = true;
    notify();
    return "ios-steps";
  }
  if (!deferredPrompt) return "unavailable";

  const promptEvent = deferredPrompt;
  // O evento só pode ser usado uma vez
  deferredPrompt = null;
  notify();
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    // `appinstalled` também marca, mas ele pode demorar alguns segundos
    if (choice?.outcome === "accepted") {
      installed = true;
      writeInstalledFlag(true);
      notify();
    }
    return choice?.outcome || "dismissed";
  } catch (err) {
    console.error("Erro ao abrir a instalação do app:", err);
    return "unavailable";
  }
};

export const useInstallPrompt = () => {
  const isInstalled = useSyncExternalStore(subscribe, getIsInstalled);
  const platform = useSyncExternalStore(subscribe, getPlatform);
  const canInstall = !isInstalled && platform !== "none";

  return { canInstall, isInstalled, platform, install };
};

// Só para o InstallIosHost (App.jsx): o passo a passo do iPhone aberto por install()
export const useIosStepsOpen = () => useSyncExternalStore(subscribe, getIosStepsOpen);
