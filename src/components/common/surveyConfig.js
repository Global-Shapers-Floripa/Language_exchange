// =========================
// PESQUISA DE SATISFAÇÃO
// =========================
// Config compartilhada entre SurveyPopup e SurveyBanner. As chaves de storage
// levam um sufixo de versão: numa pesquisa futura, basta trocar o sufixo
// (e o link) para que todo mundo volte a ver os avisos.
export const SURVEY_LINK = "https://forms.gle/Pi4v3qvDdFzDbsGp9";

const SURVEY_VERSION = "survey_satisfacao_2026";

export const SURVEY_STORAGE_KEYS = {
  // localStorage: respondeu — some pop-up e banner de vez
  answered: `${SURVEY_VERSION}_answered`,
  // localStorage: "Não mostrar mais" — só o pop-up some de vez
  popupDismissed: `${SURVEY_VERSION}_popup_dismissed`,
  // sessionStorage: "Agora não"/X/Esc/clique fora — volta no próximo acesso
  popupClosed: `${SURVEY_VERSION}_popup_closed`,
  // sessionStorage: X do banner — volta no próximo acesso
  bannerClosed: `${SURVEY_VERSION}_banner_closed`,
};

// =========================
// HELPERS DE STORAGE
// =========================
// try/catch porque o storage pode estar bloqueado (ex.: aba anônima com
// cookies bloqueados) — nesse caso os avisos só seguem aparecendo.
export const readFlag = (storage, key) => {
  try {
    return storage.getItem(key) === "true";
  } catch {
    return false;
  }
};

export const setFlag = (storage, key) => {
  try {
    storage.setItem(key, "true");
  } catch {
    // storage indisponível — ignora
  }
};

export const hasAnsweredSurvey = () =>
  readFlag(localStorage, SURVEY_STORAGE_KEYS.answered);

export const markSurveyAnswered = () =>
  setFlag(localStorage, SURVEY_STORAGE_KEYS.answered);
