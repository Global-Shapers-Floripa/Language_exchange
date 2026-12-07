import React from "react";
import { useTranslation } from "react-i18next";
import { CalendarPlus, Clock, MessageCircle, Star } from "lucide-react";
import { COUNTRIES } from "../../constants/countries";
import { getLanguageCodeByName } from "../../constants/languages";
import PersonAvatar from "./PersonAvatar";
import LookingForQuote from "./LookingForQuote";
import { getFlagUrl } from "../../utils/countryFlag";
import { parseLanguageString, formatLanguageLabel } from "../../utils/languageLevel";
import "./explore-partner-card.css";

// Card do Explorar, do "Comece uma conversa esta semana" do Início e de "Minhas
// conexões".
//
// O card inteiro abre o perfil (onOpen). O nome é um botão de verdade (para
// teclado/leitor de tela); o resto do card só estende a área de clique.
// O botão de ação não propaga o clique.
//
// action (opcional):
//   { state: "invite" | "pending" | "connected", onClick }
// onLogSession (opcional, "Minhas conexões"): botão quadrado de calendário
//   ao lado do principal — abre o registro de sessão com a pessoa.
// favorite (opcional, "Minhas conexões"): { active, onToggle } — estrela no
//   canto superior esquerdo da foto (o selo de match fica no direito).
const MAX_LANGUAGES = 2;

// Idiomas que combinam comigo primeiro, o resto na ordem atual. `matches`
// vem do calculateMatch (nomes em minúsculas).
const orderByMatch = (languages, matches) => {
  const wanted = new Set(matches || []);
  return [
    ...languages.filter((lang) => wanted.has(lang.name.toLowerCase())),
    ...languages.filter((lang) => !wanted.has(lang.name.toLowerCase())),
  ];
};

const ExplorePartnerCard = ({ partner, onOpen, action, onLogSession, favorite }) => {
  const { t } = useTranslation("constants");
  const { t: tp } = useTranslation("partners");

  const speaks = orderByMatch(
    partner.speaksArray || parseLanguageString(partner.speaks),
    partner.teachesWhatILearn,
  );
  const learns = orderByMatch(
    partner.learnsArray || parseLanguageString(partner.learns),
    partner.learnsWhatISpeak,
  );

  // profiles.speaks/learns guardam o NOME em português — traduz só a exibição
  const languageLabel = (item) => {
    const code = getLanguageCodeByName(item.name);
    return formatLanguageLabel(code ? { ...item, name: t(`languages.${code}`) } : item);
  };

  const renderLanguages = (languages, color) => {
    if (languages.length === 0) {
      return <span className="explore-card-empty">{tp("card.notInformed")}</span>;
    }
    const visible = languages.slice(0, MAX_LANGUAGES);
    const hidden = languages.length - visible.length;
    return (
      <>
        {visible.map((lang) => (
          <span key={lang.name} className={`explore-card-chip explore-card-chip--${color}`}>
            {languageLabel(lang)}
          </span>
        ))}
        {hidden > 0 && (
          <span className="explore-card-chip explore-card-chip--more">+{hidden}</span>
        )}
      </>
    );
  };

  const countryObj = COUNTRIES.find((c) => c.code === partner.country);
  const countryName = countryObj ? t(`countries.${countryObj.code}`) : "";
  const flagUrl = getFlagUrl(partner.country);
  const location = [
    `${tp("card.hub")} ${partner.hub || tp("card.notDefined")}`,
    countryName,
  ]
    .filter(Boolean)
    .join(" · ");

  const lookingFor = partner.looking_for?.trim();

  const open = () => onOpen?.();

  const renderAction = () => {
    if (!action) return null;
    const stop = (e) => {
      e.stopPropagation();
      action.onClick();
    };

    if (action.state === "connected") {
      return (
        <button
          type="button"
          className="btn btn-connected explore-card-btn"
          aria-label={tp("card.actions.chat")}
          onClick={stop}
        >
          <MessageCircle size={16} aria-hidden="true" />
          <span className="explore-card-btn-label">{tp("card.actions.chat")}</span>
        </button>
      );
    }
    if (action.state === "pending") {
      // Pedido enviado: visual de .btn-secondary desativado, mas continua
      // clicável (abre o perfil, onde dá para cancelar o pedido)
      return (
        <button
          type="button"
          className="btn btn-secondary explore-card-btn explore-card-btn--pending"
          aria-disabled="true"
          onClick={stop}
        >
          <Clock size={16} aria-hidden="true" />
          <span className="explore-card-btn-label">{tp("card.actions.pending")}</span>
        </button>
      );
    }
    return (
      <button type="button" className="btn btn-accent explore-card-btn" onClick={stop}>
        <MessageCircle size={16} aria-hidden="true" />
        <span className="explore-card-btn-label">{tp("card.actions.invite")}</span>
      </button>
    );
  };

  return (
    <article className="explore-card" onClick={open}>
      <div className="explore-card-photo">
        <PersonAvatar
          photoUrl={partner.photo_url}
          seed={partner.id}
          name={partner.full_name}
          className="explore-card-photo-img"
          clickable={false}
          fallback="initials"
        />

        {favorite && (
          <button
            type="button"
            className="explore-card-favorite"
            aria-pressed={favorite.active}
            aria-label={favorite.active ? tp("card.removeFavorite") : tp("card.addFavorite")}
            title={favorite.active ? tp("card.removeFavorite") : tp("card.addFavorite")}
            onClick={(e) => {
              e.stopPropagation();
              favorite.onToggle();
            }}
          >
            <Star size={15} aria-hidden="true" fill={favorite.active ? "currentColor" : "none"} />
          </button>
        )}

        {typeof partner.matchScore === "number" && (
          <span
            className={`explore-card-match${partner.matchScore === 100 ? " explore-card-match--full" : ""}`}
            title={tp("card.matchScoreTooltip")}
          >
            {tp("card.matchScore", { score: partner.matchScore })}
          </span>
        )}

        <div className="explore-card-overlay">
          <button
            type="button"
            className="explore-card-name"
            onClick={(e) => {
              e.stopPropagation();
              open();
            }}
          >
            {partner.full_name}
          </button>
          <p className="explore-card-location" title={location}>
            {flagUrl && <img src={flagUrl} alt="" className="explore-card-flag" />}
            <span>{location}</span>
          </p>
        </div>
      </div>

      <div className="explore-card-body">
        <div className="explore-card-languages">
          <span className="explore-card-label">{tp("card.speaks")}</span>
          <div className="explore-card-chips">{renderLanguages(speaks, "speaks")}</div>
        </div>

        <div className="explore-card-languages">
          <span className="explore-card-label">{tp("card.learns")}</span>
          <div className="explore-card-chips">{renderLanguages(learns, "learns")}</div>
        </div>

        {lookingFor && <LookingForQuote text={lookingFor} clamp />}

        {action && (
          <div className={`explore-card-footer${onLogSession ? " explore-card-footer--with-icon" : ""}`}>
            {renderAction()}
            {onLogSession && (
              <button
                type="button"
                className="btn btn-icon explore-card-icon-btn"
                aria-label={tp("card.actions.logSession")}
                title={tp("card.actions.logSession")}
                onClick={(e) => {
                  e.stopPropagation();
                  onLogSession();
                }}
              >
                <CalendarPlus size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
};

export default ExplorePartnerCard;
