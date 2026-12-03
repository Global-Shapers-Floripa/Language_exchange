// Link do perfil da pessoa no WeForum ou no site do Global Shapers
// (profile_contacts.weforum_link). Mesma regra do CHECK do banco (migration
// 20261209120000_url_checks.sql): https e domínio (ou subdomínio) de
// weforum.org ou globalshapers.org — ex.: https://my.weforum.org/...,
// https://www.globalshapers.org/member-details/... —, até 500 caracteres.
const PROFILE_LINK_REGEX =
  /^https:\/\/([a-z0-9-]+\.)*(weforum|globalshapers)\.org(\/[^\s"'<>]*)?$/i;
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
  value == null || (value.length <= MAX_LENGTH && PROFILE_LINK_REGEX.test(value));
