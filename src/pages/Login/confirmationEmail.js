// Apoio ao e-mail de confirmação de cadastro ("Confirm email" do Supabase
// Auth) — usado pelo SignUp, pelo Login e por ResendConfirmationButton.

// Espera mínima entre reenvios — mesmo intervalo por pessoa que o Supabase
// Auth impõe; reenviar antes disso só devolveria erro 429.
export const RESEND_COOLDOWN_SECONDS = 60;

// Para onde o link de confirmação leva (precisa estar em Redirect URLs no
// painel do Supabase). Ver EmailConfirmed.jsx.
export const getEmailRedirectTo = () => `${window.location.origin}/email-confirmed`;

// Último envio por e-mail, em memória: a espera continua contando se a
// pessoa sair do cadastro e for para o login (o mesmo padrão de
// useCache.js — variável de módulo, não estado).
const lastSentAt = new Map();

export const normalizeEmail = (email) => (email || "").trim().toLowerCase();

export const markConfirmationEmailSent = (email) => {
  lastSentAt.set(normalizeEmail(email), Date.now());
};

export const resendSecondsLeft = (email) => {
  const sentAt = lastSentAt.get(normalizeEmail(email));
  if (!sentAt) return 0;
  const elapsed = Math.floor((Date.now() - sentAt) / 1000);
  return Math.max(0, RESEND_COOLDOWN_SECONDS - elapsed);
};
