import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { Lightbulb, Send } from "lucide-react";

// Mesma regra do banco (connection_requests_message_check e
// send_connection_request): 20 a 300 caracteres, sem contar os espaços das
// pontas.
export const REQUEST_MESSAGE_MIN = 20;
export const REQUEST_MESSAGE_MAX = 300;

const TIP_KEYS = ["language", "teach", "time", "about"];

// Caixa do "Solicitar Conexão" dentro do PartnerModal: mensagem obrigatória
// com contador + o card "Não sabe como começar?". O envio de verdade fica no
// PartnerModal (onSubmit recebe a mensagem já sem os espaços das pontas).
const ConnectionRequestForm = ({ partnerName, sending, onSubmit, onCancel }) => {
  const { t } = useTranslation("partners");
  const [message, setMessage] = useState("");

  const trimmedLength = message.trim().length;
  const tooShort = trimmedLength < REQUEST_MESSAGE_MIN;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (tooShort || sending) return;
    onSubmit(message.trim());
  };

  return (
    <form className="conn-request-form" onSubmit={handleSubmit}>
      <label htmlFor="conn-request-message" className="conn-request-label">
        {t("requestForm.label", { name: partnerName })}
      </label>
      <textarea
        id="conn-request-message"
        className="conn-request-textarea"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        maxLength={REQUEST_MESSAGE_MAX}
        rows={5}
        placeholder={t("requestForm.placeholder")}
        aria-describedby="conn-request-counter"
        autoFocus
      />
      <div className="conn-request-meta">
        <span className={tooShort ? "conn-request-min" : "conn-request-min conn-request-min--ok"}>
          {t("requestForm.minHint", { min: REQUEST_MESSAGE_MIN })}
        </span>
        <span id="conn-request-counter" className="conn-request-counter">
          {t("requestForm.counter", { count: message.length, max: REQUEST_MESSAGE_MAX })}
        </span>
      </div>

      {/* Só dicas: nada vem pré-preenchido no campo */}
      <div className="conn-request-tips">
        <p className="conn-request-tips-title">
          <Lightbulb size={16} aria-hidden="true" />
          {t("requestForm.tipsTitle")}
        </p>
        <ul>
          {TIP_KEYS.map((key) => (
            <li key={key}>{t(`requestForm.tips.${key}`)}</li>
          ))}
        </ul>
      </div>

      <p className="conn-request-note">{t("requestForm.chatNote", { name: partnerName })}</p>

      <div className="conn-request-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={sending}>
          {t("requestForm.cancel")}
        </button>
        <button type="submit" className="btn btn-primary" disabled={tooShort || sending}>
          <Send size={16} aria-hidden="true" />
          {sending ? t("modal.actions.sending") : t("requestForm.send")}
        </button>
      </div>
    </form>
  );
};

export default ConnectionRequestForm;
