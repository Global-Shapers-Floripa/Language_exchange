import React, { useState } from "react";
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

import "./comunidade.css";

// Abas na URL (?tab=insignias), como em Conexões; sem ?tab (ou valor
// desconhecido) = Sessões. Trocar de aba cria entrada no histórico.
const TABS = ["sessoes", "insignias"];
const DEFAULT_TAB = "sessoes";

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
            {tab === "sessoes" ? t("communityPage.tabs.sessions") : t("communityPage.tabs.badges")}
          </button>
        ))}
      </div>

      {activeTab === "sessoes" && (
        <>
          {loading && (
            <div className="loading-message">
              <p>{t("communityPage.loading")}</p>
            </div>
          )}

          {error && (
            <div className="error-message">
              <p>{t("communityPage.loadError", { error })}</p>
            </div>
          )}

          {!loading && !error && publicSessions.length === 0 && (
            <div className="empty-message">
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
