import { useSyncExternalStore } from "react";
import { isIos, isStandalone } from "../utils/push";

// Botão "Instalar app". O Chrome/Edge (Android e computador) avisam que o
// app pode ser instalado pelo evento `beforeinstallprompt` — que dispara
// UMA vez, logo no carregamento, possivelmente antes de qualquer tela
// montar. Por isso ele é guardado aqui no nível do módulo (este arquivo é
// importado na carga do app via DashboardLayout) e os componentes só leem.
// No iPhone/iPad não existe esse evento: o botão abre um passo a passo.

let deferredPrompt = null;
let installed = false;
const listeners = new Set();
const notify = () => listeners.forEach((listener) => listener());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    // Impede o mini-aviso automático do navegador: a instalação sai do nosso botão
    event.preventDefault();
    deferredPrompt = event;
    notify();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    installed = true;
    notify();
  });
}

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// Retorna "ios" (abre o passo a passo), "prompt" (instalação do navegador)
// ou null (já instalado, ou navegador que não oferece instalação: esconde).
const getSnapshot = () => {
  if (installed || isStandalone()) return null;
  if (isIos()) return "ios";
  return deferredPrompt ? "prompt" : null;
};

export const useInstallPrompt = () => {
  const installMode = useSyncExternalStore(subscribe, getSnapshot);

  const promptInstall = async () => {
    if (!deferredPrompt) return;
    const promptEvent = deferredPrompt;
    // O evento só pode ser usado uma vez
    deferredPrompt = null;
    notify();
    await promptEvent.prompt();
  };

  return { installMode, promptInstall };
};
