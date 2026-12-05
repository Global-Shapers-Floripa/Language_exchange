import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { X, FilePlus, CircleSlash } from "lucide-react";
import PersonAvatar from "./PersonAvatar";
import CallInviteCard from "./CallInviteCard";
import { promptNotPracticed } from "./notPracticedPrompt";
import { formatCallDate, getBrowserTimeZone } from "../../utils/calendar";
import { timeZoneLabel } from "../../utils/timeZoneName";
import "./CallsSection.css";

const firstName = (fullName) => (fullName || "").trim().split(" ")[0];

// Seção "Calls" do topo da página Sessões (id="calls" fica no contêiner em Sessoes.jsx):
// convites recebidos pra responder, próximas calls e calls que já passaram.
// Não aparece quando não há nada pra mostrar. Cada convite (recebido,
// enviado ou confirmado) é um CallInviteCard — o mesmo cartão do chat.
const CallsSection = ({
  received,
  upcoming,
  past,
  onRespond,
  onCancel,
  onSayHi,
  onLogSession,
  onRefresh,
}) => {
  const { t, i18n } = useTranslation("partners");
  const { t: tc } = useTranslation("constants");
  // Perfil de quem recebeu um "Nenhum horário serve" meu — mantém a dica de
  // "mandar oi" visível depois que o convite sai da lista.
  const [declinedProfile, setDeclinedProfile] = useState(null);
  // Call cujo "Não pratiquei" está sendo salvo (desabilita os botões dela)
  const [savingOutcomeId, setSavingOutcomeId] = useState(null);

  if (received.length === 0 && upcoming.length === 0 && past.length === 0 && !declinedProfile) {
    return null;
  }

  const formatDate = (iso) => formatCallDate(iso, i18n.language);

  const languageNames = (codes) =>
    (codes || "")
      .split(",")
      .map((code) => code.trim())
      .filter(Boolean)
      .map((code) => tc(`languages.${code}`))
      .join(", ");

  const callMeta = (invite) =>
    [t("calls.minutes", { count: invite.duration_minutes }), languageNames(invite.languages)]
      .filter(Boolean)
      .join(" · ");

  // "Não pratiquei": fluxo compartilhado com o Início (notPracticedPrompt.js)
  const handleNotPracticed = (invite) =>
    promptNotPracticed(invite, t, {
      onSaving: (saving) => setSavingOutcomeId(saving ? invite.id : null),
      onRefresh,
    });

  const renderCard = (invite) => (
    <CallInviteCard
      key={invite.id}
      as="li"
      invite={invite}
      onRespond={onRespond}
      onCancel={onCancel}
      onDeclined={setDeclinedProfile}
      onRefresh={onRefresh}
      onLogSession={onLogSession}
    />
  );

  return (
    <section className="calls-section">
      {/* Título único da seção, no mesmo estilo de "Minhas sessões" logo abaixo */}
      <div className="calls-section-header">
        <h2 className="calls-section-title">{t("calls.upcoming")}</h2>
        <span className="calls-tz">{t("calls.timezone", { tz: timeZoneLabel(getBrowserTimeZone(), i18n.language) })}</span>
      </div>

      {/* ========================= */}
      {/* DICA DEPOIS DE RECUSAR */}
      {/* ========================= */}
      {declinedProfile && (
        <div className="calls-declined-hint">
          <p>{t("calls.declinedHint")}</p>
          <div className="calls-declined-actions">
            <button
              type="button"
              className="btn calls-btn-primary"
              onClick={() => {
                onSayHi(declinedProfile);
                setDeclinedProfile(null);
              }}
            >
              {t("calls.sayHi")}
            </button>
            <button
              type="button"
              className="calls-icon-btn"
              onClick={() => setDeclinedProfile(null)}
              aria-label={t("calls.dismiss")}
              title={t("calls.dismiss")}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* ========================= */}
      {/* CONVITES RECEBIDOS */}
      {/* ========================= */}
      {received.length > 0 && <ul className="calls-list">{received.map(renderCard)}</ul>}

      {/* ========================= */}
      {/* PRÓXIMAS CALLS (+ convites enviados aguardando) */}
      {/* ========================= */}
      {upcoming.length > 0 && (
        <div className="calls-group">
          <ul className="calls-list">{upcoming.map(renderCard)}</ul>
        </div>
      )}

      {/* ========================= */}
      {/* CALLS QUE JÁ PASSARAM */}
      {/* ========================= */}
      {past.length > 0 && (
        <div className="calls-group">
          <h3 className="calls-group-title">{t("calls.past")}</h3>
          <ul className="calls-list">
            {past.map((invite) => (
              <li key={invite.id} className="call-item call-item--past">
                <div className="call-item-person">
                  <PersonAvatar
                    photoUrl={invite.otherProfile?.photo_url}
                    seed={invite.otherProfile?.id}
                    name={invite.otherProfile?.full_name}
                    size={40}
                  />
                  <div className="call-item-text">
                    <strong>
                      {t("calls.didYouPractice", { name: firstName(invite.otherProfile?.full_name) })}
                    </strong>
                    <span>{`${formatDate(invite.chosen_time)} · ${callMeta(invite)}`}</span>
                  </div>
                </div>
                <div className="call-item-actions call-item-actions--even">
                  <button
                    type="button"
                    className="btn calls-btn-primary"
                    onClick={() => onLogSession(invite)}
                    disabled={savingOutcomeId === invite.id}
                  >
                    <FilePlus size={16} />
                    {t("calls.logSession")}
                  </button>
                  <button
                    type="button"
                    className="btn calls-btn-secondary"
                    onClick={() => handleNotPracticed(invite)}
                    disabled={savingOutcomeId === invite.id}
                  >
                    <CircleSlash size={16} />
                    {t("calls.notPracticed")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};

export default CallsSection;
