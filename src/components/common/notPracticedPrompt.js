import Swal from "sweetalert2";
import { recordCallOutcome } from "../../hooks/useCallInvites";

// =========================
// "NÃO PRATIQUEI" (lembrete "Você praticou com {nome}?")
// =========================
// Usado pela seção Calls (Sessões) e pelo bloco "Sua próxima call" do Início.
// Pop-up em dois passos: motivo (escolha única) e, só em "Outro", um texto
// opcional. titleText/text (nunca title/html): o nome vem do perfil e o
// i18next não escapa nada. Os rótulos dos motivos são textos fixos nossos.

// Motivos — mesmos valores do CHECK de call_outcomes.reason
// (migration 20261213120000_call_outcomes.sql)
const NOT_PRACTICED_REASONS = [
  "outro_nao_apareceu",
  "eu_nao_pude",
  "remarcamos",
  "problema_tecnico",
  "outro",
];
const OTHER_REASON_MAX_LENGTH = 300;

const firstName = (fullName) => (fullName || "").trim().split(" ")[0];

// t = useTranslation("partners").t
// onSaving(true/false): para desabilitar os botões enquanto grava
// onRefresh: a resposta foi gravada (ou já existia) — recarregar a lista
export const promptNotPracticed = async (invite, t, { onSaving, onRefresh } = {}) => {
  const name = firstName(invite.otherProfile?.full_name);

  const { isConfirmed, value: reason } = await Swal.fire({
    titleText: t("calls.notPracticedTitle", { name }),
    text: t("calls.notPracticedHint", { name }),
    input: "radio",
    inputOptions: Object.fromEntries(
      NOT_PRACTICED_REASONS.map((key) => [key, t(`calls.notPracticedReasons.${key}`)]),
    ),
    inputValidator: (value) => (value ? undefined : t("calls.notPracticedChoose")),
    showCancelButton: true,
    confirmButtonText: t("calls.notPracticedNext"),
    cancelButtonText: t("calls.keep"),
    confirmButtonColor: "#0B0829",
    customClass: { input: "calls-outcome-radios" },
  });
  if (!isConfirmed || !reason) return;

  let reasonText = null;
  if (reason === "outro") {
    const otherResult = await Swal.fire({
      titleText: t("calls.notPracticedOtherTitle"),
      input: "textarea",
      inputPlaceholder: t("calls.notPracticedOtherPlaceholder"),
      inputAttributes: { maxlength: String(OTHER_REASON_MAX_LENGTH) },
      showCancelButton: true,
      confirmButtonText: t("calls.notPracticedSend"),
      cancelButtonText: t("calls.keep"),
      confirmButtonColor: "#0B0829",
    });
    if (!otherResult.isConfirmed) return;
    reasonText = (otherResult.value || "").trim().slice(0, OTHER_REASON_MAX_LENGTH) || null;
  }

  onSaving?.(true);
  try {
    await recordCallOutcome(invite.id, reason, reasonText);
    onRefresh?.();
    Swal.fire({ text: t("calls.notPracticedThanks"), icon: "success", confirmButtonColor: "#0B0829" });
  } catch (err) {
    // 23505 = já respondida (outra aba/aparelho): só tira da lista
    if (err?.code === "23505") {
      onRefresh?.();
      return;
    }
    console.error("Erro ao salvar \"Não pratiquei\":", err);
    Swal.fire({ text: t("calls.notPracticedError"), icon: "error", confirmButtonColor: "#0B0829" });
  } finally {
    onSaving?.(false);
  }
};
