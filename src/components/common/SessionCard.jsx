import React from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeftRight, Globe2, Lock, Heart } from "lucide-react";
import PersonAvatar from "./PersonAvatar";
import { getFlagUrl } from "../../utils/countryFlag";
import "./SessionCard.css";

// Card de sessão compartilhado entre Comunidade.jsx (feed público) e
// Sessoes.jsx (Minhas Sessões) — mesmo layout nos dois lugares: a foto é o
// destaque, com a "legenda" dos dois participantes sobre a parte de baixo
// dela (degradê escuro), e uma linha só embaixo com data · duração, idiomas
// e curtidas. Sem foto, um fundo com as cores da plataforma no lugar.
// Extraído pra não duplicar esse layout, mesmo cuidado já tomado com
// matchService.js/usePartners.js.
const AVATAR_SIZE = {
  md: 60,
  lg: 88,
};

const SessionCardPerson = ({ person, size = "md" }) => {
  const flagUrl = getFlagUrl(person.countryCode);
  const sizeModifier = size === "lg" ? " session-card-person--lg" : "";

  return (
    <div className={`session-card-person${sizeModifier}`}>
      <PersonAvatar
        photoUrl={person.photoUrl}
        seed={person.id}
        name={person.name}
        size={AVATAR_SIZE[size]}
        className="session-card-person-avatar"
      />
      <p className="session-card-person-name">{person.name}</p>
      {person.hub && <p className="session-card-person-hub">{person.hub}</p>}
      {flagUrl && (
        <img
          src={flagUrl}
          alt={person.countryCode}
          className="session-card-person-flag"
        />
      )}
    </div>
  );
};

// Bloco "os dois participantes + ícone de troca no meio", reaproveitado
// também pelos modais de detalhe (Sessoes.jsx e CommunitySessionModal) pra
// não duplicar esse layout fora do card. `size="lg"` dá mais destaque a esse
// bloco dentro dos modais de detalhe, sem afetar o card da lista/grade, que
// continua usando o tamanho padrão ("md").
export const SessionCardPeople = ({ personA, personB, size = "md" }) => (
  <div
    className={`session-card-v2-people${size === "lg" ? " session-card-v2-people--lg" : ""}`}
  >
    <SessionCardPerson person={personA} size={size} />
    <span
      className={`session-card-v2-swap-icon${size === "lg" ? " session-card-v2-swap-icon--lg" : ""}`}
    >
      <ArrowLeftRight size={size === "lg" ? 24 : 18} />
    </span>
    <SessionCardPerson person={personB} size={size} />
  </div>
);

// =========================
// LEGENDA SOBRE A FOTO (só no card)
// =========================
// Idiomas visíveis no card; o resto vira "+N" (o detalhe mostra todos)
const MAX_CARD_LANGUAGES = 2;

const SessionCardCaptionPerson = ({ person, align = "left" }) => {
  const flagUrl = getFlagUrl(person.countryCode);
  // "N/A" é o valor de quando o hub não veio (usePublicSessions/useSessions)
  const hub = person.hub && person.hub !== "N/A" ? person.hub : "";

  return (
    <div className={`session-card-caption-person session-card-caption-person--${align}`}>
      <PersonAvatar
        photoUrl={person.photoUrl}
        seed={person.id}
        name={person.name}
        size={26}
        className="session-card-caption-avatar"
      />
      <div className="session-card-caption-text">
        <span className="session-card-caption-name">{person.name}</span>
        {(flagUrl || hub) && (
          <span className="session-card-caption-place">
            {flagUrl && <img src={flagUrl} alt={person.countryCode} />}
            {hub && <span>{hub}</span>}
          </span>
        )}
      </div>
    </div>
  );
};

// Recebe `t` (useTranslation "dashboard") porque é definida fora do
// componente, sem acesso direto ao hook.
const getStatusBadges = (t) => ({
  pending: {
    label: t("sessions.visibility.pendingShort"),
    className: "session-card-badge--pending",
  },
  public: {
    label: t("sessions.visibility.public"),
    className: "session-card-badge--public",
    icon: Globe2,
  },
  private: {
    label: t("sessions.visibility.private"),
    className: "session-card-badge--private",
    icon: Lock,
  },
});

const SessionCard = ({
  photoUrl,
  personA,
  personB,
  date,
  duration,
  languages,
  statusBadge,
  reaction,
  onClick,
}) => {
  const { t } = useTranslation("dashboard");
  const languageList = (languages || "")
    .split(",")
    .map((lang) => lang.trim())
    .filter(Boolean);

  const badge = statusBadge ? getStatusBadges(t)[statusBadge] : null;
  const BadgeIcon = badge?.icon;

  const visibleLanguages = languageList.slice(0, MAX_CARD_LANGUAGES);
  const hiddenLanguages = languageList.length - visibleLanguages.length;

  return (
    <div
      className="card card--session card--hoverable session-card-v2"
      onClick={onClick}
    >
      <div className={`session-card-v2-photo${photoUrl ? "" : " session-card-v2-photo--empty"}`}>
        {photoUrl && <img src={photoUrl} alt={t("sessions.sessionCardPhotoAlt")} loading="lazy" />}

        {badge && (
          <span className={`session-card-badge ${badge.className}`}>
            {BadgeIcon && <BadgeIcon size={14} />}
            {badge.label}
          </span>
        )}

        <div className="session-card-caption">
          <SessionCardCaptionPerson person={personA} />
          <span className="session-card-caption-swap" aria-hidden="true">
            <ArrowLeftRight size={16} />
          </span>
          <SessionCardCaptionPerson person={personB} align="right" />
        </div>
      </div>

      <div className="session-card-v2-info">
        <span className="session-card-v2-meta">
          {date} · {duration} min
        </span>

        {languageList.length > 0 && (
          <span className="session-card-v2-languages" title={languageList.join(", ")}>
            {visibleLanguages.map((lang, index) => (
              <span key={index} className="lang-badge">
                {lang}
              </span>
            ))}
            {hiddenLanguages > 0 && <span className="lang-badge">+{hiddenLanguages}</span>}
          </span>
        )}

        {reaction && (
          <button
            type="button"
            className={`session-card-v2-reaction${reaction.likedByMe ? " session-card-v2-reaction--liked" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              reaction.onToggle();
            }}
            aria-label={t(
              reaction.likedByMe ? "reactions.unlikeAria" : "reactions.likeAria",
            )}
          >
            <Heart size={14} fill={reaction.likedByMe ? "currentColor" : "none"} />
            {reaction.count > 0 && <span>{reaction.count}</span>}
          </button>
        )}
      </div>
    </div>
  );
};

export default SessionCard;
