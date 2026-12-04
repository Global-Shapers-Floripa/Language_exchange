// Avisa o sininho (src/hooks/useNotifications.js) que algo que ele mostra
// acabou de mudar por uma ação da própria pessoa (respondeu convite, aprovou
// sessão, aceitou pedido...) — assim a bolinha atualiza na hora, sem esperar
// a próxima volta para a aba. Evento de janela para não criar import
// circular entre os hooks.
export const NOTIFICATIONS_REFRESH_EVENT = "le:notifications-refresh";

export const requestNotificationsRefresh = () => {
  window.dispatchEvent(new CustomEvent(NOTIFICATIONS_REFRESH_EVENT));
};
