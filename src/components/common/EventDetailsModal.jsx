import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import PersonAvatar from "./PersonAvatar";
import EventPhotoViewer from "./EventPhotoViewer";
import EventPersonModal from "./EventPersonModal";
import { EventActions, EventCover, EventInfoList } from "./EventParts";
import { getEventMainImagePath, isEventPast } from "../../utils/events";
import "./EventDetailsModal.css";

// Modal de detalhes de um evento (Comunidade › Eventos e Admin › Eventos):
// imagem grande (clicável → tela cheia com "Baixar foto"), tags de status,
// título, infos, descrição COMPLETA, quem confirmou/participou (clicar abre
// o perfil) e, em eventos futuros não cancelados, os mesmos botões do card.
// O Admin passa os botões dele em adminActions.
// Desktop: ~720px com rolagem interna; celular: tela cheia. Fecha no X, no
// Esc e clicando fora.
const EventDetailsModal = ({ event, rsvps = [], userId, onConfirm, onUndo, adminActions, onClose }) => {
  const { t } = useTranslation("dashboard");
  const [photoUrl, setPhotoUrl] = useState(null);
  const [personId, setPersonId] = useState(null);
  const dialogRef = useRef(null);

  const past = isEventPast(event);
  const cancelled = Boolean(event.cancelled_at);
  const draft = !event.published_at;
  const iConfirmed = rsvps.some((r) => r.user_id === userId);
  const showActions = !past && !cancelled;

  // Esc fecha o modal — mas não enquanto a foto ou um perfil estão abertos
  // por cima (eles fecham primeiro)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && !photoUrl && !personId) onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose, photoUrl, personId]);

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  const closePerson = useCallback(() => setPersonId(null), []);
  const closePhoto = useCallback(() => setPhotoUrl(null), []);

  return createPortal(
    <>
      <div className="event-details-overlay" onClick={onClose}>
        <div
          ref={dialogRef}
          className="event-details-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="event-details-title"
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="btn btn-ghost btn-ghost--icon event-details-close"
            onClick={onClose}
            aria-label={t("communityPage.events.close")}
          >
            <X size={18} aria-hidden="true" />
          </button>

          <EventCover
            path={getEventMainImagePath(event)}
            className="event-details-cover"
            onImageClick={setPhotoUrl}
            imageAlt={t("communityPage.events.openPhoto")}
          />

          <div className="event-details-body">
            {(draft || cancelled || past) && (
              <div className="event-details-tags">
                {draft && <span className="event-draft-tag">{t("communityPage.events.draftTag")}</span>}
                {cancelled && (
                  <span className="event-status-tag event-status-tag--cancelled">
                    {t("communityPage.events.statusCancelled")}
                  </span>
                )}
                {past && !cancelled && (
                  <span className="event-status-tag">{t("communityPage.events.statusPast")}</span>
                )}
              </div>
            )}

            <h2 id="event-details-title" className="event-details-title">
              {event.title}
            </h2>

            <EventInfoList event={event} />

            {event.description && <p className="event-details-description">{event.description}</p>}

            {showActions && (onConfirm || onUndo) && (
              <EventActions event={event} iConfirmed={iConfirmed} onConfirm={onConfirm} onUndo={onUndo} />
            )}

            {adminActions && <div className="event-details-admin-actions">{adminActions}</div>}

            <section className="event-details-people" aria-labelledby="event-details-people-title">
              <h3 id="event-details-people-title" className="event-details-people-title">
                {past
                  ? t("communityPage.events.participantsTitle", { count: rsvps.length })
                  : t("communityPage.events.confirmedTitle", { count: rsvps.length })}
              </h3>
              {rsvps.length === 0 ? (
                <p className="event-details-muted">
                  {past ? t("communityPage.events.noParticipants") : t("communityPage.events.beFirst")}
                </p>
              ) : (
                <ul className="event-details-people-list">
                  {rsvps.map((r) => {
                    const name = r.profile?.full_name || t("partnerFallbackName");
                    const isMe = r.user_id === userId;
                    const content = (
                      <>
                        <PersonAvatar
                          photoUrl={r.profile?.photo_url}
                          seed={r.user_id}
                          name={name}
                          size={36}
                          clickable={false}
                        />
                        <span>{isMe ? t("communityPage.events.you", { name }) : name}</span>
                      </>
                    );
                    return (
                      <li key={r.user_id}>
                        {isMe ? (
                          <div className="event-details-person">{content}</div>
                        ) : (
                          <button
                            type="button"
                            className="event-details-person event-details-person--button"
                            onClick={() => setPersonId(r.user_id)}
                          >
                            {content}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>

      {photoUrl && <EventPhotoViewer url={photoUrl} event={event} onClose={closePhoto} />}
      <EventPersonModal personId={personId} userId={userId} onClose={closePerson} />
    </>,
    document.body,
  );
};

export default EventDetailsModal;
