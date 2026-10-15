import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { X, ExternalLink } from "lucide-react";
import Megafone from "../../assets/megafone.png";
import {
  SURVEY_LINK,
  SURVEY_STORAGE_KEYS,
  readFlag,
  setFlag,
  markSurveyAnswered,
} from "./surveyConfig";
import "./SurveyBanner.css";

// Mesma estrutura do WhatsAppBanner, com cores invertidas (fundo azul-escuro)
// para não ficarem duas faixas laranjas empilhadas no Dashboard.
// Quem decide se a pessoa já respondeu é o Dashboard (estado surveyAnswered).
const SurveyBanner = ({ onAnswered }) => {
  const { t } = useTranslation("dashboard");
  const [closed, setClosed] = useState(() =>
    readFlag(sessionStorage, SURVEY_STORAGE_KEYS.bannerClosed),
  );

  if (closed) return null;

  const handleClose = () => {
    setFlag(sessionStorage, SURVEY_STORAGE_KEYS.bannerClosed);
    setClosed(true);
  };

  const handleAnswer = () => {
    markSurveyAnswered();
    onAnswered?.();
  };

  return (
    <div className="survey-banner">
      <img src={Megafone} alt="" className="survey-banner-decor" />

      <button
        className="survey-banner-close"
        onClick={handleClose}
        aria-label={t("surveyBanner.close")}
      >
        <X size={12} />
      </button>

      <div className="survey-banner-content">
        <div className="survey-banner-text">
          <h2>{t("surveyBanner.title")}</h2>
          <p>{t("surveyBanner.text")}</p>
        </div>

        <a
          href={SURVEY_LINK}
          target="_blank"
          rel="noopener noreferrer"
          className="btn survey-banner-cta"
          onClick={handleAnswer}
        >
          {t("surveyBanner.cta")}
          <ExternalLink size={18} />
        </a>
      </div>
    </div>
  );
};

export default SurveyBanner;
