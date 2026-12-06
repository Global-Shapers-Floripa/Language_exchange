import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import Swal from "sweetalert2";
import { CalendarDays, Clock, Languages, Video, CalendarPlus, Check } from "lucide-react";
import PersonAvatar from "./PersonAvatar";
import { buildGoogleCalendarUrl } from "../../utils/calendar";
import { formatEventDuration, getEventImageUrl, isValidEventMeetUrl } from "../../utils/events";
// Estilos dos cards/botões de evento (CSS global, mesmo arquivo da aba)
import "../../pages/Community/events-tab.css";

// Pedaços dos EVENTOS usados no card (Comunidade › Eventos) e no modal de
// detalhes (Comunidade e Admin): capa, fotinhas, linha de infos e botões.

const MAX_AVATARS = 5;

// Os botões ficam dentro de um card clicável: o clique não pode subir até
// ele (senão abre o modal de detalhes junto)
const stopCardClick = (e) => e.stopPropagation();

// =========================
// FOTINHAS SOBREPOSTAS
// =========================
export const AttendeeStack = ({ rsvps }) => {
  if (rsvps.length === 0) return null;
  return (
    <div className="event-attendees-stack" aria-hidden="true">
      {rsvps.slice(0, MAX_AVATARS).map((r) => (
        <PersonAvatar
          key={r.user_id}
          photoUrl={r.profile?.photo_url}
          seed={r.user_id}
          name={r.profile?.full_name}
          className="event-attendee-avatar"
          clickable={false}
        />
      ))}
    </div>
  );
};

// =========================
// CAPA (imagem ou gradiente padrão)
// =========================
export const EventCover = ({ path, className, children, onImageClick, imageAlt = "" }) => {
  const url = getEventImageUrl(path);
  return (
    <div className={`event-cover ${className || ""}`}>
      {url &&
        (onImageClick ? (
          <button
            type="button"
            className="event-cover-zoom"
            onClick={(e) => {
              e.stopPropagation();
              onImageClick(url);
            }}
            aria-label={imageAlt}
          >
            <img src={url} alt="" loading="lazy" className="event-cover-img" />
          </button>
        ) : (
          <img src={url} alt="" loading="lazy" className="event-cover-img" />
        ))}
      {children}
    </div>
  );
};

// =========================
// LINHA DE INFOS (data no fuso de quem vê, duração, idiomas, Meet)
// =========================
export const EventInfoList = ({ event, className = "" }) => {
  const { t, i18n } = useTranslation("dashboard");
  const { t: tc } = useTranslation("constants");
  const dateText = new Intl.DateTimeFormat(i18n.language, {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(event.starts_at));
  const languagesText = (event.languages || []).map((code) => tc(`languages.${code}`)).join(", ");

  return (
    <ul className={`event-card-infos ${className}`}>
      <li>
        <CalendarDays size={16} aria-hidden="true" />
        <span>
          {dateText} <span className="event-card-muted">{t("communityPage.events.yourTime")}</span>
        </span>
      </li>
      <li>
        <Clock size={16} aria-hidden="true" />
        <span>{formatEventDuration(event.duration_minutes)}</span>
      </li>
      {languagesText && (
        <li>
          <Languages size={16} aria-hidden="true" />
          <span>{languagesText}</span>
        </li>
      )}
      <li>
        <Video size={16} aria-hidden="true" />
        <span>{t("communityPage.events.googleMeet")}</span>
      </li>
    </ul>
  );
};

// =========================
// BOTÕES (Vou participar / tag + Desfazer, Entrar no Meet, Agenda)
// =========================
export const EventActions = ({ event, iConfirmed, onConfirm, onUndo }) => {
  const { t } = useTranslation("dashboard");
  const [busy, setBusy] = useState(false);
  const meetUrl = isValidEventMeetUrl(event.meet_url) ? event.meet_url.trim() : null;

  const calendarUrl = buildGoogleCalendarUrl({
    title: event.title,
    start: event.starts_at,
    durationMinutes: event.duration_minutes,
    details: [event.description, meetUrl ? t("communityPage.events.calendarDetails", { link: meetUrl }) : ""]
      .filter(Boolean)
      .join("\n\n"),
    location: meetUrl || undefined,
  });

  const run = async (e, action, errorKey) => {
    e.stopPropagation();
    if (busy || !action) return;
    setBusy(true);
    try {
      await action(event.id);
    } catch (err) {
      console.error("Erro na confirmação de presença:", err);
      Swal.fire({
        icon: "error",
        titleText: t("communityPage.events.errors.title"),
        text: t(`communityPage.events.errors.${errorKey}`),
        confirmButtonColor: "#FF8400",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="event-card-actions">
      <div className="event-rsvp-slot">
        {iConfirmed ? (
          <>
            <div className="event-btn event-attending-tag" onClick={stopCardClick}>
              <Check size={16} aria-hidden="true" />
              {t("communityPage.events.attending")}
            </div>
            <button
              type="button"
              className="event-undo-link"
              onClick={(e) => run(e, onUndo, "undo")}
              disabled={busy}
            >
              {t("communityPage.events.undo")}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="event-btn event-btn--attend"
            onClick={(e) => run(e, onConfirm, "confirm")}
            disabled={busy}
          >
            {t("communityPage.events.attend")}
          </button>
        )}
      </div>

      {meetUrl ? (
        <a
          className="event-btn event-btn--meet"
          href={meetUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={stopCardClick}
        >
          <Video size={18} aria-hidden="true" />
          {t("communityPage.events.joinMeet")}
        </a>
      ) : (
        <span />
      )}

      <a
        className="event-btn event-btn--calendar"
        href={calendarUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={stopCardClick}
      >
        <CalendarPlus size={18} aria-hidden="true" />
        {t("communityPage.events.addToCalendar")}
      </a>
    </div>
  );
};
