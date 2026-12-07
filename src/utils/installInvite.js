// =========================
// FAIXA "INSTALE O APP" (frequência)
// =========================
// Regras (InstallBanner):
// - no máximo 1 vez a cada 7 dias;
// - depois de 3 "Agora não", não aparece mais;
// - se apareceu nesta sessão (aba), o convite de notificações
//   (PushPromptModal) não aparece — e vice-versa.
// try/catch porque o storage pode estar bloqueado (aba anônima): aí a
// faixa só segue as regras da sessão atual.
const INVITE_KEY = "installInvite"; // localStorage: { lastShownAt, notNowCount }
const INSTALL_SHOWN_SESSION_KEY = "installInviteShownThisSession"; // sessionStorage
const PUSH_SHOWN_SESSION_KEY = "pushPromptShownThisSession"; // sessionStorage

const INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_NOT_NOW = 3;

const readInvite = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(INVITE_KEY) || "{}");
    return {
      lastShownAt: Number(saved.lastShownAt) || 0,
      notNowCount: Number(saved.notNowCount) || 0,
    };
  } catch {
    return { lastShownAt: 0, notNowCount: 0 };
  }
};

const writeInvite = (invite) => {
  try {
    localStorage.setItem(INVITE_KEY, JSON.stringify(invite));
  } catch {
    // storage indisponível — ignora
  }
};

const readSessionFlag = (key) => {
  try {
    return sessionStorage.getItem(key) === "true";
  } catch {
    return false;
  }
};

const setSessionFlag = (key) => {
  try {
    sessionStorage.setItem(key, "true");
  } catch {
    // storage indisponível — ignora
  }
};

// Já disse "Agora não" 3 vezes: a faixa não volta mais
export const isInstallInviteRetired = () => readInvite().notNowCount >= MAX_NOT_NOW;

// Pode mostrar agora (sem contar instalação/suporte, que vêm do useInstallPrompt)
export const canShowInstallInvite = () => {
  const { lastShownAt, notNowCount } = readInvite();
  if (notNowCount >= MAX_NOT_NOW) return false;
  if (readSessionFlag(PUSH_SHOWN_SESSION_KEY)) return false;
  return Date.now() - lastShownAt >= INTERVAL_MS;
};

export const markInstallInviteShown = () => {
  writeInvite({ ...readInvite(), lastShownAt: Date.now() });
  setSessionFlag(INSTALL_SHOWN_SESSION_KEY);
};

export const markInstallInviteNotNow = () => {
  const invite = readInvite();
  writeInvite({ ...invite, notNowCount: invite.notNowCount + 1 });
};

export const wasInstallInviteShownThisSession = () =>
  readSessionFlag(INSTALL_SHOWN_SESSION_KEY);

export const markPushPromptShownThisSession = () => setSessionFlag(PUSH_SHOWN_SESSION_KEY);

// =========================
// ÁREA LOGADA PRONTA
// =========================
// O DashboardLayout avisa quando confirmou que a pessoa está logada e
// aprovada — só então a faixa (montada em App.jsx) pode contar os 3 segundos.
let loggedAreaReady = false;
const listeners = new Set();

export const markLoggedAreaReady = () => {
  if (loggedAreaReady) return;
  loggedAreaReady = true;
  listeners.forEach((listener) => listener());
};

export const subscribeLoggedAreaReady = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const isLoggedAreaReady = () => loggedAreaReady;
