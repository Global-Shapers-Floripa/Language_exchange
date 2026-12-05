import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CalendarPlus, Video, Clock, Link2, Pencil, FilePlus } from "lucide-react";
import Swal from "sweetalert2";
import PersonAvatar from "./PersonAvatar";
import CallLinkModal from "./CallLinkModal";
import {
  buildGoogleCalendarUrl,
  formatCallDate,
  getCallEnd,
} from "../../utils/calendar";
import { callSessionPrefill } from "../../hooks/useCallInvites";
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

// De quanto em quanto tempo os horários de um convite recebido são
// reavaliados, pra um horário que vence com a página aberta deixar de
// aparecer como opção.
const CLOCK_TICK_MS = 30_000;

// Fora do componente: só é chamado em handlers/efeitos, nunca no render.
const currentTimeMs = () => Date.now();
const hasPassed = (iso) => new Date(iso).getTime() <= currentTimeMs();

// Um convite de call, no estado em que estiver, com as mesmas ações da
// seção Calls. Usado pela seção Calls (Sessões) e pelos cartões dentro do
// chat. `invite` precisa vir com isSender e otherProfile (ver
// useCallInvites).
// - as: elemento de fora ("li" na lista de Sessões, "div" no chat)
// - showFinished: mostra também os estados finais (recusado, cancelado,
//   call que já terminou) — só o chat usa; a seção Calls nem recebe esses.
// - onDeclined(profile): depois de "Nenhum horário serve"
// - onRefresh: o convite mudou de estado enquanto a tela estava aberta
// - onLogSession(invite): "Registrar sessão" de uma call confirmada. Sem ele
//   (chat), vai para Sessões com o registro já preenchido.
const CallInviteCard = ({
  invite,
  as = "div",
  showFinished = false,
  onRespond,
  onCancel,
  onDeclined,
  onRefresh,
  onLogSession,
}) => {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation("partners");
  const { t: tc } = useTranslation("constants");
  const { t: tm } = useTranslation("messages");
  const Tag = as;
  const [busy, setBusy] = useState(false);
  // Modal "Link da call" (criar ou editar)
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  // Relógio que avança sozinho e decide quais horários ainda podem ser
  // escolhidos — só roda em convite recebido ainda pendente.
  const [clock, setClock] = useState(() => Date.now());
  const isReceivedPending = invite.status === "pendente" && !invite.isSender;

  useEffect(() => {
    if (!isReceivedPending) return undefined;
    const id = setInterval(() => setClock(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, [isReceivedPending]);

  const name = firstName(invite.otherProfile?.full_name);
  const locale = i18n.language;
  const formatDate = (iso) => formatCallDate(iso, locale);

  const languageNames = (codes) =>
    (codes || "")
      .split(",")
      .map((code) => code.trim())
      .filter(Boolean)
      .map((code) => tc(`languages.${code}`))
      .join(", ");

  const callMeta = [
    t("calls.minutes", { count: invite.duration_minutes }),
    languageNames(invite.languages),
  ]
    .filter(Boolean)
    .join(" · ");

  const showSlotPast = () => {
    setClock(currentTimeMs());
    Swal.fire({ text: t("callInvites.slotPast"), icon: "warning", confirmButtonColor: "#0B0829" });
  };

  // Convite que mudou de estado enquanto a página estava aberta: mensagem
  // específica + recarrega na hora. Qualquer outro erro → genérica.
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
  const handlePick = async (chosenTime) => {
    // O horário pode ter vencido entre um tique do relógio e o clique
    if (hasPassed(chosenTime)) {
      showSlotPast();
      return;
    }

    setBusy(true);
    try {
      await onRespond(invite.id, chosenTime);
      // titleText (e não title): o nome vem do perfil, e "title" vira HTML no Swal
      Swal.fire({
        titleText: t("calls.confirmed", { name }),
        icon: "success",
        confirmButtonColor: "#0B0829",
      });
    } catch (err) {
      console.error("Erro ao confirmar horário da call:", err);
      handleActionError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleDecline = async () => {
    setBusy(true);
    try {
      await onRespond(invite.id, null);
      onDeclined?.(invite.otherProfile || null);
    } catch (err) {
      console.error("Erro ao recusar convite de call:", err);
      handleActionError(err);
    } finally {
      setBusy(false);
    }
  };

  // =========================
  // CANCELAR
  // =========================
  const handleCancel = async () => {
    const confirmResult = await Swal.fire({
      titleText: t("calls.cancelConfirm", { name }),
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: t("calls.cancelYes"),
      cancelButtonText: t("calls.keep"),
      confirmButtonColor: "#d33",
    });
    if (!confirmResult.isConfirmed) return;

    setBusy(true);
    try {
      await onCancel(invite.id);
      Swal.fire({ title: t("calls.cancelled"), icon: "success", confirmButtonColor: "#0B0829" });
    } catch (err) {
      console.error("Erro ao cancelar call:", err);
      handleActionError(err);
    } finally {
      setBusy(false);
    }
  };

  // =========================
  // REGISTRAR SESSÃO (já preenchido com os dados da call)
  // =========================
  const handleLogSession = () => {
    if (onLogSession) {
      onLogSession(invite);
      return;
    }
    navigate("/sessions", {
      state: {
        preselectedPartnerId: invite.otherProfile?.id || null,
        prefill: callSessionPrefill(invite),
      },
    });
  };

  // =========================
  // CALENDÁRIO
  // =========================
  const calendarEvent = () => ({
    uid: invite.id,
    title: t("calls.calendarTitle", { name }),
    start: invite.chosen_time,
    durationMinutes: invite.duration_minutes,
    details: [t("calls.calendarDetails"), languageNames(invite.languages), invite.meeting_link || t("calls.calendarChatLink")]
      .filter(Boolean)
      .join("\n"),
    location: invite.meeting_link || "",
  });

  const renderPerson = (title, subtitle) => (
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

  // =========================
  // CONVITE RECEBIDO (escolher horário)
  // =========================
  if (isReceivedPending) {
    const futureTimes = invite.proposed_times.filter((iso) => new Date(iso).getTime() > clock);

    return (
      <Tag className="call-item call-item--received">
        {renderPerson(t("calls.received", { name }), callMeta)}
        <p className="call-item-label">
          {futureTimes.length > 0 ? t("calls.pickTime") : t("callInvites.slotPast")}
        </p>
        <div className="call-item-options">
          {futureTimes.map((iso) => (
            <button
              key={iso}
              type="button"
              className="call-option-btn"
              onClick={() => handlePick(iso)}
              disabled={busy}
            >
              {formatDate(iso)}
            </button>
          ))}
        </div>
        <button type="button" className="call-text-btn" onClick={handleDecline} disabled={busy}>
          {t("calls.noneWorks")}
        </button>
      </Tag>
    );
  }

  // =========================
  // CONVITE ENVIADO, AGUARDANDO
  // =========================
  if (invite.status === "pendente") {
    return (
      <Tag className="call-item call-item--waiting">
        {renderPerson(t("calls.waiting", { name }), callMeta)}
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
          onClick={handleCancel}
          disabled={busy}
        >
          {t("calls.cancel")}
        </button>
      </Tag>
    );
  }

  // =========================
  // CONFIRMADA
  // =========================
  // Calcular "agora" no render deixaria a tela instável; o relógio do
  // estado basta (call que termina com o chat aberto só perde os botões
  // na próxima atualização do cartão).
  if (invite.status === "confirmado" && getCallEnd(invite).getTime() > clock) {
    const event = calendarEvent();
    const logSessionButton = (
      <button type="button" className="btn call-log-btn" onClick={handleLogSession}>
        <FilePlus size={15} aria-hidden="true" />
        {t("calls.logSession")}
      </button>
    );

    return (
      <Tag className="call-item call-item--confirmed">
        {renderPerson(t("calls.withName", { name }), `${formatDate(invite.chosen_time)} · ${callMeta}`)}

        {invite.meeting_link ? (
          <>
            {/* Link salvo: mostra encurtado + lápis para editar */}
            <div className="call-link-display">
              <Link2 size={15} aria-hidden="true" />
              <a
                className="call-link-url"
                href={invite.meeting_link}
                target="_blank"
                rel="noopener noreferrer"
                title={invite.meeting_link}
              >
                {invite.meeting_link}
              </a>
              <button
                type="button"
                className="call-square-btn call-square-btn--small"
                onClick={() => setLinkModalOpen(true)}
                aria-label={t("calls.editLink")}
                title={t("calls.editLink")}
              >
                <Pencil size={14} />
              </button>
            </div>
            <div className="call-item-actions call-item-actions--join">
              <a
                className="btn calls-btn-primary"
                href={invite.meeting_link}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Video size={16} aria-hidden="true" />
                {t("calls.join")}
              </a>
              <a
                className="call-square-btn"
                href={buildGoogleCalendarUrl(event)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("calls.addToCalendar")}
                title={t("calls.addToCalendar")}
              >
                <CalendarPlus size={17} />
              </a>
            </div>
            {logSessionButton}
            <div className="call-text-links call-text-links--end">
              <button
                type="button"
                className="call-text-btn call-text-btn--danger"
                onClick={handleCancel}
                disabled={busy}
              >
                {t("calls.cancel")}
              </button>
            </div>
          </>
        ) : (
          <>
            {/* Sem link: criar (modal) ou cancelar */}
            <div className="call-item-actions call-item-actions--even">
              <button
                type="button"
                className="btn calls-btn-navy"
                onClick={() => setLinkModalOpen(true)}
              >
                <Link2 size={16} aria-hidden="true" />
                {t("calls.createLink")}
              </button>
              <button
                type="button"
                className="btn calls-btn-danger-outline"
                onClick={handleCancel}
                disabled={busy}
              >
                {t("calls.closeForm")}
              </button>
            </div>
            {logSessionButton}
          </>
        )}

        {linkModalOpen && (
          <CallLinkModal
            invite={invite}
            name={name}
            onClose={() => setLinkModalOpen(false)}
            onSaved={onRefresh}
          />
        )}
      </Tag>
    );
  }

  if (!showFinished) return null;

  // =========================
  // ESTADOS FINAIS (só no chat)
  // =========================
  if (invite.status === "confirmado") {
    return (
      <Tag className="call-item call-item--past">
        {renderPerson(tm("callEnded", { name }), `${formatDate(invite.chosen_time)} · ${callMeta}`)}
      </Tag>
    );
  }

  return (
    <Tag className="call-item call-item--finished">
      {renderPerson(
        invite.status === "recusado" ? tm("callDeclined") : t("calls.cancelled"),
        callMeta,
      )}
    </Tag>
  );
};

export default CallInviteCard;
