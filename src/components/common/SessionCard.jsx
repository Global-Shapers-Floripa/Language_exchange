import React, { useEffect, useRef, useState } from "react";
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
  compact: 48,
};

const SessionCardPerson = ({ person, size = "md" }) => {
  const flagUrl = getFlagUrl(person.countryCode);
  const sizeModifier = size === "md" ? "" : ` session-card-person--${size}`;

  // Compacto (modal da Comunidade): bandeira pequena + hub numa linha só
  if (size === "compact") {
    return (
      <div className={`session-card-person${sizeModifier}`}>
        <PersonAvatar
          photoUrl={person.photoUrl}
          seed={person.id}
          name={person.name}
          size={AVATAR_SIZE.compact}
          className="session-card-person-avatar"
        />
        <p className="session-card-person-name">{person.name}</p>
        {(flagUrl || person.hub) && (
          <p className="session-card-person-place">
            {flagUrl && <img src={flagUrl} alt={person.countryCode} />}
            {person.hub && <span>{person.hub}</span>}
          </p>
        )}
      </div>
    );
  }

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
// continua usando o tamanho padrão ("md"). `size="compact"` é a versão
// enxuta do modal da Comunidade (avatar menor, bandeira + hub numa linha).
export const SessionCardPeople = ({ personA, personB, size = "md" }) => (
  <div
    className={`session-card-v2-people${size === "md" ? "" : ` session-card-v2-people--${size}`}`}
  >
    <SessionCardPerson person={personA} size={size} />
    <span
      className={`session-card-v2-swap-icon${size === "md" ? "" : ` session-card-v2-swap-icon--${size}`}`}
    >
      <ArrowLeftRight size={size === "lg" ? 24 : 18} />
    </span>
    <SessionCardPerson person={personB} size={size} />
  </div>
);

// =========================
// LEGENDA SOBRE A FOTO (só no card)
// =========================
const SessionCardCaptionPerson = ({ person }) => {
  const flagUrl = getFlagUrl(person.countryCode);
  // "N/A" é o valor de quando o hub não veio (usePublicSessions/useSessions)
  const hub = person.hub && person.hub !== "N/A" ? person.hub : "";

  return (
    <div className="session-card-caption-person">
      <PersonAvatar
        photoUrl={person.photoUrl}
        seed={person.id}
        name={person.name}
        size={38}
        className="session-card-caption-avatar"
      />
      <span className="session-card-caption-name">{person.name}</span>
      {(flagUrl || hub) && (
        <span className="session-card-caption-place">
          {flagUrl && <img src={flagUrl} alt={person.countryCode} />}
          {hub && <span>{hub}</span>}
        </span>
      )}
    </div>
  );
};

// =========================
// IDIOMAS (só chips inteiros)
// =========================
// Até MAX_CARD_LANGUAGES chips com o nome inteiro (nunca cortado) e o resto
// vira "+N" (o detalhe mostra todos). Quantos cabem depende da largura do
// card, então mede: uma cópia invisível de cada chip (normal e menor) fica
// no próprio contêiner e, a cada mudança de largura, escolhe a maior
// combinação que cabe. Se nem um chip inteiro couber, usa a fonte menor.
const MAX_CARD_LANGUAGES = 2;
const CHIP_GAP = 4;

const pickLanguageFit = (container, total) => {
  const available = container.clientWidth;
  const widthOf = (variant, key) =>
    container.querySelector(`[data-measure="${variant}-${key}"]`)?.offsetWidth || 0;
  const fits = (variant, visible) => {
    const hidden = total - visible;
    const chips = [...Array(visible).keys()].map((i) => widthOf(variant, i));
    if (hidden > 0) chips.push(widthOf(variant, `plus${hidden}`));
    const width = chips.reduce((sum, w) => sum + w, 0) + CHIP_GAP * (chips.length - 1);
    return width <= available;
  };

  const max = Math.min(total, MAX_CARD_LANGUAGES);
  for (let visible = max; visible >= 1; visible -= 1) {
    if (fits("normal", visible)) return { visible, compact: false };
  }
  for (let visible = max; visible >= 1; visible -= 1) {
    if (fits("compact", visible)) return { visible, compact: true };
  }
  return { visible: 1, compact: true };
};

const SessionCardLanguages = ({ languages }) => {
  const containerRef = useRef(null);
  const total = languages.length;
  const max = Math.min(total, MAX_CARD_LANGUAGES);
  const [fit, setFit] = useState({ visible: max, compact: false });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    let active = true;
    const measure = () => {
      if (!active) return;
      const next = pickLanguageFit(container, total);
      setFit((prev) =>
        prev.visible === next.visible && prev.compact === next.compact ? prev : next,
      );
    };
    // O ResizeObserver também avisa logo ao começar a observar; a fonte do
    // site (Poppins) pode chegar depois e mudar a largura dos chips
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    document.fonts?.ready.then(measure);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [total]);

  const hidden = total - fit.visible;
  const plusCounts = [...new Set([...Array(max).keys()].map((i) => total - (i + 1)))].filter(
    (n) => n > 0,
  );
  const measureChips = (variant) => (
    <>
      {languages.slice(0, max).map((lang, index) => (
        <span key={index} className="lang-badge" data-measure={`${variant}-${index}`}>
          {lang}
        </span>
      ))}
      {plusCounts.map((n) => (
        <span key={`plus${n}`} className="lang-badge lang-badge--more" data-measure={`${variant}-plus${n}`}>
          +{n}
        </span>
      ))}
    </>
  );

  return (
    <span
      ref={containerRef}
      className={`session-card-v2-languages${fit.compact ? " session-card-v2-languages--compact" : ""}`}
      title={languages.join(", ")}
    >
      {languages.slice(0, fit.visible).map((lang, index) => (
        <span key={index} className="lang-badge">
          {lang}
        </span>
      ))}
      {hidden > 0 && <span className="lang-badge lang-badge--more">+{hidden}</span>}

      <span className="session-card-v2-languages-measure" aria-hidden="true">
        {measureChips("normal")}
      </span>
      <span
        className="session-card-v2-languages-measure session-card-v2-languages-measure--compact"
        aria-hidden="true"
      >
        {measureChips("compact")}
      </span>
    </span>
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
          <SessionCardCaptionPerson person={personB} />
        </div>
      </div>

      <div className="session-card-v2-info">
        <span className="session-card-v2-meta">
          {date} · {duration} min
        </span>

        {languageList.length > 0 ? (
          // key: lista nova = medição do zero
          <SessionCardLanguages key={languageList.join(",")} languages={languageList} />
        ) : (
          <span className="session-card-v2-languages" />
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
