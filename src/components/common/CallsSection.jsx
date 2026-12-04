import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { X, FilePlus, CircleSlash } from "lucide-react";
import Swal from "sweetalert2";
import PersonAvatar from "./PersonAvatar";
import CallInviteCard from "./CallInviteCard";
import { recordCallOutcome } from "../../hooks/useCallInvites";
import { formatCallDate, getBrowserTimeZone } from "../../utils/calendar";
import { timeZoneLabel } from "../../utils/timeZoneName";
import "./CallsSection.css";

const firstName = (fullName) => (fullName || "").trim().split(" ")[0];

// Motivos do "Não pratiquei" — mesmos valores do CHECK de
// call_outcomes.reason (migration 20261213120000_call_outcomes.sql)
const NOT_PRACTICED_REASONS = [
  "outro_nao_apareceu",
  "eu_nao_pude",
  "remarcamos",
  "problema_tecnico",
  "outro",
];
const OTHER_REASON_MAX_LENGTH = 300;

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

  // =========================
  // "NÃO PRATIQUEI"
  // =========================
  // Pop-up em dois passos: motivo (escolha única) e, só em "Outro", um texto
  // opcional. titleText/text (nunca title/html): o nome vem do perfil e o
  // i18next não escapa nada. Os rótulos dos motivos são textos fixos nossos.
  const handleNotPracticed = async (invite) => {
    const name = firstName(invite.otherProfile?.full_name);

    const { isConfirmed, value: reason } = await Swal.fire({
      titleText: t("calls.notPracticedTitle", { name }),
      text: t("calls.notPracticedHint", { name }),
      input: "radio",
      inputOptions: Object.fromEntries(
        NOT_PRACTICED_REASONS.map((key) => [key, t(`calls.notPracticedReasons.${key}`)]),
      ),
      inputValidator: (value) => (value ? undefined : t("calls.notPracticedChoose")),
      showCancelButton: true,
      confirmButtonText: t("calls.notPracticedNext"),
      cancelButtonText: t("calls.keep"),
      confirmButtonColor: "#0B0829",
      customClass: { input: "calls-outcome-radios" },
    });
    if (!isConfirmed || !reason) return;

    let reasonText = null;
    if (reason === "outro") {
      const otherResult = await Swal.fire({
        titleText: t("calls.notPracticedOtherTitle"),
        input: "textarea",
        inputPlaceholder: t("calls.notPracticedOtherPlaceholder"),
        inputAttributes: { maxlength: String(OTHER_REASON_MAX_LENGTH) },
        showCancelButton: true,
        confirmButtonText: t("calls.notPracticedSend"),
        cancelButtonText: t("calls.keep"),
        confirmButtonColor: "#0B0829",
      });
      if (!otherResult.isConfirmed) return;
      reasonText = (otherResult.value || "").trim().slice(0, OTHER_REASON_MAX_LENGTH) || null;
    }

    setSavingOutcomeId(invite.id);
    try {
      await recordCallOutcome(invite.id, reason, reasonText);
      onRefresh?.();
      Swal.fire({ text: t("calls.notPracticedThanks"), icon: "success", confirmButtonColor: "#0B0829" });
    } catch (err) {
      // 23505 = já respondida (outra aba/aparelho): só tira da lista
      if (err?.code === "23505") {
        onRefresh?.();
        return;
      }
      console.error("Erro ao salvar \"Não pratiquei\":", err);
      Swal.fire({ text: t("calls.notPracticedError"), icon: "error", confirmButtonColor: "#0B0829" });
    } finally {
      setSavingOutcomeId(null);
    }
  };

  const renderCard = (invite) => (
    <CallInviteCard
      key={invite.id}
      as="li"
      invite={invite}
      onRespond={onRespond}
      onCancel={onCancel}
      onDeclined={setDeclinedProfile}
      onRefresh={onRefresh}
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
