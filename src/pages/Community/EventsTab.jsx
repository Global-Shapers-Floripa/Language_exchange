import React, { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, Hourglass } from "lucide-react";
import EventDetailsModal from "../../components/common/EventDetailsModal";
import EventPhotoViewer from "../../components/common/EventPhotoViewer";
import {
  AttendeeStack,
  EventActions,
  EventCover,
  EventInfoList,
} from "../../components/common/EventParts";
import { cardKeyHandler } from "../../components/common/eventCardKeys";
import { getEventCountdown, getEventMainImagePath, isEventPast } from "../../utils/events";

import "./events-tab.css";

// Aba "Eventos" da Comunidade: próximos eventos (cards grandes, confirmar
// presença, Meet, agenda, contagem regressiva para quem confirmou) e
// eventos passados (foto + quem esteve lá). Clicar num card abre o modal de
// detalhes (os botões de dentro do card não abrem). Os dados vêm de
// useEvents, que a página Comunidade chama (a pílula "Novo" da aba usa a
// mesma lista).

const PAST_PAGE_SIZE = 6;
const DESCRIPTION_MAX_LINES = 3;
// Mesmo line-height da descrição em events-tab.css (.event-card-description)
const DESCRIPTION_LINE_HEIGHT = 20;
const MOBILE_QUERY = "(max-width: 900px)";

// =========================
// QUANTAS LINHAS DE DESCRIÇÃO CABEM
// =========================
// No computador o card tem altura fixa. Mede o espaço que sobra para a
// descrição depois do título, infos, fotinhas e botões e escolhe 3, 2 ou 1
// linha inteira — o corte é sempre do line-clamp (com "..."), nunca do card.
// No celular a altura é livre: sempre 3 linhas.
const useDescriptionLines = () => {
  const bodyRef = useRef(null);
  const descRef = useRef(null);
  const [lines, setLines] = useState(DESCRIPTION_MAX_LINES);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    const desc = descRef.current;
    if (!body || !desc || typeof ResizeObserver === "undefined") return undefined;

    const measure = () => {
      if (window.matchMedia(MOBILE_QUERY).matches) {
        setLines(DESCRIPTION_MAX_LINES);
        return;
      }
      const style = getComputedStyle(body);
      const gap = parseFloat(style.rowGap) || 0;
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const children = [...body.children].filter((child) => !child.hidden);
      const others = children
        .filter((child) => child !== desc)
        .reduce((sum, child) => sum + child.offsetHeight, 0);
      const available = body.clientHeight - padding - others - gap * (children.length - 1);
      const fit = Math.floor(available / DESCRIPTION_LINE_HEIGHT);
      setLines(Math.max(1, Math.min(DESCRIPTION_MAX_LINES, fit)));
    };

    const observer = new ResizeObserver(measure);
    observer.observe(body);
    [...body.children].forEach((child) => child !== desc && observer.observe(child));
    return () => observer.disconnect();
  }, []);

  return { bodyRef, descRef, lines };
};

// =========================
// CARD DE PRÓXIMO EVENTO
// =========================
const UpcomingEventCard = ({ event, rsvps, userId, now, onConfirm, onUndo, onOpen }) => {
  const { t, i18n } = useTranslation("dashboard");
  const { bodyRef, descRef, lines } = useDescriptionLines();
  const locale = i18n.language;
  const start = new Date(event.starts_at);

  const iConfirmed = rsvps.some((r) => r.user_id === userId);
  const othersCount = rsvps.filter((r) => r.user_id !== userId).length;
  const countdown = iConfirmed ? getEventCountdown(event, now) : null;

  const sealMonth = new Intl.DateTimeFormat(locale, { month: "short" }).format(start).replace(".", "");
  const sealDay = new Intl.DateTimeFormat(locale, { day: "numeric" }).format(start);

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

  return (
    <article
      className="card event-card event-card--clickable"
      role="button"
      tabIndex={0}
      aria-label={t("communityPage.events.openDetails", { title: event.title })}
      onClick={onOpen}
      onKeyDown={cardKeyHandler(onOpen)}
    >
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

      <div className="event-card-body" ref={bodyRef}>
        {/* Rascunho: só admin recebe da RLS */}
        {!event.published_at && (
          <span className="event-draft-tag">{t("communityPage.events.draftTag")}</span>
        )}
        <h3 className="event-card-title">{event.title}</h3>

        <EventInfoList event={event} />

        <p
          ref={descRef}
          className="event-card-description"
          style={{ WebkitLineClamp: lines, lineClamp: lines, maxHeight: lines * DESCRIPTION_LINE_HEIGHT }}
          hidden={!event.description}
        >
          {event.description}
        </p>

        <div className="event-card-attendees">
          <AttendeeStack rsvps={rsvps} />
          <span className="event-attendees-text">{countText}</span>
        </div>

        <EventActions event={event} iConfirmed={iConfirmed} onConfirm={onConfirm} onUndo={onUndo} />
      </div>
    </article>
  );
};

// =========================
// CARD DE EVENTO PASSADO
// =========================
const PastEventCard = ({ event, rsvps, onOpen, onOpenPhoto }) => {
  const { t, i18n } = useTranslation("dashboard");
  const dateText = new Intl.DateTimeFormat(i18n.language, {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(event.starts_at));

  return (
    <article
      className="card past-event-card event-card--clickable"
      role="button"
      tabIndex={0}
      aria-label={t("communityPage.events.openDetails", { title: event.title })}
      onClick={onOpen}
      onKeyDown={cardKeyHandler(onOpen)}
    >
      <EventCover
        path={getEventMainImagePath(event)}
        className="past-event-cover"
        onImageClick={onOpenPhoto}
        imageAlt={t("communityPage.events.openPhoto")}
      />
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
  const [openEventId, setOpenEventId] = useState(null);
  const [photo, setPhoto] = useState(null); // { url, event }

  if (loading) {
    return (
      <div className="state-message state-message--loading">
        <p>{t("communityPage.events.loading")}</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="state-message state-message--error">
        <p>{t("communityPage.events.loadError")}</p>
      </div>
    );
  }

  // events vem do mais recente para o mais antigo (starts_at desc)
  const upcoming = events.filter((e) => !isEventPast(e, now)).reverse();
  const past = events.filter((e) => isEventPast(e, now));
  const openEvent = events.find((e) => e.id === openEventId) || null;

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
                onOpen={() => setOpenEventId(event.id)}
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
              <PastEventCard
                key={event.id}
                event={event}
                rsvps={rsvps[event.id] || []}
                onOpen={() => setOpenEventId(event.id)}
                onOpenPhoto={(url) => setPhoto({ url, event })}
              />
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

      {openEvent && (
        <EventDetailsModal
          event={openEvent}
          rsvps={rsvps[openEvent.id] || []}
          userId={userId}
          onConfirm={confirmAttendance}
          onUndo={undoAttendance}
          onClose={() => setOpenEventId(null)}
        />
      )}

      {photo && <EventPhotoViewer url={photo.url} event={photo.event} onClose={() => setPhoto(null)} />}
    </div>
  );
};

export default EventsTab;
