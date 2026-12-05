import React from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ExternalLink, FilePlus } from "lucide-react";
import { SURVEY_LINK, markSurveyAnswered } from "../../components/common/surveyConfig";

// =========================
// ATALHOS (Início): registrar sessão + pesquisa
// =========================
// O card da pesquisa some depois que a pessoa clica em "Responder" (mesma
// marca do pop-up); aí o de registrar ocupa a linha toda.
const HomeShortcuts = ({ showSurvey, onSurveyAnswered }) => {
  const navigate = useNavigate();
  const { t } = useTranslation("dashboard");

  return (
    <section className="home-shortcuts">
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

      {showSurvey && (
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
              onSurveyAnswered?.();
            }}
          >
            {t("home.shortcuts.surveyButton")}
            <ExternalLink size={15} aria-hidden="true" />
          </a>
        </div>
      )}
    </section>
  );
};

export default HomeShortcuts;
