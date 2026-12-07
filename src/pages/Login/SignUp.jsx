import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { User, Mail, MapPin, Lock, Link2, X } from "lucide-react";
import "./auth-split.css";
import "./sign-up.css";
import { supabase } from "../../services/supabaseClient";
import { clearListCaches } from "../../hooks/useCache";
import { SUPPORTED_LANGUAGES } from "../../i18n";
import {
  validatePasswordStrength,
  sanitizeInput,
  validateEmail,
  logSecurityEvent,
} from "../../utils/securityUtils";
import { isValidWeforumLink, normalizeWeforumLink } from "../../utils/weforumLink";

import Brain from "../../assets/brain.png";
import Lupa from "../../assets/lupa.png";
import Megafone from "../../assets/megafone.png";
import Boca from "../../assets/boca.png";
import PrivacyPolicyContent from "../../legal/PrivacyPolicyContent";
import TermsOfUseContent from "../../legal/TermsOfUseContent";
import ResendConfirmationButton from "./ResendConfirmationButton";
import { getEmailRedirectTo, markConfirmationEmailSent } from "./confirmationEmail";

const SignUp = () => {
  const { t, i18n } = useTranslation("auth");
  const navigate = useNavigate();
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    hub: "",
    weforumLink: "",
    password: "",
    confirmPassword: "",
  });

  const [error, setError] = useState("");
  const [passwordErrors, setPasswordErrors] = useState([]);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [isTermsOpen, setIsTermsOpen] = useState(false);
  const [successModalOpen, setSuccessModalOpen] = useState(false);
  // E-mail para onde o link de confirmação foi enviado (abre o modal)
  const [confirmEmailFor, setConfirmEmailFor] = useState("");

  const handleInputChange = (e) => {
    const { name, value } = e.target;

    if (name === "name") {
      const onlyLetters = value.replace(/[0-9]/g, "");
      setFormData({ ...formData, [name]: onlyLetters });
      return;
    }

    setFormData({ ...formData, [name]: value });
  };

  const handlePasswordChange = (e) => {
    const { name, value } = e.target;
    setFormData({ ...formData, [name]: value });

    if (name === "password") {
      const validation = validatePasswordStrength(value);
      setPasswordErrors(validation.errors);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (formData.password !== formData.confirmPassword) {
      setError(t("signup.errors.passwordMismatch"));
      logSecurityEvent("signup_password_mismatch", { email: formData.email });
      return;
    }

    const passwordValidation = validatePasswordStrength(formData.password);
    if (!passwordValidation.isValid) {
      const requirements = passwordValidation.errors
        .map((code) => t(`passwordRequirements.${code}`))
        .join(", ");
      setError(
        t("signup.errors.weakPassword", { requirements }),
      );
      logSecurityEvent("signup_weak_password", { email: formData.email });
      return;
    }

    if (!validateEmail(formData.email)) {
      setError(t("signup.errors.invalidEmail"));
      logSecurityEvent("signup_invalid_email", { email: formData.email });
      return;
    }

    // Opcional; mesma regra do CHECK do banco (https + weforum.org)
    const weforumLink = normalizeWeforumLink(formData.weforumLink);
    if (!isValidWeforumLink(weforumLink)) {
      setError(t("signup.errors.invalidWeforumLink"));
      return;
    }

    if (!acceptedTerms) {
      return;
    }

    const sanitizedData = {
      name: sanitizeInput(formData.name),
      email: formData.email.toLowerCase().trim(),
      hub: sanitizeInput(formData.hub),
      weforumLink,
      password: formData.password,
    };

    try {
      // O perfil (profiles + profile_contacts) é criado pelo gatilho do banco
      // a partir destes metadados (migration 20261210120000) — com "Confirm
      // email" ligado o signUp não devolve sessão, então o navegador não
      // consegue mais inserir nada. O e-mail de contato é sempre o de login.
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email: sanitizedData.email,
        password: sanitizedData.password,
        options: {
          emailRedirectTo: getEmailRedirectTo(),
          data: {
            full_name: sanitizedData.name,
            hub: sanitizedData.hub,
            weforum_link: sanitizedData.weforumLink || null,
            // Idioma em que a tela de cadastro está — e-mails (confirmação,
            // aprovação etc.) e notificações saem nele.
            preferred_language: SUPPORTED_LANGUAGES.includes(i18n.resolvedLanguage)
              ? i18n.resolvedLanguage
              : "en",
          },
        },
      });

      if (authError) {
        logSecurityEvent("signup_auth_failed", {
          email: sanitizedData.email,
          error: authError.message,
        });
        throw authError;
      }

      if (authData.session) {
        // "Confirm email" desligado: o Supabase já loga a conta. Garante que
        // o cadastro recém-criado não fique navegando com sessão ativa antes
        // da aprovação — só a tela de Login checa is_approved.
        clearListCaches();
        await supabase.auth.signOut();

        logSecurityEvent("signup_success", { email: sanitizedData.email });
        setSuccessModalOpen(true);
      } else {
        // "Confirm email" ligado: o Supabase mandou o link. Se o e-mail já
        // tinha conta, a resposta é igual de propósito (não revela quem é
        // cadastrado) — a tela também é a mesma.
        markConfirmationEmailSent(sanitizedData.email);
        logSecurityEvent("signup_confirmation_sent", { email: sanitizedData.email });
        setConfirmEmailFor(sanitizedData.email);
      }
    } catch (err) {
      setError(err.message || t("signup.errors.signupFailed"));
      logSecurityEvent("signup_error", {
        email: sanitizedData.email,
        error: err.message,
      });
    }
  };

  return (
    <div className="signup-page auth-split">
      <div className="signup-page-inner">
      <div className="login-side-photo">
        <img
          src={Megafone}
          alt=""
          className="corner-decor corner-decor--top-left"
          data-placeholder="foto-canto"
        />
        <img
          src={Boca}
          alt=""
          className="corner-decor corner-decor--top-right"
          data-placeholder="foto-canto"
        />
        <img
          src={Brain}
          alt=""
          className="corner-decor corner-decor--bottom-left"
          data-placeholder="foto-canto"
        />
        <img
          src={Lupa}
          alt=""
          className="corner-decor corner-decor--bottom-right"
          data-placeholder="foto-canto"
        />

        <div className="brand-wrapper">
          <div className="logo-placeholder">
            <span className="logo-text">GLOBAL SHAPERS</span>
          </div>
          <h1>
            Language <span>Exchange</span>
          </h1>
          <p>"From words to worlds"</p>
        </div>
      </div>

      <div className="login-side-form">
        <div className="form-container">
          <h2>{t("signup.title")}</h2>
          <p className="form-subtitle">
            {t("signup.subtitle")}
          </p>

          {error && <p className="error-message">{error}</p>}

          <form onSubmit={handleSubmit}>
            <div className="input-group">
              <label>{t("signup.fullNameLabel")}</label>
              <div className="input-wrapper">
                <User size={18} />
                <input
                  className="input"
                  name="name"
                  type="text"
                  value={formData.name}
                  onChange={handleInputChange}
                  required
                />
              </div>
              <p className="form-hint">{t("signup.fullNameHint")}</p>
            </div>

            <div className="input-group">
              <label>{t("signup.emailLabel")}</label>
              <div className="input-wrapper">
                <Mail size={18} />
                <input
                  className="input"
                  name="email"
                  type="email"
                  value={formData.email}
                  onChange={handleInputChange}
                  required
                />
              </div>
            </div>

            <div className="input-group">
              <label>{t("signup.hubLabel")}</label>
              <div className="input-wrapper">
                <MapPin size={18} />
                <input
                  className="input"
                  name="hub"
                  type="text"
                  value={formData.hub}
                  onChange={handleInputChange}
                  required
                />
              </div>
            </div>

            <div className="input-group">
              <label>{t("signup.weforumLinkLabel")}</label>
              <div className="input-wrapper">
                <Link2 size={18} />
                <input
                  className="input"
                  name="weforumLink"
                  type="text"
                  value={formData.weforumLink}
                  onChange={handleInputChange}
                />
              </div>
              <p className="form-hint">{t("signup.weforumLinkHint")}</p>
            </div>

            <div className="input-group">
              <label>{t("fields.password")}</label>
              <div className="input-wrapper">
                <Lock size={18} />
                <input
                  className="input"
                  name="password"
                  type="password"
                  value={formData.password}
                  onChange={handlePasswordChange}
                  required
                />
              </div>
              {passwordErrors.length > 0 && (
                <div className="password-requirements">
                  <p className="requirement-title">{t("signup.passwordRequirementsTitle")}</p>
                  <ul>
                    <li
                      className={
                        !passwordErrors.includes("minLength")
                          ? "met"
                          : ""
                      }
                    >
                      ✓ {t("passwordRequirements.minLength")}
                    </li>
                    <li
                      className={
                        !passwordErrors.includes("hasLetter")
                          ? "met"
                          : ""
                      }
                    >
                      ✓ {t("passwordRequirements.hasLetter")}
                    </li>
                    <li
                      className={
                        !passwordErrors.includes("hasNumber")
                          ? "met"
                          : ""
                      }
                    >
                      ✓ {t("passwordRequirements.hasNumber")}
                    </li>
                  </ul>
                </div>
              )}
            </div>

            <div className="input-group">
              <label>{t("fields.confirmPassword")}</label>
              <div className="input-wrapper">
                <Lock size={18} />
                <input
                  className="input"
                  name="confirmPassword"
                  type="password"
                  value={formData.confirmPassword}
                  onChange={handleInputChange}
                  required
                />
              </div>
            </div>

            <div className="terms-container">
              <label className="terms-checkbox">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                />
                <span>
                  {t("signup.acceptTermsPrefix")}{" "}
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setIsTermsOpen(true)}
                  >
                    {t("signup.termsLinkText")}
                  </button>
                </span>
              </label>
            </div>

            {!acceptedTerms && (
              <p className="terms-warning">
                {t("signup.termsRequired")}
              </p>
            )}

            <button
              type="submit"
              className="btn btn-primary"
              disabled={!acceptedTerms}
            >
              {t("signup.submit")}
            </button>
          </form>
          <p className="signup-prompt">
            {t("signup.hasAccountPrefix")} <Link to="/login">{t("signup.loginLink")}</Link>
          </p>
        </div>
      </div>
      </div>

      {isTermsOpen && (
        <div className="terms-modal-overlay">
          <div className="terms-modal">
            <div className="terms-modal-header">
              <h3>{t("signup.termsModal.title")}</h3>
              <button
                type="button"
                className="btn btn-ghost btn-ghost--icon"
                onClick={() => setIsTermsOpen(false)}
                aria-label={t("signup.termsModal.close")}
              >
                <X size={20} />
              </button>
            </div>

            <div className="terms-content">
              {/* Termos de Uso: carregados de
                  src/legal/terms-of-use.{lang}.md conforme o idioma atual —
                  ver TermsOfUseContent.jsx. */}
              <TermsOfUseContent />

              <hr style={{ margin: "20px 0", borderTop: "1px solid var(--color-border)" }} />

              {/* Política de Privacidade: texto legal final (LGPD), carregado
                  de src/legal/privacy-policy.{lang}.md conforme o idioma
                  atual — ver PrivacyPolicyContent.jsx. Não é mais um resumo
                  hardcoded aqui. */}
              <PrivacyPolicyContent />
            </div>

            <button
              type="button"
              className="btn btn-primary close-terms-btn"
              onClick={() => setIsTermsOpen(false)}
            >
              {t("signup.termsModal.close")}
            </button>
          </div>
        </div>
      )}

      {successModalOpen && (
        <div className="info-modal-overlay">
          <div className="info-modal-box">
            <h3>{t("signup.successModal.title")}</h3>
            <p>
              {t("signup.successModal.text")}
            </p>
            <button onClick={() => navigate("/")}>{t("common.gotIt")}</button>
          </div>
        </div>
      )}

      {confirmEmailFor && (
        <div className="info-modal-overlay">
          <div className="info-modal-box">
            <h3>{t("signup.checkEmail.title")}</h3>
            <p className="check-email-text">{t("signup.checkEmail.sentTo")}</p>
            <p className="check-email-address">
              <strong>{confirmEmailFor}</strong>
            </p>
            <p>{t("signup.checkEmail.text")}</p>
            <ResendConfirmationButton email={confirmEmailFor} />
            <button onClick={() => navigate("/")}>{t("common.gotIt")}</button>
          </div>
        </div>
      )}
    </div>
  );
};

export default SignUp;