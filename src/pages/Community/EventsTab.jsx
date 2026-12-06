import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import Swal from "sweetalert2";
import { CalendarDays, Clock, Hourglass, Languages, Video, CalendarPlus, Check } from "lucide-react";
import PersonAvatar from "../../components/common/PersonAvatar";
import { buildGoogleCalendarUrl } from "../../utils/calendar";
import {
  formatEventDuration,
  getEventCountdown,
  getEventImageUrl,
  isEventPast,
  isValidEventMeetUrl,
} from "../../utils/events";

import "./events-tab.css";

// Aba "Eventos" da Comunidade: próximos eventos (cards grandes, confirmar
// presença, Meet, agenda, contagem regressiva para quem confirmou) e
// eventos passados (foto + quem esteve lá). Os dados vêm de useEvents, que
// a página Comunidade chama (a pílula "Novo" da aba usa a mesma lista).

const PAST_PAGE_SIZE = 6;
const MAX_AVATARS = 5;

// =========================
// FOTINHAS SOBREPOSTAS
// =========================
const AttendeeStack = ({ rsvps }) => {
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
const EventCover = ({ path, className, children }) => {
  const url = getEventImageUrl(path);
  return (
    <div className={`event-cover ${className || ""}`}>
      {url && <img src={url} alt="" loading="lazy" className="event-cover-img" />}
      {children}
    </div>
  );
};

// =========================
// CARD DE PRÓXIMO EVENTO
// =========================
const UpcomingEventCard = ({ event, rsvps, userId, now, onConfirm, onUndo }) => {
  const { t, i18n } = useTranslation("dashboard");
  const { t: tc } = useTranslation("constants");
  const [busy, setBusy] = useState(false);
  const locale = i18n.language;
  const start = new Date(event.starts_at);

  const iConfirmed = rsvps.some((r) => r.user_id === userId);
  const othersCount = rsvps.filter((r) => r.user_id !== userId).length;
  const countdown = iConfirmed ? getEventCountdown(event, now) : null;
  const meetUrl = isValidEventMeetUrl(event.meet_url) ? event.meet_url.trim() : null;

  const sealMonth = new Intl.DateTimeFormat(locale, { month: "short" }).format(start).replace(".", "");
  const sealDay = new Intl.DateTimeFormat(locale, { day: "numeric" }).format(start);
  const dateText = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(start);
  const languagesText = (event.languages || []).map((code) => tc(`languages.${code}`)).join(", ");

  const calendarUrl = buildGoogleCalendarUrl({
    title: event.title,
    start: event.starts_at,
    durationMinutes: event.duration_minutes,
    details: [event.description, meetUrl ? t("communityPage.events.calendarDetails", { link: meetUrl }) : ""]
      .filter(Boolean)
      .join("\n\n"),
    location: meetUrl || undefined,
  });

  let countText;
  if (iConfirmed) {
    countText =
      othersCount === 0
        ? t("communityPage.events.youConfirmed")
        : t("communityPage.events.youAndOthers", { count: othersCount });
  } else {
    countText =
      rsvps.length === 0
        ? t("communityPage.events.beFirst")
        : t("communityPage.events.confirmedCount", { count: rsvps.length });
  }

  const run = async (action, errorKey) => {
    if (busy) return;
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
    <article className="card event-card">
      <EventCover path={event.cover_path} className="event-card-cover">
        <div className="event-date-seal" aria-hidden="true">
          <span className="event-date-seal-month">{sealMonth}</span>
          <span className="event-date-seal-day">{sealDay}</span>
        </div>
        {countdown && (
          <div className="event-countdown" role="status">
            {t(`communityPage.events.countdown.${countdown.key}`, countdown.vars)}
          </div>
        )}
      </EventCover>

      <div className="event-card-body">
        {/* Rascunho: só admin recebe da RLS */}
        {!event.published_at && (
          <span className="event-draft-tag">{t("communityPage.events.draftTag")}</span>
        )}
        <h3 className="event-card-title">{event.title}</h3>

        <ul className="event-card-infos">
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

        {event.description && <p className="event-card-description">{event.description}</p>}

        <div className="event-card-attendees">
          <AttendeeStack rsvps={rsvps} />
          <span className="event-attendees-text">{countText}</span>
        </div>

        <div className="event-card-actions">
          <div className="event-rsvp-slot">
            {iConfirmed ? (
              <>
                <div className="event-btn event-attending-tag">
                  <Check size={18} aria-hidden="true" />
                  {t("communityPage.events.attending")}
                </div>
                <button
                  type="button"
                  className="event-undo-link"
                  onClick={() => run(onUndo, "undo")}
                  disabled={busy}
                >
                  {t("communityPage.events.undo")}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="event-btn event-btn--attend"
                onClick={() => run(onConfirm, "confirm")}
                disabled={busy}
              >
                {t("communityPage.events.attend")}
              </button>
            )}
          </div>

          {meetUrl ? (
            <a className="event-btn event-btn--meet" href={meetUrl} target="_blank" rel="noopener noreferrer">
              <Video size={18} aria-hidden="true" />
              {t("communityPage.events.joinMeet")}
            </a>
          ) : (
            <span />
          )}

          <a className="event-btn event-btn--calendar" href={calendarUrl} target="_blank" rel="noopener noreferrer">
            <CalendarPlus size={18} aria-hidden="true" />
            {t("communityPage.events.addToCalendar")}
          </a>
        </div>
      </div>
    </article>
  );
};

// =========================
// CARD DE EVENTO PASSADO
// =========================
const PastEventCard = ({ event, rsvps }) => {
  const { t, i18n } = useTranslation("dashboard");
  const dateText = new Intl.DateTimeFormat(i18n.language, {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(event.starts_at));

  return (
    <article className="card past-event-card">
      <EventCover path={event.photo_path || event.cover_path} className="past-event-cover" />
      <div className="past-event-body">
        <span className="past-event-date">
          <CalendarDays size={14} aria-hidden="true" /> {dateText}
        </span>
        {/* Rascunho passado: só admin recebe da RLS */}
        {!event.published_at && (
          <span className="event-draft-tag">{t("communityPage.events.draftTag")}</span>
        )}
        <h4 className="past-event-title">{event.title}</h4>
        {event.description && <p className="past-event-description">{event.description}</p>}
        <div className="event-card-attendees event-card-attendees--small">
          <AttendeeStack rsvps={rsvps} />
          <span className="event-attendees-text">
            {rsvps.length === 0
              ? t("communityPage.events.noParticipants")
              : t("communityPage.events.participated", { count: rsvps.length })}
          </span>
        </div>
      </div>
    </article>
  );
};

// =========================
// ABA
// =========================
const EventsTab = ({ eventsState, now }) => {
  const { t } = useTranslation("dashboard");
  const { userId, events, rsvps, loading, error, confirmAttendance, undoAttendance } = eventsState;
  const [pastVisible, setPastVisible] = useState(PAST_PAGE_SIZE);

  if (loading) {
    return (
      <div className="loading-message">
        <p>{t("communityPage.events.loading")}</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="error-message">
        <p>{t("communityPage.events.loadError")}</p>
      </div>
    );
  }

  // events vem do mais recente para o mais antigo (starts_at desc)
  const upcoming = events.filter((e) => !isEventPast(e, now)).reverse();
  const past = events.filter((e) => isEventPast(e, now));

  return (
    <div className="events-tab">
      <section className="events-section" aria-labelledby="events-upcoming-title">
        <h3 id="events-upcoming-title" className="events-section-title">
          {t("communityPage.events.upcomingTitle")}
        </h3>

        {upcoming.length === 0 ? (
          <div className="events-empty">
            <Hourglass size={28} aria-hidden="true" />
            <p>{t("communityPage.events.empty")}</p>
          </div>
        ) : (
          <div className="events-upcoming-list">
            {upcoming.map((event) => (
              <UpcomingEventCard
                key={event.id}
                event={event}
                rsvps={rsvps[event.id] || []}
                userId={userId}
                now={now}
                onConfirm={confirmAttendance}
                onUndo={undoAttendance}
              />
            ))}
          </div>
        )}
      </section>

      {past.length > 0 && (
        <section className="events-section" aria-labelledby="events-past-title">
          <h3 id="events-past-title" className="events-section-title">
            {t("communityPage.events.pastTitle")}
          </h3>
          <p className="events-section-subtitle">{t("communityPage.events.pastSubtitle")}</p>

          <div className="events-past-grid">
            {past.slice(0, pastVisible).map((event) => (
              <PastEventCard key={event.id} event={event} rsvps={rsvps[event.id] || []} />
            ))}
          </div>

          {pastVisible < past.length && (
            <div className="events-see-more">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setPastVisible((v) => v + PAST_PAGE_SIZE)}
              >
                {t("communityPage.events.seeMore")}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default EventsTab;
