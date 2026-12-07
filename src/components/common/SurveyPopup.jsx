import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import Megafone from "../../assets/megafone.png";
import {
  SURVEY_LINK,
  SURVEY_STORAGE_KEYS,
  readFlag,
  setFlag,
  markSurveyAnswered,
} from "./surveyConfig";
import "./SurveyPopup.css";

// Pop-up da pesquisa de satisfação, no visual do ConfirmModal.
// - "Responder pesquisa": marca como respondida (some pop-up e banner de vez)
// - "Agora não"/X/Esc/clique fora: fecha só nesta sessão
// - "Não mostrar mais": só o pop-up some de vez (o banner continua)
const SurveyPopup = ({ onAnswered }) => {
  const { t } = useTranslation("dashboard");
  const [open, setOpen] = useState(
    () =>
      !readFlag(localStorage, SURVEY_STORAGE_KEYS.popupDismissed) &&
      !readFlag(sessionStorage, SURVEY_STORAGE_KEYS.popupClosed),
  );

  // =========================
  // HANDLERS
  // =========================
  const handleClose = () => {
    setFlag(sessionStorage, SURVEY_STORAGE_KEYS.popupClosed);
    setOpen(false);
  };

  const handleDontShowAgain = () => {
    setFlag(localStorage, SURVEY_STORAGE_KEYS.popupDismissed);
    setOpen(false);
  };

  const handleAnswer = () => {
    markSurveyAnswered();
    setOpen(false);
    onAnswered?.();
  };

  // Fecha com Esc (mesmo efeito do "Agora não")
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e) => {
      if (e.key !== "Escape") return;
      setFlag(sessionStorage, SURVEY_STORAGE_KEYS.popupClosed);
      setOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  if (!open) return null;

  return (
    <div className="survey-popup-overlay" onClick={handleClose}>
      <div
        className="survey-popup"
        role="dialog"
        aria-modal="true"
        aria-labelledby="survey-popup-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="btn btn-ghost btn-ghost--icon survey-popup-close"
          onClick={handleClose}
          aria-label={t("surveyBanner.close")}
        >
          <X size={16} />
        </button>

        <img src={Megafone} alt="" className="survey-popup-icon" />

        <h2 id="survey-popup-title">{t("surveyPopup.title")}</h2>
        <p>{t("surveyPopup.text")}</p>

        <div className="survey-popup-actions">
          <a
            href={SURVEY_LINK}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-accent survey-popup-cta"
            onClick={handleAnswer}
          >
            {t("surveyPopup.cta")}
          </a>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleClose}
          >
            {t("surveyPopup.later")}
          </button>
        </div>

        <button
          type="button"
          className="btn btn-ghost survey-popup-dont-show"
          onClick={handleDontShowAgain}
        >
          {t("surveyPopup.dontShowAgain")}
        </button>
      </div>
    </div>
  );
};

export default SurveyPopup;
