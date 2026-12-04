import Swal from "sweetalert2";
import { clearConversation } from "../../hooks/useChatSummary";

// Confirmação + "Apagar conversa" (cabeçalho da conversa e lista). O nome
// vai em `text` (nunca em title/html: o Swal renderiza esses como HTML).
// Devolve true se a conversa foi apagada.
export const confirmClearConversation = async (partnerId, partnerName, t) => {
  const name = (partnerName || "").trim() || t("otherPerson");
  const result = await Swal.fire({
    text: t("clearConfirm", { name }),
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: t("clearYes"),
    cancelButtonText: t("clearCancel"),
    confirmButtonColor: "#d33",
  });
  if (!result.isConfirmed) return false;

  const ok = await clearConversation(partnerId);
  if (!ok) {
    Swal.fire({ text: t("clearError"), icon: "error", confirmButtonColor: "#0B0829" });
  }
  return ok;
};
