import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Video, FilePlus, CircleSlash, CalendarPlus, Pencil, Link2 } from "lucide-react";
import Swal from "sweetalert2";
import PersonAvatar from "../../components/common/PersonAvatar";
import CallLinkModal from "../../components/common/CallLinkModal";
import { promptNotPracticed } from "../../components/common/notPracticedPrompt";
import { callSessionPrefill, cancelCallInvite } from "../../hooks/useCallInvites";
import { buildGoogleCalendarUrl } from "../../utils/calendar";
import { getStaleErrorKey } from "../../utils/callInviteErrors";

// =========================
// CARD "SUA PRÓXIMA CALL" (Início)
// =========================
// - pendingPractice: call que já passou e ainda espera o "Você praticou com
//   {nome}?" — tem prioridade e ocupa o lugar da próxima call.
// - nextCall: próxima call confirmada (até 1 h depois de começar).
// Os dois vêm de useHomeData. Datas sempre no fuso de quem vê.
// size: "compact" (metade com mais itens embaixo) ou "tall" (ocupa a
// metade inteira, conteúdo centralizado na vertical).
// Linha de cima: foto, rótulo, nome · idioma · duração, e a data à direita.
// Linha de baixo: ações (as mesmas do card de Sessões, com textos curtos).

// O texto relativo ("começa em 10 min") anda sozinho com a página aberta
const CLOCK_TICK_MS = 30_000;
const MINUTE_MS = 60_000;

const firstName = (fullName) => (fullName || "").trim().split(" ")[0];
const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// "19h" / "19h30" (pt), "7 PM" / "7:30 PM" (en), "19:00" (es)
const formatHour = (date, locale) => {
  const lang = (locale || "pt").slice(0, 2);
  const minutes = date.getMinutes();
  if (lang === "pt") {
    return `${date.getHours()}h${minutes ? String(minutes).padStart(2, "0") : ""}`;
  }
  if (lang === "en") {
    return new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: minutes ? "2-digit" : undefined,
    }).format(date);
  }
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
};

// "Qui, 11/12 · 19h"
const formatBigDate = (date, locale) => {
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short" })
    .format(date)
    .replace(/\.$/, "");
  const day = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit" }).format(date);
  return `${capitalize(weekday)}, ${day} · ${formatHour(date, locale)}`;
};

// Dias de calendário (no fuso local) entre hoje e a data
const calendarDaysFromToday = (date, now) => {
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((startOfDay(date) - startOfDay(new Date(now))) / (24 * 60 * MINUTE_MS));
};

const NextCallCard = ({ nextCall, pendingPractice, onRefresh, size = "compact" }) => {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation("dashboard");
  const { t: tp } = useTranslation("partners");
  const { t: tc } = useTranslation("constants");
  const locale = i18n.language;
  const [clock, setClock] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [linkModalOpen, setLinkModalOpen] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, []);

  const invite = pendingPractice || nextCall;
  if (!invite) return null;

  const person = invite.otherProfile;
  const name = firstName(person?.full_name);
  const avatarSize = size === "tall" ? 42 : 36;
  const languageNames = (invite.languages || "")
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean)
    .map((code) => tc(`languages.${code}`))
    .join(", ");
  const meta = [languageNames, tp("calls.minutes", { count: invite.duration_minutes })]
    .filter(Boolean)
    .join(" · ");
  const start = new Date(invite.chosen_time);

  // Registro de sessão já preenchido (parceiro, data, duração, idiomas)
  const handleLogSession = () =>
    navigate("/sessions", {
      state: {
        preselectedPartnerId: person?.id || null,
        prefill: callSessionPrefill(invite),
      },
    });

  const renderCard = ({ line, when, actions }) => (
    <section className={`home-next-call home-next-call--${size}`}>
      <div className="home-next-call-top">
        <PersonAvatar
          photoUrl={person?.photo_url}
          seed={person?.id}
          name={person?.full_name}
          size={avatarSize}
        />
        <div className="home-next-call-info">
          <p className="home-kicker home-kicker--on-dark">{t("home.nextCall.title")}</p>
          <p className="home-next-call-line">{line}</p>
        </div>
        <div className="home-next-call-when">{when}</div>
      </div>
      <div className="home-next-call-actions">{actions}</div>
      {linkModalOpen && (
        <CallLinkModal
          invite={invite}
          name={name}
          onClose={() => setLinkModalOpen(false)}
          onSaved={onRefresh}
        />
      )}
    </section>
  );

  // =========================
  // "VOCÊ PRATICOU COM {NOME}?"
  // =========================
  if (pendingPractice) {
    return renderCard({
      line: (
        <>
          <strong>{tp("calls.didYouPractice", { name })}</strong>
          <span>{` · ${meta}`}</span>
        </>
      ),
      when: <span className="home-next-call-date">{formatBigDate(start, locale)}</span>,
      actions: (
        <>
          <button
            type="button"
            className="btn home-btn-orange home-btn-sm"
            onClick={handleLogSession}
            disabled={busy}
          >
            <FilePlus size={14} aria-hidden="true" />
            {t("home.nextCall.log")}
          </button>
          <button
            type="button"
            className="btn home-btn-outline-light home-btn-sm"
            onClick={() => promptNotPracticed(pendingPractice, tp, { onSaving: setBusy, onRefresh })}
            disabled={busy}
          >
            <CircleSlash size={14} aria-hidden="true" />
            {tp("calls.notPracticed")}
          </button>
        </>
      ),
    });
  }

  // =========================
  // PRÓXIMA CALL CONFIRMADA
  // =========================
  const msToStart = start.getTime() - clock;
  const time = formatHour(start, locale);

  let relative;
  if (msToStart <= 0) {
    relative = t("home.nextCall.happeningNow");
  } else if (msToStart <= 60 * MINUTE_MS) {
    relative = t("home.nextCall.startsIn", { count: Math.ceil(msToStart / MINUTE_MS) });
  } else {
    const days = calendarDaysFromToday(start, clock);
    if (days <= 0) relative = t("home.nextCall.today", { time });
    else if (days === 1) relative = t("home.nextCall.tomorrow", { time });
    else relative = t("home.nextCall.inDays", { count: days });
  }

  // Cancelar: mesma confirmação e mesmos erros do card de Sessões
  const handleCancel = async () => {
    const confirmResult = await Swal.fire({
      titleText: tp("calls.cancelConfirm", { name }),
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: tp("calls.cancelYes"),
      cancelButtonText: tp("calls.keep"),
      confirmButtonColor: "#d33",
    });
    if (!confirmResult.isConfirmed) return;

    setBusy(true);
    try {
      await cancelCallInvite(nextCall.id);
      onRefresh?.();
      Swal.fire({ title: tp("calls.cancelled"), icon: "success", confirmButtonColor: "#0B0829" });
    } catch (err) {
      console.error("Erro ao cancelar call:", err);
      const staleKey = getStaleErrorKey(err);
      if (staleKey) {
        onRefresh?.();
        Swal.fire({ text: tp(staleKey), icon: "info", confirmButtonColor: "#0B0829" });
      } else {
        Swal.fire(tp("modal.swal.errorTitle"), tp("calls.errorGeneric"), "error");
      }
    } finally {
      setBusy(false);
    }
  };

  const calendarUrl = buildGoogleCalendarUrl({
    title: tp("calls.calendarTitle", { name }),
    start: nextCall.chosen_time,
    durationMinutes: nextCall.duration_minutes,
    details: [
      tp("calls.calendarDetails"),
      languageNames,
      nextCall.meeting_link || tp("calls.calendarChatLink"),
    ]
      .filter(Boolean)
      .join("\n"),
    location: nextCall.meeting_link || "",
  });

  const logButton = (
    <button
      type="button"
      className="btn home-btn-outline-light home-btn-sm"
      onClick={handleLogSession}
    >
      <FilePlus size={14} aria-hidden="true" />
      {t("home.nextCall.log")}
    </button>
  );

  return renderCard({
    line: (
      <>
        <strong>{person?.full_name}</strong>
        <span>{` · ${meta}`}</span>
      </>
    ),
    when: (
      <>
        <span className="home-next-call-date">{formatBigDate(start, locale)}</span>
        <span
          className={`home-next-call-relative${msToStart <= 0 ? " home-next-call-relative--live" : ""}`}
        >
          {relative}
        </span>
      </>
    ),
    actions: nextCall.meeting_link ? (
      <>
        <a
          className="btn home-btn-orange home-btn-sm"
          href={nextCall.meeting_link}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Video size={14} aria-hidden="true" />
          {t("home.nextCall.join")}
        </a>
        {logButton}
        <a
          className="home-icon-btn"
          href={calendarUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={tp("calls.addToCalendar")}
          title={tp("calls.addToCalendar")}
        >
          <CalendarPlus size={15} />
        </a>
        <button
          type="button"
          className="home-icon-btn"
          onClick={() => setLinkModalOpen(true)}
          aria-label={tp("calls.editLink")}
          title={tp("calls.editLink")}
        >
          <Pencil size={14} />
        </button>
      </>
    ) : (
      <>
        <button
          type="button"
          className="btn home-btn-orange home-btn-sm"
          onClick={() => setLinkModalOpen(true)}
        >
          <Link2 size={14} aria-hidden="true" />
          {t("home.nextCall.createLink")}
        </button>
        {logButton}
        <button
          type="button"
          className="home-text-btn"
          onClick={handleCancel}
          disabled={busy}
        >
          {t("home.nextCall.cancel")}
        </button>
      </>
    ),
  });
};

export default NextCallCard;
