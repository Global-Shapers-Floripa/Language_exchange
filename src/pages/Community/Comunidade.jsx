import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import DashboardLayout from "../../components/layout/DashboardLayout";
import { usePublicSessions } from "../../hooks/usePublicSessions";
import { useCommunityBadges } from "../../hooks/useCommunityBadges";
import { useSessionReactions } from "../../hooks/useSessionReactions";
import CommunitySessionModal from "../../components/common/CommunitySessionModal";
import SessionCard from "../../components/common/SessionCard";
import BadgeWall from "../../components/common/BadgeWall";
import BadgeCatalog from "../../components/common/BadgeCatalog";
import EventsTab from "./EventsTab";
import { useEvents } from "../../hooks/useEvents";
import { isEventPast } from "../../utils/events";

import "./comunidade.css";

// Abas na URL (?tab=eventos, ?tab=insignias), como em Conexões; sem ?tab
// (ou valor desconhecido) = Sessões. Trocar de aba cria entrada no histórico.
const TABS = ["sessoes", "eventos", "insignias"];
const DEFAULT_TAB = "sessoes";
const TAB_LABEL_KEYS = {
  sessoes: "communityPage.tabs.sessions",
  eventos: "communityPage.tabs.events",
  insignias: "communityPage.tabs.badges",
};

// Relógio que anda de minuto em minuto (contagem regressiva dos eventos e
// a passagem de "próximo" para "passado" sem recarregar a página)
const useMinuteClock = () => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let interval;
    const timeout = setTimeout(() => {
      setNow(Date.now());
      interval = setInterval(() => setNow(Date.now()), 60_000);
    }, 60_000 - (Date.now() % 60_000));
    return () => {
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, []);
  return now;
};

const Comunidade = () => {
  const { t } = useTranslation("dashboard");
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const activeTab = TABS.includes(tabParam) ? tabParam : DEFAULT_TAB;

  const switchTab = (tab) => {
    if (tab !== activeTab) setSearchParams(tab === DEFAULT_TAB ? {} : { tab });
  };
  const { publicSessions, loading, error } = usePublicSessions();
  const { counts, likedByMe, toggleReaction } = useSessionReactions(
    publicSessions.map((session) => session.id),
  );
  const [selectedSession, setSelectedSession] = useState(null);

  // Eventos carregam em qualquer aba: a pílula "Novo" da aba depende deles
  const eventsState = useEvents();
  const now = useMinuteClock();
  // Rascunho (só o admin vê) não acende a pílula
  const hasUpcomingEvent = eventsState.events.some((e) => e.published_at && !isEventPast(e, now));

  const {
    achievements,
    holderCounts,
    hasMore,
    loading: loadingBadges,
    loadMore,
  } = useCommunityBadges();

  const getReaction = (sessionId) => ({
    count: counts[sessionId] || 0,
    likedByMe: likedByMe.has(sessionId),
    onToggle: () => toggleReaction(sessionId),
  });

  return (
    <DashboardLayout>
      <div className="community-header">
        <h2>{t("sidebar.community")}</h2>
      </div>

      {/* ========================= */}
      {/* ABAS */}
      {/* ========================= */}
      <div className="community-tabs" role="tablist">
        {TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            className={`community-tab ${activeTab === tab ? "community-tab--active" : ""}`}
            onClick={() => switchTab(tab)}
          >
            {t(TAB_LABEL_KEYS[tab])}
            {tab === "eventos" && hasUpcomingEvent && (
              <span className="community-tab-pill">{t("communityPage.tabs.newPill")}</span>
            )}
          </button>
        ))}
      </div>

      {activeTab === "sessoes" && (
        <>
          {loading && (
            <div className="state-message state-message--loading">
              <p>{t("communityPage.loading")}</p>
            </div>
          )}

          {error && (
            <div className="state-message state-message--error">
              <p>{t("communityPage.loadError", { error })}</p>
            </div>
          )}

          {!loading && !error && publicSessions.length === 0 && (
            <div className="state-message state-message--empty">
              <p>{t("communityPage.empty")}</p>
            </div>
          )}

          {!loading && !error && publicSessions.length > 0 && (
            <div className="community-grid">
              {publicSessions.map((session) => (
                <SessionCard
                  key={session.id}
                  photoUrl={session.session_photo_url}
                  personA={session.owner}
                  personB={session.partner}
                  date={session.date}
                  duration={session.duration}
                  languages={session.languages}
                  reaction={getReaction(session.id)}
                  onClick={() => setSelectedSession(session)}
                />
              ))}
            </div>
          )}

          <CommunitySessionModal
            session={selectedSession}
            reaction={selectedSession ? getReaction(selectedSession.id) : null}
            onClose={() => setSelectedSession(null)}
          />
        </>
      )}

      {activeTab === "eventos" && <EventsTab eventsState={eventsState} now={now} />}

      {activeTab === "insignias" && (
        <div className="community-badges-panel">
          <BadgeCatalog holderCounts={holderCounts} loading={loadingBadges} />
          <BadgeWall
            achievements={achievements}
            hasMore={hasMore}
            loading={loadingBadges}
            onLoadMore={loadMore}
          />
        </div>
      )}
    </DashboardLayout>
  );
};

export default Comunidade;
