// Link do perfil no WeForum (profile_contacts.weforum_link). Mesma regra do
// CHECK do banco (migration 20261209120000_url_checks.sql): https e domínio
// weforum.org (my.weforum.org, toplink.weforum.org etc.), até 500 caracteres.
const WEFORUM_LINK_REGEX = /^https:\/\/([a-z0-9-]+\.)*weforum\.org(\/[^\s"'<>]*)?$/i;
const MAX_LENGTH = 500;

// Arruma os jeitos comuns de colar o link (espaços, sem "https://", com
// "http://"). Vazio vira null: o banco guarda "sem link" como NULL, não "".
export const normalizeWeforumLink = (value) => {
  const trimmed = (value || "").trim();
  if (!trimmed) return null;
  return `https://${trimmed.replace(/^https?:\/\//i, "")}`;
};

// null (sem link) é válido — o campo é opcional
export const isValidWeforumLink = (value) =>
  value == null || (value.length <= MAX_LENGTH && WEFORUM_LINK_REGEX.test(value));
