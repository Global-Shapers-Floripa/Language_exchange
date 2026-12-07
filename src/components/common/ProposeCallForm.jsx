import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2, Video, ExternalLink, X } from "lucide-react";
import { fireAlert } from "../../utils/alerts";
import { supabase } from "../../services/supabaseClient";
import { getLanguageCodeByName } from "../../constants/languages";
import { parseLanguageString } from "../../utils/languageLevel";
import {
  generateJitsiLink,
  getBrowserTimeZone,
  nowAsDateTimeLocal,
} from "../../utils/calendar";
import { timeZoneLabel } from "../../utils/timeZoneName";
import {
  MEETING_LINK_MAX_LENGTH,
  isValidMeetingLink,
  normalizeMeetingLink,
} from "../../utils/meetingLink";
import { notifyCallInvite } from "../../hooks/useCallInvites";
import { requestPushInvite } from "../../utils/push";
import "./ProposeCallForm.css";

const MAX_OPTIONS = 3;
const DURATION_OPTIONS = [30, 45, 60];
// Antecedência mínima de cada horário proposto — dá tempo de a outra pessoa
// ver o e-mail e responder antes do horário passar.
const MIN_LEAD_MINUTES = 60;

const firstName = (fullName) => (fullName || "").trim().split(" ")[0];

const toCodes = (str) =>
  parseLanguageString(str)
    .map((item) => getLanguageCodeByName(item.name))
    .filter(Boolean);

// Idiomas em comum: o que um fala e o outro aprende (nas duas direções).
// Se não houver nenhuma sobreposição, oferece todos os idiomas dos dois
// perfis, pra pessoa não ficar sem opção.
const getCallLanguageOptions = (myProfile, partner) => {
  const mySpeaks = toCodes(myProfile?.speaks);
  const myLearns = toCodes(myProfile?.learns);
  const theirSpeaks = toCodes(partner?.speaks);
  const theirLearns = toCodes(partner?.learns);

  const overlap = [
    ...theirSpeaks.filter((code) => myLearns.includes(code)),
    ...mySpeaks.filter((code) => theirLearns.includes(code)),
  ];
  const unique = (list) => [...new Set(list)];

  if (overlap.length > 0) return { options: unique(overlap), preselected: unique(overlap) };
  return {
    options: unique([...mySpeaks, ...myLearns, ...theirSpeaks, ...theirLearns]),
    preselected: [],
  };
};

// Formulário "Propor uma call", exibido dentro do PartnerModal quando a
// conexão está aceita. Insere direto em call_invites — a policy de INSERT
// confere conexão aceita, aprovação e horários no futuro no banco.
// onViewCalls: botão "Ver em Sessões" da mensagem de sucesso — quem navega
// é o PartnerModal, porque este formulário já se fechou nesse momento.
// asModal: no chat o formulário é o próprio modal (casca .le-modal: título à
// esquerda, X, rodapé com linha). No PartnerModal ele fica inline.
const ProposeCallForm = ({ partner, currentUser, myProfile, onSent, onCancel, onViewCalls, asModal = false }) => {
  const { t, i18n } = useTranslation("partners");
  const { t: tc } = useTranslation("constants");

  const languageChoices = useMemo(
    () => getCallLanguageOptions(myProfile, partner),
    [myProfile, partner],
  );

  const [times, setTimes] = useState([""]);
  const [duration, setDuration] = useState(30);
  const [languages, setLanguages] = useState(languageChoices.preselected);
  const [meetingLink, setMeetingLink] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const timeZoneText = t("calls.timezone", { tz: timeZoneLabel(getBrowserTimeZone(), i18n.language) });

  // =========================
  // HANDLERS DOS CAMPOS
  // =========================
  const updateTime = (index, value) =>
    setTimes((prev) => prev.map((item, i) => (i === index ? value : item)));

  const addTime = () => setTimes((prev) => (prev.length < MAX_OPTIONS ? [...prev, ""] : prev));

  const removeTime = (index) => setTimes((prev) => prev.filter((_, i) => i !== index));

  const toggleLanguage = (code) =>
    setLanguages((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code],
    );

  // Página inicial do Meet (não meet.new, que já entrava numa chamada) —
  // a dica abaixo dos botões explica como criar a reunião pra depois
  const handleOpenMeet = () => {
    window.open("https://meet.google.com/", "_blank", "noopener,noreferrer");
  };

  // =========================
  // VALIDAR + ENVIAR
  // =========================
  const validate = () => {
    const filled = times.filter(Boolean);
    if (filled.length === 0) return { error: t("calls.errorPast") };

    // datetime-local não tem fuso: new Date() interpreta no fuso do
    // navegador de quem propõe, e toISOString() converte pra UTC.
    const isoTimes = [...new Set(filled.map((value) => new Date(value).toISOString()))];
    const earliestAllowed = Date.now() + MIN_LEAD_MINUTES * 60_000;
    if (isoTimes.some((iso) => new Date(iso).getTime() < earliestAllowed)) {
      return { error: t("callInvites.slotTooSoon") };
    }

    if (languages.length === 0) return { error: t("calls.errorLanguages") };

    // Mesma regra do cartão da call e da policy de INSERT no banco
    // (migration 20261215120000_call_meeting_link_change.sql)
    const link = normalizeMeetingLink(meetingLink);
    if (link && !isValidMeetingLink(link)) return { error: t("calls.linkInvalid") };

    return { isoTimes, link };
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    const result = validate();
    if (result.error) {
      setError(result.error);
      return;
    }

    setLoading(true);
    try {
      const { data: created, error: insertError } = await supabase
        .from("call_invites")
        .insert([
          {
            sender_id: currentUser.id,
            receiver_id: partner.id,
            proposed_times: result.isoTimes,
            duration_minutes: duration,
            languages: languages.join(", "),
            meeting_link: result.link || null,
            sender_timezone: getBrowserTimeZone(),
          },
        ])
        .select();

      if (insertError) throw insertError;
      // Mesmo padrão de bloqueio silencioso da RLS: sem linha devolvida,
      // não foi gravado.
      if (!created || created.length === 0) {
        throw new Error("Não foi possível criar o convite (permissão negada).");
      }

      notifyCallInvite(created[0].id, "invite");

      // fireAlert manda o título como texto puro (o nome vem do perfil).
      // "Ver em Sessões" é o botão secundário (à esquerda), OK é a ação.
      fireAlert({
        title: t("calls.sent", { name: firstName(partner.full_name) }),
        icon: "success",
        showDenyButton: Boolean(onViewCalls),
        denyButtonText: t("calls.viewInSessions"),
      }).then((result) => {
        if (result.isDenied) onViewCalls?.();
        // Convite para ativar notificações ("quer ser avisado quando responderem?")
        requestPushInvite();
      });

      onSent?.(created[0]);
    } catch (err) {
      console.error("Erro ao criar convite de call:", err);
      // 23505 = violação do índice único "um convite pendente por par"
      setError(err?.code === "23505" ? t("calls.errorPending") : t("calls.errorGeneric"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form
      className={asModal ? "le-modal propose-call-form--modal" : "propose-call-form"}
      onSubmit={handleSubmit}
      {...(asModal && {
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": "propose-call-title",
        onClick: (e) => e.stopPropagation(),
      })}
    >
      {asModal ? (
        <>
          <div className="le-modal__header">
            <h2 id="propose-call-title" className="le-modal__title">{t("calls.formTitle")}</h2>
            <p className="le-modal__subtitle propose-call-tz">{timeZoneText}</p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-ghost--icon le-modal__close"
            onClick={onCancel}
            disabled={loading}
            aria-label={t("calls.closeForm")}
          >
            <X size={20} />
          </button>
        </>
      ) : (
        <>
          <h4>{t("calls.formTitle")}</h4>
          <p className="propose-call-tz">{timeZoneText}</p>
        </>
      )}

      {/* Inline, .propose-call-body é display: contents (o layout continua o do form) */}
      <div className={asModal ? "le-modal__body" : "propose-call-body"}>

        {/* ========================= */}
        {/* HORÁRIOS (1 a 3) */}
        {/* ========================= */}
        <div className="propose-call-times">
          {times.map((value, index) => (
            <div key={index} className="propose-call-time-row">
              <label>
                <span>{t("calls.option", { n: index + 1 })}</span>
                <input
                  className="input"
                  type="datetime-local"
                  min={nowAsDateTimeLocal(MIN_LEAD_MINUTES)}
                  value={value}
                  onChange={(e) => updateTime(index, e.target.value)}
                  required={index === 0}
                />
              </label>
              {times.length > 1 && (
                <button
                  type="button"
                  className="btn btn-icon propose-call-icon-btn"
                  onClick={() => removeTime(index)}
                  aria-label={t("calls.removeOption")}
                  title={t("calls.removeOption")}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          ))}
          {times.length < MAX_OPTIONS && (
            <button type="button" className="propose-call-link-btn" onClick={addTime}>
              <Plus size={16} />
              {t("calls.addOption")}
            </button>
          )}
        </div>

        {/* ========================= */}
        {/* DURAÇÃO */}
        {/* ========================= */}
        <fieldset className="propose-call-fieldset">
          <legend>{t("calls.duration")}</legend>
          <div className="propose-call-chips">
            {DURATION_OPTIONS.map((minutes) => (
              <label
                key={minutes}
                className={`propose-call-chip ${duration === minutes ? "is-selected" : ""}`}
              >
                <input
                  type="radio"
                  name="call-duration"
                  value={minutes}
                  checked={duration === minutes}
                  onChange={() => setDuration(minutes)}
                />
                {t("calls.minutes", { count: minutes })}
              </label>
            ))}
          </div>
        </fieldset>

        {/* ========================= */}
        {/* IDIOMAS */}
        {/* ========================= */}
        {languageChoices.options.length > 0 && (
          <fieldset className="propose-call-fieldset">
            <legend>{t("calls.languages")}</legend>
            <div className="propose-call-chips">
              {languageChoices.options.map((code) => (
                <label
                  key={code}
                  className={`propose-call-chip ${languages.includes(code) ? "is-selected" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={languages.includes(code)}
                    onChange={() => toggleLanguage(code)}
                  />
                  {tc(`languages.${code}`)}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {/* ========================= */}
        {/* LINK (opcional) */}
        {/* ========================= */}
        <label className="propose-call-link-field">
          <span>{t("calls.link")}</span>
          <input
            className="input"
            type="url"
            inputMode="url"
            placeholder="https://meet.google.com/..."
            maxLength={MEETING_LINK_MAX_LENGTH}
            value={meetingLink}
            onChange={(e) => setMeetingLink(e.target.value)}
          />
        </label>
        <div className="propose-call-link-shortcuts">
          <button
            type="button"
            className="propose-call-link-btn"
            onClick={() => setMeetingLink(generateJitsiLink())}
          >
            <Video size={16} />
            {t("calls.generateJitsi")}
          </button>
          <button type="button" className="propose-call-link-btn" onClick={handleOpenMeet}>
            <ExternalLink size={16} />
            {t("calls.openMeet")}
          </button>
        </div>
        <p className="propose-call-hint">{t("calls.meetHint")}</p>

        {error && <p className="propose-call-error">{error}</p>}
      </div>

      <div className={asModal ? "le-modal__footer" : "propose-call-actions"}>
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={loading}>
          {t("calls.closeForm")}
        </button>
        <button type="submit" className="btn btn-primary" disabled={loading}>
          {loading ? t("calls.sending") : t("calls.send")}
        </button>
      </div>
    </form>
  );
};

export default ProposeCallForm;
