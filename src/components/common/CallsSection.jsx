import React, { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { CalendarPlus, Download, Video, Clock, X, FilePlus } from "lucide-react";
import Swal from "sweetalert2";
import PersonAvatar from "./PersonAvatar";
import {
  buildGoogleCalendarUrl,
  downloadIcsFile,
  formatCallDate,
  getBrowserTimeZone,
} from "../../utils/calendar";
import "./CallsSection.css";

const firstName = (fullName) => (fullName || "").trim().split(" ")[0];

// respond_call_invite / cancel_call_invite lançam todas as recusas com o
// mesmo código genérico (P0001) — só o texto diferencia o motivo (ver
// migration 20261015120000_add_call_invites.sql). Estes são os casos em que
// o convite mudou de estado enquanto a página estava aberta:
// - "Esse horário já passou" (respond)
// - "Este convite não está mais pendente" (respond: já confirmado/recusado/cancelado)
// - "Este convite não pode mais ser cancelado" (cancel: já cancelado/recusado)
// - "Esta call já aconteceu" (cancel: a call confirmada já terminou)
// Se mudar algum desses textos na migration, atualizar aqui também.
const STALE_ERROR_PATTERNS = [
  { match: "já passou", key: "callInvites.slotPast" },
  { match: "não está mais pendente", key: "callInvites.alreadyChanged" },
  { match: "não pode mais ser cancelado", key: "callInvites.alreadyChanged" },
  { match: "já aconteceu", key: "callInvites.alreadyChanged" },
];

// Chave de tradução da mensagem específica, ou null se o erro é desconhecido
const getStaleErrorKey = (err) =>
  STALE_ERROR_PATTERNS.find(({ match }) => (err?.message || "").includes(match))?.key ||
  null;

// De quanto em quanto tempo a lista de horários recebidos é reavaliada, pra
// um horário que vence com a página aberta deixar de aparecer como opção.
const CLOCK_TICK_MS = 30_000;

// Fora do componente: só é chamado em handlers/efeitos, nunca no render.
const currentTimeMs = () => Date.now();
const hasPassed = (iso) => new Date(iso).getTime() <= currentTimeMs();

// Seção "Calls" do topo da página Sessões (id="calls" fica no contêiner em Sessoes.jsx):
// convites recebidos pra responder, próximas calls e calls que já passaram.
// Não aparece quando não há nada pra mostrar.
const CallsSection = ({
  now,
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
  const [busyId, setBusyId] = useState(null);
  // Perfil de quem recebeu um "Nenhum horário serve" meu — mantém a dica de
  // "mandar oi" visível depois que o convite sai da lista.
  const [declinedProfile, setDeclinedProfile] = useState(null);
  // `now` (da última busca) fica velho se a página ficar aberta; este relógio
  // avança sozinho e é o que decide quais horários ainda podem ser escolhidos.
  const [clock, setClock] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, []);

  if (received.length === 0 && upcoming.length === 0 && past.length === 0 && !declinedProfile) {
    return null;
  }

  const locale = i18n.language;
  const formatDate = (iso) => formatCallDate(iso, locale);

  const languageNames = (codes) =>
    (codes || "")
      .split(",")
      .map((code) => code.trim())
      .filter(Boolean)
      .map((code) => tc(`languages.${code}`))
      .join(", ");

  const showSlotPast = () => {
    setClock(currentTimeMs());
    Swal.fire({ text: t("callInvites.slotPast"), icon: "warning", confirmButtonColor: "#0B0829" });
  };

  // Convite que mudou de estado enquanto a página estava aberta: mensagem
  // específica + recarrega a lista na hora. Qualquer outro erro → genérica.
  const handleActionError = (err) => {
    const staleKey = getStaleErrorKey(err);
    if (!staleKey) {
      Swal.fire(t("modal.swal.errorTitle"), t("calls.errorGeneric"), "error");
      return;
    }
    onRefresh?.();
    if (staleKey === "callInvites.slotPast") {
      showSlotPast();
    } else {
      Swal.fire({ text: t(staleKey), icon: "info", confirmButtonColor: "#0B0829" });
    }
  };

  // =========================
  // RESPONDER (escolher horário / recusar)
  // =========================

  const handlePick = async (invite, chosenTime) => {
    // O horário pode ter vencido entre um tique do relógio e o clique
    if (hasPassed(chosenTime)) {
      showSlotPast();
      return;
    }

    setBusyId(invite.id);
    try {
      await onRespond(invite.id, chosenTime);
      Swal.fire({
        title: t("calls.confirmed", { name: firstName(invite.otherProfile?.full_name) }),
        icon: "success",
        confirmButtonColor: "#0B0829",
      });
    } catch (err) {
      console.error("Erro ao confirmar horário da call:", err);
      handleActionError(err);
    } finally {
      setBusyId(null);
    }
  };

  const handleDecline = async (invite) => {
    setBusyId(invite.id);
    try {
      await onRespond(invite.id, null);
      setDeclinedProfile(invite.otherProfile || null);
    } catch (err) {
      console.error("Erro ao recusar convite de call:", err);
      handleActionError(err);
    } finally {
      setBusyId(null);
    }
  };

  // =========================
  // CANCELAR
  // =========================
  const handleCancel = async (invite) => {
    const confirmResult = await Swal.fire({
      title: t("calls.cancelConfirm", { name: firstName(invite.otherProfile?.full_name) }),
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: t("calls.cancelYes"),
      cancelButtonText: t("calls.keep"),
      confirmButtonColor: "#d33",
    });
    if (!confirmResult.isConfirmed) return;

    setBusyId(invite.id);
    try {
      await onCancel(invite.id);
      Swal.fire({ title: t("calls.cancelled"), icon: "success", confirmButtonColor: "#0B0829" });
    } catch (err) {
      console.error("Erro ao cancelar call:", err);
      handleActionError(err);
    } finally {
      setBusyId(null);
    }
  };

  // =========================
  // CALENDÁRIO
  // =========================
  const calendarEvent = (invite) => {
    const name = firstName(invite.otherProfile?.full_name);
    const languages = languageNames(invite.languages);
    return {
      uid: invite.id,
      title: t("calls.calendarTitle", { name }),
      start: invite.chosen_time,
      durationMinutes: invite.duration_minutes,
      details: [
        t("calls.calendarDetails"),
        languages,
        invite.meeting_link || t("calls.noLink"),
      ]
        .filter(Boolean)
        .join("\n"),
      location: invite.meeting_link || "",
    };
  };

  const renderPerson = (invite, title, subtitle) => (
    <div className="call-item-person">
      <PersonAvatar
        photoUrl={invite.otherProfile?.photo_url}
        seed={invite.otherProfile?.id}
        name={invite.otherProfile?.full_name}
        size={40}
      />
      <div className="call-item-text">
        <strong>{title}</strong>
        {subtitle && <span>{subtitle}</span>}
      </div>
    </div>
  );

  const callMeta = (invite) =>
    [t("calls.minutes", { count: invite.duration_minutes }), languageNames(invite.languages)]
      .filter(Boolean)
      .join(" · ");

  return (
    <section className="calls-section">
      {/* Título único da seção, no mesmo estilo de "Minhas sessões" logo abaixo */}
      <div className="calls-section-header">
        <h2 className="calls-section-title">{t("calls.upcoming")}</h2>
        <span className="calls-tz">{t("calls.timezone", { tz: getBrowserTimeZone() })}</span>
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
      {received.length > 0 && (
        <ul className="calls-list">
          {received.map((invite) => {
            const currentTime = Math.max(now, clock);
            const futureTimes = invite.proposed_times.filter(
              (iso) => new Date(iso).getTime() > currentTime,
            );
            const isBusy = busyId === invite.id;

            return (
              <li key={invite.id} className="call-item call-item--received">
                {renderPerson(
                  invite,
                  t("calls.received", { name: firstName(invite.otherProfile?.full_name) }),
                  callMeta(invite),
                )}
                <p className="call-item-label">
                  {futureTimes.length > 0 ? t("calls.pickTime") : t("callInvites.slotPast")}
                </p>
                <div className="call-item-options">
                  {futureTimes.map((iso) => (
                    <button
                      key={iso}
                      type="button"
                      className="call-option-btn"
                      onClick={() => handlePick(invite, iso)}
                      disabled={isBusy}
                    >
                      {formatDate(iso)}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="call-text-btn"
                  onClick={() => handleDecline(invite)}
                  disabled={isBusy}
                >
                  {t("calls.noneWorks")}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* ========================= */}
      {/* PRÓXIMAS CALLS (+ convites enviados aguardando) */}
      {/* ========================= */}
      {upcoming.length > 0 && (
        <div className="calls-group">
          <ul className="calls-list">
            {upcoming.map((invite) => {
              const name = firstName(invite.otherProfile?.full_name);
              const isBusy = busyId === invite.id;

              if (invite.status === "pendente") {
                return (
                  <li key={invite.id} className="call-item call-item--waiting">
                    {renderPerson(invite, t("calls.waiting", { name }), callMeta(invite))}
                    <ul className="call-item-proposed">
                      {invite.proposed_times.map((iso) => (
                        <li key={iso}>
                          <Clock size={14} aria-hidden="true" />
                          {formatDate(iso)}
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      className="call-text-btn call-text-btn--danger"
                      onClick={() => handleCancel(invite)}
                      disabled={isBusy}
                    >
                      {t("calls.cancel")}
                    </button>
                  </li>
                );
              }

              const event = calendarEvent(invite);
              return (
                <li key={invite.id} className="call-item call-item--confirmed">
                  {renderPerson(
                    invite,
                    t("calls.withName", { name }),
                    `${formatDate(invite.chosen_time)} · ${callMeta(invite)}`,
                  )}
                  {!invite.meeting_link && <p className="call-item-label">{t("calls.noLink")}</p>}
                  <div className="call-item-actions">
                    {invite.meeting_link && (
                      <a
                        className="btn calls-btn-primary"
                        href={invite.meeting_link}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Video size={16} />
                        {t("calls.join")}
                      </a>
                    )}
                    <a
                      className="btn calls-btn-secondary"
                      href={buildGoogleCalendarUrl(event)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <CalendarPlus size={16} />
                      {t("calls.addGoogle")}
                    </a>
                    <button
                      type="button"
                      className="btn calls-btn-secondary"
                      onClick={() => downloadIcsFile(event)}
                    >
                      <Download size={16} />
                      {t("calls.downloadIcs")}
                    </button>
                  </div>
                  <button
                    type="button"
                    className="call-text-btn call-text-btn--danger"
                    onClick={() => handleCancel(invite)}
                    disabled={isBusy}
                  >
                    {t("calls.cancel")}
                  </button>
                </li>
              );
            })}
          </ul>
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
                {renderPerson(
                  invite,
                  t("calls.didYouPractice", { name: firstName(invite.otherProfile?.full_name) }),
                  `${formatDate(invite.chosen_time)} · ${callMeta(invite)}`,
                )}
                <button
                  type="button"
                  className="btn calls-btn-primary call-log-btn"
                  onClick={() => onLogSession(invite)}
                >
                  <FilePlus size={16} />
                  {t("calls.logSession")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};

export default CallsSection;
