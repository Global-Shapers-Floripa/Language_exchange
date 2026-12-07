import React from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  ExternalLink,
  FilePlus,
  GraduationCap,
  MessageSquareHeart,
  NotebookPen,
  Smartphone,
} from "lucide-react";
import { SURVEY_LINK, markSurveyAnswered } from "../../components/common/surveyConfig";
import { PROFICIENCY_TEST_LINK } from "../../components/common/proficiencyTest";
import { useInstallPrompt } from "../../hooks/useInstallPrompt";

// =========================
// FAIXAS DO INÍCIO ("Registrar", nível, pesquisa)
// =========================
// Um padrão só para as três: ícone marinho + título + subtítulo à esquerda,
// botão pequeno à direita. A altura vem da linha (Dashboard): cada item cresce
// para as duas metades terminarem juntas, com o conteúdo centralizado.

const Strip = ({ className, icon, title, text, action }) => (
  <div className={`home-shortcut ${className}`}>
    {React.createElement(icon, { size: 22, className: "home-shortcut-icon", "aria-hidden": true })}
    <div className="home-shortcut-text">
      <strong>{title}</strong>
      <span>{text}</span>
    </div>
    {action}
  </div>
);

// "Praticou com alguém?" — só quando não há call
export const LogSessionCard = () => {
  const navigate = useNavigate();
  const { t } = useTranslation("dashboard");

  return (
    <Strip
      className="home-shortcut--log"
      icon={NotebookPen}
      title={t("home.shortcuts.logTitle")}
      text={t("home.shortcuts.logText")}
      action={
        <button
          type="button"
          className="btn btn-primary home-btn-sm"
          onClick={() => navigate("/sessions", { state: { openAddSession: true } })}
        >
          <FilePlus size={14} aria-hidden="true" />
          {t("home.shortcuts.logButton")}
        </button>
      }
    />
  );
};

// "Quer saber seu nível?" — mesmo destino do banner da página Recursos
export const ProficiencyCard = () => {
  const { t } = useTranslation("dashboard");

  return (
    <Strip
      className="home-shortcut--level"
      icon={GraduationCap}
      title={t("home.level.title")}
      text={t("home.level.text")}
      action={
        <a
          className="btn btn-secondary home-btn-sm"
          href={PROFICIENCY_TEST_LINK}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("resourcesPage.proficiencyTestBanner.cta")}
          <ExternalLink size={13} aria-hidden="true" />
        </a>
      }
    />
  );
};

// "Sua opinião importa" — sempre; o clique só marca a pesquisa como
// respondida, pra o pop-up automático não voltar
export const SurveyCard = ({ onAnswered }) => {
  const { t } = useTranslation("dashboard");

  return (
    <Strip
      className="home-shortcut--survey"
      icon={MessageSquareHeart}
      title={t("surveyBanner.title")}
      text={t("home.shortcuts.surveyText")}
      action={
        <a
          className="btn btn-secondary home-btn-sm"
          href={SURVEY_LINK}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => {
            markSurveyAnswered();
            onAnswered?.();
          }}
        >
          {t("home.shortcuts.surveyButton")}
          <ExternalLink size={13} aria-hidden="true" />
        </a>
      }
    />
  );
};

// "Receba as mensagens no celular" — ocupa o lugar do "Sua opinião importa"
// enquanto o app não está instalado e o navegador instala (ver Dashboard)
export const InstallCard = () => {
  const { t } = useTranslation("dashboard");
  const { install } = useInstallPrompt();

  return (
    <Strip
      className="home-shortcut--install"
      icon={Smartphone}
      title={t("home.shortcuts.installTitle")}
      text={t("home.shortcuts.installText")}
      action={
        <button type="button" className="btn btn-secondary home-btn-sm" onClick={install}>
          {t("home.shortcuts.installButton")}
        </button>
      }
    />
  );
};
