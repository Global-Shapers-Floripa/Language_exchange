import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";
import { useInstallPrompt } from "../../hooks/useInstallPrompt";
import InstallIosModal from "./InstallIosModal";

// Botão "Instalar app" do menu lateral. Só aparece com o app NÃO instalado:
// no Android/computador quando o navegador oferece a instalação
// (beforeinstallprompt); no iPhone/iPad sempre, abrindo o passo a passo.
// `className` / `iconSize` vêm de quem usa, para ele seguir o estilo do
// lugar (rodapé da sidebar no desktop, barra de baixo no celular).
const InstallAppButton = ({ className, iconSize = 18, wrapIcon = false }) => {
  const { t } = useTranslation();
  const { installMode, promptInstall } = useInstallPrompt();
  const [showIosSteps, setShowIosSteps] = useState(false);

  if (!installMode) return null;

  const handleClick = () => {
    if (installMode === "ios") {
      setShowIosSteps(true);
    } else {
      promptInstall();
    }
  };

  const icon = <Download size={iconSize} />;

  return (
    <>
      <button type="button" className={className} onClick={handleClick}>
        {wrapIcon ? <div className="icon-wrapper">{icon}</div> : icon}
        {t("install.button")}
      </button>
      {showIosSteps && <InstallIosModal onClose={() => setShowIosSteps(false)} />}
    </>
  );
};

export default InstallAppButton;
