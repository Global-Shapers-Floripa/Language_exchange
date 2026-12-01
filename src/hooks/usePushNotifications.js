import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Swal from "sweetalert2";
import { disablePushOnThisDevice, enablePush, getPushStatus } from "../utils/push";

// Estado do push neste aparelho + ações de ativar/desativar, compartilhado
// pelo convite (PushPromptModal), pelo cartão do Início (PushCard) e pela
// chave do Perfil. `status` começa null (ainda verificando) — quem usa não
// mostra nada até ter a resposta, para não piscar.
export const usePushNotifications = () => {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(
    () =>
      getPushStatus()
        .catch((err) => {
          console.error("Erro ao verificar notificações:", err);
          return "unsupported";
        })
        .then(setStatus),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    getPushStatus()
      .catch((err) => {
        console.error("Erro ao verificar notificações:", err);
        return "unsupported";
      })
      .then((newStatus) => {
        if (!cancelled) setStatus(newStatus);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Chamar direto no clique (ver enablePush). Devolve true se ativou.
  const enable = async () => {
    setBusy(true);
    try {
      const newStatus = await enablePush(i18n.resolvedLanguage || i18n.language);
      setStatus(newStatus);

      if (newStatus === "enabled") {
        Swal.fire({ title: t("push.success"), icon: "success", confirmButtonColor: "#0B0829" });
        return true;
      }
      if (newStatus === "denied") {
        Swal.fire({ text: t("push.blocked"), icon: "info", confirmButtonColor: "#0B0829" });
      }
      return false;
    } catch (err) {
      console.error("Erro ao ativar notificações:", err);
      Swal.fire({ text: t("push.error"), icon: "error", confirmButtonColor: "#0B0829" });
      await refresh();
      return false;
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    try {
      await disablePushOnThisDevice();
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  return { status, busy, enable, disable };
};
