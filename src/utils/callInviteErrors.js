// respond_call_invite / cancel_call_invite lançam todas as recusas com o
// mesmo código genérico (P0001) — só o texto diferencia o motivo (ver
// migration 20261015120000_add_call_invites.sql). Estes são os casos em que
// o convite mudou de estado enquanto a página estava aberta:
// - "Esse horário já passou" (respond)
// - "Este convite não está mais pendente" (respond: já confirmado/recusado/cancelado)
// - "Este convite não pode mais ser cancelado" (cancel: já cancelado/recusado)
// - "Esta call já aconteceu" (cancel: a call confirmada já terminou)
// Se mudar algum desses textos na migration, atualizar aqui também.
// Usado pelo CallInviteCard e pelo card da próxima call do Início.
const STALE_ERROR_PATTERNS = [
  { match: "já passou", key: "callInvites.slotPast" },
  { match: "não está mais pendente", key: "callInvites.alreadyChanged" },
  { match: "não pode mais ser cancelado", key: "callInvites.alreadyChanged" },
  { match: "já aconteceu", key: "callInvites.alreadyChanged" },
];

// Chave de tradução (namespace "partners") da mensagem específica, ou null
// se o erro é desconhecido
export const getStaleErrorKey = (err) =>
  STALE_ERROR_PATTERNS.find(({ match }) => (err?.message || "").includes(match))?.key ||
  null;
