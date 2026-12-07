import Swal from "sweetalert2";

// =========================
// ALERTAS (SweetAlert2) — modelo único do design system
// =========================
// Todo Swal do site passa por aqui: modal branco, ícone animado, título em
// Bebas marinho, texto cinza, botões do sistema (.btn-*) e X no canto.
// Visual em src/styles/alerts.css.
//
// Segurança: título e texto vão sempre como TEXTO PURO (titleText/text).
// No Swal, "title"/"html" (e o 2º argumento da forma posicional
// Swal.fire(título, texto, ícone)) viram HTML de verdade, e o i18next não
// escapa nada — então nada de forma posicional nem "html" com dado de
// usuário/banco. Se um dia precisar de marcação, use escapeHtml() abaixo.

// Classes base. Ficam aqui (e não só no mixin) porque o Swal mistura as
// opções de forma rasa: um customClass passado na chamada apagaria estas.
const BASE_CUSTOM_CLASS = {
  popup: "le-swal",
  title: "le-swal__title",
  htmlContainer: "le-swal__text",
  actions: "le-swal__actions",
  confirmButton: "btn btn-primary",
  cancelButton: "btn btn-secondary",
  denyButton: "btn btn-secondary",
  closeButton: "le-swal__close",
  input: "input",
  validationMessage: "le-swal__validation",
};

// Cor do ícone por tipo: o nome do token do :root (src/index.css). O valor
// é lido na hora (getComputedStyle), então os alertas seguem os tokens sem
// repetir hex aqui.
const ICON_COLOR_TOKENS = {
  warning: "--color-accent",
  question: "--color-primary-hover",
  info: "--color-primary-hover",
  error: "--color-error",
  success: "--color-success",
};

const iconColorFor = (icon) => {
  const token = ICON_COLOR_TOKENS[icon];
  if (!token || typeof document === "undefined") return undefined;
  return getComputedStyle(document.documentElement).getPropertyValue(token).trim() || undefined;
};

// Mixin central. reverseButtons: o secundário (Cancelar/Voltar) fica à
// esquerda e a ação à direita.
export const AppSwal = Swal.mixin({
  buttonsStyling: false,
  customClass: BASE_CUSTOM_CLASS,
  reverseButtons: true,
  showCloseButton: true,
  focusConfirm: false,
});

// =========================
// FUNÇÃO BASE
// =========================
// Use no lugar de AppSwal.fire quando precisar de opções próprias (input,
// radios, timer, denyButton...): junta o customClass com o da base e põe a
// cor do ícone pelo tipo. Recebe "title" e repassa como titleText.
export function fireAlert({ title, customClass, ...options } = {}) {
  const params = {
    ...options,
    customClass: { ...BASE_CUSTOM_CLASS, ...customClass },
  };
  if (title !== undefined) params.titleText = title;
  if (options.icon && !options.iconColor) {
    const color = iconColorFor(options.icon);
    if (color) params.iconColor = color;
  }
  return AppSwal.fire(params);
}

// =========================
// CONFIRMAÇÕES
// =========================
// Retornam o resultado do Swal (use result.isConfirmed).

// Confirmação comum: botão de ação marinho (.btn-primary).
export function confirmAction({ title, text, confirmText, cancelText, icon = "question", ...options }) {
  return fireAlert({
    ...options,
    title,
    text,
    icon,
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: cancelText,
  });
}

// Ação destrutiva (cancelar call, desfazer conexão, apagar conversa,
// excluir): ícone de aviso e botão de confirmar vermelho.
export function confirmDanger({ title, text, confirmText, cancelText, ...options }) {
  return fireAlert({
    ...options,
    title,
    text,
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: cancelText,
    customClass: { confirmButton: "btn btn-danger--solid" },
  });
}

// =========================
// AVISOS SIMPLES (um botão "OK")
// =========================
// options extra (ex.: timer, showConfirmButton, confirmButtonText) são
// repassadas ao Swal.
export const notifySuccess = (title, text, options) => fireAlert({ ...options, title, text, icon: "success" });
export const notifyError = (title, text, options) => fireAlert({ ...options, title, text, icon: "error" });
export const notifyInfo = (title, text, options) => fireAlert({ ...options, title, text, icon: "info" });
export const notifyWarning = (title, text, options) => fireAlert({ ...options, title, text, icon: "warning" });

// =========================
// UTILITÁRIO
// =========================
// Para o raro caso de precisar de "html": escapa qualquer dado de fora.
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
