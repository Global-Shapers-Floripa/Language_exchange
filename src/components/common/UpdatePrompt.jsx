import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { confirmAction } from "../../utils/alerts";
import { useRegisterSW } from "virtual:pwa-register/react";

// Registra o service worker e, quando o Workbox detecta um build novo
// (needRefresh), avisa o usuário em vez de trocar de versão em silêncio —
// só recarrega quando ele confirmar.
const UpdatePrompt = () => {
  const { t } = useTranslation();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  useEffect(() => {
    if (!needRefresh) return;

    confirmAction({
      title: t("pwaUpdate.title"),
      text: t("pwaUpdate.text"),
      icon: "info",
      confirmText: t("pwaUpdate.confirmButtonText"),
      cancelText: t("pwaUpdate.cancelButtonText"),
      allowOutsideClick: false,
    }).then((result) => {
      if (result.isConfirmed) {
        updateServiceWorker(true);
      } else {
        setNeedRefresh(false);
      }
    });
  }, [needRefresh, setNeedRefresh, t, updateServiceWorker]);

  return null;
};

export default UpdatePrompt;
