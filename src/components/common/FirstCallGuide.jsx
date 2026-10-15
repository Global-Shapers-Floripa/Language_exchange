import React from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Clock, Lightbulb } from "lucide-react";
import "./FirstCallGuide.css";

const QUESTION_KEYS = ["q1", "q2", "q3", "q4", "q5", "q6"];

// Roteiro recolhível (fechado por padrão) exibido no PartnerModal quando a
// conexão está aceita. <details> já cuida de abrir/fechar e de acessibilidade
// pelo teclado, sem precisar de estado.
const FirstCallGuide = () => {
  const { t } = useTranslation("partners");

  return (
    <details className="first-call-guide">
      <summary>
        <span>{t("firstCall.title")}</span>
        <ChevronDown size={18} className="first-call-chevron" aria-hidden="true" />
      </summary>

      <div className="first-call-body">
        <p className="first-call-format">
          <Clock size={16} aria-hidden="true" />
          <span>{t("firstCall.format")}</span>
        </p>

        <ul className="first-call-tips">
          <li>
            <Lightbulb size={16} aria-hidden="true" />
            <span>{t("firstCall.tip1")}</span>
          </li>
          <li>
            <Lightbulb size={16} aria-hidden="true" />
            <span>{t("firstCall.tip2")}</span>
          </li>
        </ul>

        <h4>{t("firstCall.questionsTitle")}</h4>
        <ol className="first-call-questions">
          {QUESTION_KEYS.map((key) => (
            <li key={key}>{t(`firstCall.questions.${key}`)}</li>
          ))}
        </ol>
      </div>
    </details>
  );
};

export default FirstCallGuide;
