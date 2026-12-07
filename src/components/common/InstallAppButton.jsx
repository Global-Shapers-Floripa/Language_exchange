import React from "react";
import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";
import { useInstallPrompt } from "../../hooks/useInstallPrompt";

// Botão "Instalar app" do menu lateral. Só aparece com o app NÃO instalado:
// no Android/computador quando o navegador oferece a instalação
// (beforeinstallprompt); no iPhone/iPad sempre, abrindo o passo a passo
// (via install() do useInstallPrompt — a mesma lógica do card do Início e
// da faixa de convite).
// `className` / `iconSize` vêm de quem usa, para ele seguir o estilo do
// lugar (rodapé da sidebar no desktop, barra de baixo no celular).
const InstallAppButton = ({ className, iconSize = 18, wrapIcon = false }) => {
  const { t } = useTranslation();
  const { canInstall, install } = useInstallPrompt();

  if (!canInstall) return null;

  const icon = <Download size={iconSize} />;

  return (
    <button type="button" className={className} onClick={install}>
      {wrapIcon ? <div className="icon-wrapper">{icon}</div> : icon}
      {t("install.button")}
    </button>
  );
};

export default InstallAppButton;
