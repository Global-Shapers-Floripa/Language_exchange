import React from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ExternalLink, FilePlus } from "lucide-react";
import { SURVEY_LINK, markSurveyAnswered } from "../../components/common/surveyConfig";

// =========================
// ATALHOS DA PILHA DA ESQUERDA (Início)
// =========================
// LogSessionCard: só quando não há call (ocupa o lugar do card azul).
// SurveyCard: sempre — não some depois de responder; o clique só marca a
// pesquisa como respondida, pra o pop-up automático não voltar.

export const LogSessionCard = () => {
  const navigate = useNavigate();
  const { t } = useTranslation("dashboard");

  return (
    <div className="home-shortcut">
      <div className="home-shortcut-text">
        <strong>{t("home.shortcuts.logTitle")}</strong>
        <span>{t("home.shortcuts.logText")}</span>
      </div>
      <button
        type="button"
        className="btn home-btn-orange"
        onClick={() => navigate("/sessions", { state: { openAddSession: true } })}
      >
        <FilePlus size={16} aria-hidden="true" />
        {t("home.shortcuts.logButton")}
      </button>
    </div>
  );
};

export const SurveyCard = ({ onAnswered }) => {
  const { t } = useTranslation("dashboard");

  return (
    <div className="home-shortcut">
      <div className="home-shortcut-text">
        <strong>{t("surveyBanner.title")}</strong>
        <span>{t("home.shortcuts.surveyText")}</span>
      </div>
      <a
        className="btn home-btn-navy"
        href={SURVEY_LINK}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => {
          markSurveyAnswered();
          onAnswered?.();
        }}
      >
        {t("home.shortcuts.surveyButton")}
        <ExternalLink size={15} aria-hidden="true" />
      </a>
    </div>
  );
};
