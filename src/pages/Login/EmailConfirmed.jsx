import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MailCheck, MailWarning } from "lucide-react";
import { supabase } from "../../services/supabaseClient";
import { clearListCaches } from "../../hooks/useCache";
import ResendConfirmationButton from "./ResendConfirmationButton";
import "./pending-approval.css";
import "./email-confirmed.css";

// Destino do link de confirmação de cadastro (emailRedirectTo no SignUp).
// O cliente usa o fluxo implícito: o link chega com os tokens na URL e o
// supabase-js já loga a conta sozinho. Se o link expirou ou já foi usado,
// chega com #error_code=... e não há sessão.
const EmailConfirmed = () => {
  const { t } = useTranslation("auth");
  const navigate = useNavigate();
  // "loading" | "pending" | "invalid"
  const [status, setStatus] = useState("loading");
  const [email, setEmail] = useState("");

  useEffect(() => {
    let cancelled = false;

    const checkConfirmation = async () => {
      try {
        // getSession espera o supabase-js terminar de ler a URL
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!session) {
          if (!cancelled) setStatus("invalid");
          return;
        }

        const { data: profile, error } = await supabase
          .from("profiles")
          .select("is_approved")
          .eq("id", session.user.id)
          .single();

        if (error) throw error;

        if (profile.is_approved) {
          navigate("/dashboard", { replace: true });
          return;
        }

        // Conta confirmada mas ainda pendente: mesma regra do Login — não
        // fica navegando logada antes da aprovação.
        clearListCaches();
        await supabase.auth.signOut();
        if (!cancelled) setStatus("pending");
      } catch (err) {
        // Havia sessão, então o e-mail foi confirmado; só a leitura do
        // perfil falhou. Sai e mostra a mensagem de "aguardando aprovação".
        console.error("Erro ao conferir confirmação de e-mail:", err);
        clearListCaches();
        await supabase.auth.signOut();
        if (!cancelled) setStatus("pending");
      }
    };

    checkConfirmation();
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  if (status === "loading") {
    return (
      <div className="pending-page dotted-texture">
        <div className="card card--pending pending-card">
          <p className="email-confirmed-loading">{t("emailConfirmed.loading")}</p>
        </div>
      </div>
    );
  }

  if (status === "pending") {
    return (
      <div className="pending-page dotted-texture">
        <div className="card card--pending pending-card">
          <div className="pending-title-row">
            <MailCheck size={26} className="pending-icon" />
            <h1>{t("emailConfirmed.title")}</h1>
          </div>
          <p>{t("emailConfirmed.text")}</p>
          <p className="pending-subtext">{t("emailConfirmed.subtext")}</p>
          <button className="btn btn-primary" onClick={() => navigate("/login")}>
            {t("emailConfirmed.goToLogin")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pending-page dotted-texture">
      <div className="card card--pending pending-card">
        <div className="pending-title-row">
          <MailWarning size={26} className="pending-icon" />
          <h1>{t("emailConfirmed.invalidTitle")}</h1>
        </div>
        <p>{t("emailConfirmed.invalidText")}</p>

        <div className="email-confirmed-resend">
          <label htmlFor="email-confirmed-input">{t("fields.email")}</label>
          <input
            id="email-confirmed-input"
            className="input email-confirmed-input"
            type="email"
            placeholder={t("fields.emailPlaceholder")}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <ResendConfirmationButton email={email.trim()} />
        </div>

        <button className="btn btn-primary" onClick={() => navigate("/login")}>
          {t("emailConfirmed.goToLogin")}
        </button>
      </div>
    </div>
  );
};

export default EmailConfirmed;
