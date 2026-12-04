// Link da videochamada: colado/trocado no cartão de uma call confirmada (RPC
// set_call_meeting_link) e o link opcional de "Propor horário". Mesma regra
// da função e da policy de INSERT de call_invites no banco — migration
// 20261215120000_call_meeting_link_change.sql; se mudar aqui, mudar lá também.
//
// Só domínios de videochamada conhecidos (e não qualquer https): o link vira
// o botão "Entrar na call" no cartão da outra pessoa, então não dá pra usar
// esse campo para mandar um link qualquer com cara de botão oficial do site.
export const MEETING_LINK_MAX_LENGTH = 500;

const MEETING_LINK_PATTERN =
  /^https:\/\/(meet\.google\.com|meet\.jit\.si|([a-z0-9-]+\.)*zoom\.us|teams\.microsoft\.com|teams\.live\.com)([/?#][^\s<>"'\\]*)?$/i;

export const normalizeMeetingLink = (value) => (value || "").trim();

export const isValidMeetingLink = (value) => {
  const link = normalizeMeetingLink(value);
  return (
    link.length > 0 &&
    link.length <= MEETING_LINK_MAX_LENGTH &&
    MEETING_LINK_PATTERN.test(link)
  );
};

export const GOOGLE_MEET_HOME_URL = "https://meet.google.com/";
