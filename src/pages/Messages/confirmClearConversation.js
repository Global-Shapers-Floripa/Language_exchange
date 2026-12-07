import { confirmDanger, notifyError } from "../../utils/alerts";
import { clearConversation } from "../../hooks/useChatSummary";

// Confirmação + "Apagar conversa" (cabeçalho da conversa e lista). O nome
// vai em `text` (nunca em title/html: o Swal renderiza esses como HTML).
// Devolve true se a conversa foi apagada.
export const confirmClearConversation = async (partnerId, partnerName, t) => {
  const name = (partnerName || "").trim() || t("otherPerson");
  const result = await confirmDanger({
    text: t("clearConfirm", { name }),
    confirmText: t("clearYes"),
    cancelText: t("clearCancel"),
  });
  if (!result.isConfirmed) return false;

  const ok = await clearConversation(partnerId);
  if (!ok) {
    notifyError(undefined, t("clearError"));
  }
  return ok;
};
