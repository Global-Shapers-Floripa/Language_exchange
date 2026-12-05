import React from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ExternalLink, FilePlus, MessageSquareHeart, NotebookPen } from "lucide-react";
import { SURVEY_LINK, markSurveyAnswered } from "../../components/common/surveyConfig";

// =========================
// FAIXAS DE ATALHO (Início)
// =========================
// Faixa baixa: ícone + título + subtítulo à esquerda, botão à direita.
// Altura natural — quem decide se ela cresce é o CSS da linha (só o
// "Registrar" cresce, e só quando é o card de cima ao lado do "Bora marcar?").
// LogSessionCard: só quando não há call (ocupa o lugar do card azul).
// SurveyCard: sempre — não some depois de responder; o clique só marca a
// pesquisa como respondida, pra o pop-up automático não voltar.

export const LogSessionCard = () => {
  const navigate = useNavigate();
  const { t } = useTranslation("dashboard");

  return (
    <div className="home-shortcut home-shortcut--log">
      <NotebookPen size={22} className="home-shortcut-icon" aria-hidden="true" />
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
    <div className="home-shortcut home-shortcut--survey">
      <MessageSquareHeart size={22} className="home-shortcut-icon" aria-hidden="true" />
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
