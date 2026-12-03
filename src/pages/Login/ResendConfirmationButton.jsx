import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { supabase } from "../../services/supabaseClient";
import {
  getEmailRedirectTo,
  markConfirmationEmailSent,
  normalizeEmail,
  resendSecondsLeft as secondsLeft,
} from "./confirmationEmail";
import "./resend-confirmation.css";

const ResendConfirmationButton = ({ email }) => {
  const { t } = useTranslation("auth");
  const [remaining, setRemaining] = useState(() => secondsLeft(email));
  const [sending, setSending] = useState(false);
  // "" | "sent" | "rateLimited" | "error"
  const [status, setStatus] = useState("");

  // Atualiza a contagem a cada segundo (e pega a troca de e-mail no
  // campo de /email-confirmed no tique seguinte)
  useEffect(() => {
    const id = setInterval(() => setRemaining(secondsLeft(email)), 1000);
    return () => clearInterval(id);
  }, [email]);

  const handleResend = async () => {
    if (!email || sending || remaining > 0) return;

    setSending(true);
    setStatus("");
    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: normalizeEmail(email),
        options: { emailRedirectTo: getEmailRedirectTo() },
      });

      if (error) throw error;

      markConfirmationEmailSent(email);
      setStatus("sent");
    } catch (err) {
      console.error("Erro ao reenviar e-mail de confirmação:", err);
      if (err?.status === 429 || err?.code === "over_email_send_rate_limit") {
        markConfirmationEmailSent(email);
        setStatus("rateLimited");
      } else {
        setStatus("error");
      }
    } finally {
      setRemaining(secondsLeft(email));
      setSending(false);
    }
  };

  let label = t("resendConfirmation.button");
  if (sending) label = t("resendConfirmation.sending");
  else if (remaining > 0) label = t("resendConfirmation.wait", { seconds: remaining });

  return (
    <div className="resend-confirmation">
      <button
        type="button"
        className="resend-confirmation-btn"
        onClick={handleResend}
        disabled={!email || sending || remaining > 0}
      >
        {label}
      </button>
      {status && (
        <p
          className={`resend-confirmation-status ${status === "sent" ? "is-success" : "is-error"}`}
          role="status"
        >
          {t(`resendConfirmation.${status}`)}
        </p>
      )}
    </div>
  );
};

export default ResendConfirmationButton;
