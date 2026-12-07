import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MessageCircle } from "lucide-react";
import PersonAvatar from "../../components/common/PersonAvatar";
import { calculateMatch } from "../../services/matchService";
import { getLanguageCodeByName } from "../../constants/languages";
import { parseLanguageString } from "../../utils/languageLevel";

// =========================
// BLOCO "BORA MARCAR?" (Início)
// =========================
// Conexões aceitas sem nenhuma sessão registrada (em qualquer direção) e
// sem call confirmada no futuro — a lista vem pronta de useHomeData, mais
// recentes primeiro. Mostra no máximo 2; o resto fica no "Ver todas".
// "Conversar" abre o chat com a pessoa (como em "Minhas conexões").
const MAX_ROWS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

const ScheduleCard = ({ connections, myProfile }) => {
  const navigate = useNavigate();
  const { t } = useTranslation("dashboard");
  const { t: tc } = useTranslation("constants");
  const { t: tp } = useTranslation("partners");
  // "Agora" fixo da montagem — basta para contar dias
  const [now] = useState(() => Date.now());

  if (connections.length === 0) return null;

  // calculateMatch devolve os nomes em minúsculas; volta ao nome salvo no
  // perfil (em português) para achar o código e traduzir
  const translateLanguage = (lowerName, profileList) => {
    const original = parseLanguageString(profileList).find(
      (item) => item.name.toLowerCase() === lowerName,
    )?.name;
    const code = original && getLanguageCodeByName(original);
    return code ? tc(`languages.${code}`) : original || lowerName;
  };

  // "{o que ela me ensina} ↔ {o que ela aprende e eu falo}"
  const languagePair = (profile) => {
    if (!myProfile) return "";
    const { teachesWhatILearn, learnsWhatISpeak } = calculateMatch(myProfile, profile);
    const teaches = teachesWhatILearn[0] && translateLanguage(teachesWhatILearn[0], profile.speaks);
    const learns = learnsWhatISpeak[0] && translateLanguage(learnsWhatISpeak[0], profile.learns);
    return [teaches, learns].filter(Boolean).join(" ↔ ");
  };

  // Data do aceite (connection_requests.accepted_at) só existe para aceites
  // depois da migration do sininho; sem ela, mostra o hub da pessoa
  const connectedLabel = (connection) => {
    if (!connection.acceptedAt) return connection.profile.hub || "";
    const days = Math.max(0, Math.floor((now - new Date(connection.acceptedAt).getTime()) / DAY_MS));
    return days === 0
      ? t("home.schedule.connectedToday")
      : t("home.schedule.connectedDaysAgo", { count: days });
  };

  const visible = connections.slice(0, MAX_ROWS);

  return (
    <section className="home-schedule">
      <p className="home-kicker">{t("home.schedule.title")}</p>
      <p className="home-schedule-intro">
        {t("home.schedule.intro", { count: connections.length })}
      </p>

      <ul className="home-schedule-list">
        {visible.map((connection) => {
          const { profile } = connection;
          const details = [languagePair(profile), connectedLabel(connection)]
            .filter(Boolean)
            .join(" · ");
          return (
            <li key={connection.id} className="home-schedule-row">
              <PersonAvatar
                photoUrl={profile.photo_url}
                seed={profile.id}
                name={profile.full_name}
                size={40}
              />
              <div className="home-schedule-text">
                <strong>{profile.full_name}</strong>
                {details && <span>{details}</span>}
              </div>
              <button
                type="button"
                className="btn btn-secondary home-schedule-chat"
                onClick={() => navigate(`/messages/${profile.id}`)}
              >
                <MessageCircle size={15} aria-hidden="true" />
                {tp("card.actions.chat")}
              </button>
            </li>
          );
        })}
      </ul>

      {connections.length > MAX_ROWS && (
        <Link className="home-link" to="/partners?tab=connections">
          {t("home.schedule.seeAll", { count: connections.length })}
        </Link>
      )}
    </section>
  );
};

export default ScheduleCard;
