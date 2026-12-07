import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { Copy, Check, X } from "lucide-react";
import "./ReportIssueModal.css";

const SUPPORT_EMAIL = "globalshapersflorianopolis@gmail.com";

const ReportIssueModal = ({ onClose }) => {
  const { t } = useTranslation("dashboard");
  const [copied, setCopied] = useState(false);

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Erro ao copiar e-mail:", err);
    }
  };

  return (
    <div className="le-modal-overlay report-issue-modal-overlay" onClick={onClose}>
      <div
        className="le-modal report-issue-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-issue-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="le-modal__header">
          <h2 id="report-issue-modal-title" className="le-modal__title">
            {t("reportIssueModal.title")}
          </h2>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-ghost--icon le-modal__close"
          onClick={onClose}
          aria-label={t("closeModal")}
        >
          <X size={20} />
        </button>

        <div className="le-modal__body">
          <p>
            {t("reportIssueModal.paragraph1")}
          </p>
          <p>
            {t("reportIssueModal.paragraph2")}
          </p>
          <p>{t("reportIssueModal.emailPrompt")}</p>

          <div className="report-issue-email-box">
            <span className="report-issue-email">{SUPPORT_EMAIL}</span>
            <button type="button" className="btn btn-primary" onClick={handleCopyEmail}>
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? t("copyButton.copied") : t("copyButton.copyLabel", { label: t("reportIssueModal.emailWord") })}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ReportIssueModal;
