import React, { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import DashboardLayout from "../../components/layout/DashboardLayout";
import {
  PlusCircle,
  X,
  Calendar,
  Clock,
  Trash2,
  Search,
  Globe2,
  Languages,
  Lock,
  Pencil,
} from "lucide-react";
import { confirmAction, notifySuccess, notifyError, notifyInfo } from "../../utils/alerts";
import { useSessions } from "../../hooks/useSessions";
import { usePendingApprovals } from "../../hooks/usePendingApprovals";
import { useAcceptedConnections } from "../../hooks/useAcceptedConnections";
import { useCallInvites, callSessionPrefill } from "../../hooks/useCallInvites";
import { supabase } from "../../services/supabaseClient";
import CallsSection from "../../components/common/CallsSection";
import PartnerModal from "../../components/common/PartnerModal";
import AddSessionModal from "../../components/common/AddSessionModal";
import ConfirmModal from "../../components/common/ConfirmModal";
import PendingApprovalModal from "../../components/common/PendingApprovalModal";
import SessionCard, { SessionCardPeople } from "../../components/common/SessionCard";
import { SessionStatsPills } from "../../components/common/StatsPills";
import FlagMapPreview from "../../components/common/FlagMapPreview";
import { useCountryProgress } from "../../hooks/useCountryProgress";

import "./sessoes.css";

const MySessions = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation("dashboard");

  const { sessions, loading, error, refetch, deleteSession, requestPublicApproval } =
    useSessions();
  const { partners } = useAcceptedConnections();
  const {
    pendingApprovals,
    loading: pendingLoading,
    approve,
    reject,
  } = usePendingApprovals();
  const {
    received: receivedCalls,
    upcoming: upcomingCalls,
    past: pastCalls,
    loading: callsLoading,
    refetch: refetchCalls,
    respondInvite,
    cancelInvite,
  } = useCallInvites();

  // Perfil do usuário logado + parceiro aberto no PartnerModal — usados pelo
  // "Mandar oi" da seção Calls (depois de recusar um convite)
  const [currentUser, setCurrentUser] = useState(null);
  const [myProfile, setMyProfile] = useState(null);
  const [selectedPartner, setSelectedPartner] = useState(null);

  // Rota /sessions é montada do zero a cada navegação (troca de rota do
  // react-router), então ler location.state direto no estado inicial já
  // basta — sem precisar de efeito pra sincronizar.
  // openAddSession: atalho "Registrar" do Início (abre o formulário vazio)
  const [isModalOpen, setIsModalOpen] = useState(
    () => Boolean(location.state?.preselectedPartnerId || location.state?.openAddSession),
  );
  // Muda depois de registrar uma sessão, pra recarregar os números do topo
  const [statsReloadKey, setStatsReloadKey] = useState(0);
  // Uma consulta só para as pílulas e o Mapa de Bandeiras
  const {
    countries: countryProgress,
    sessionsCount: statsSessionsCount,
    totalMinutes: statsTotalMinutes,
    loading: statsLoading,
  } = useCountryProgress(statsReloadKey);
  const [selectedImage, setSelectedImage] = useState(null);
  const [sessionSearch, setSessionSearch] = useState("");
  const [preselectedPartnerId, setPreselectedPartnerId] = useState(
    () => location.state?.preselectedPartnerId || null,
  );
  // Data/duração/idiomas vindos do lembrete "Vocês praticaram?" de uma call
  // que já passou (seção Calls, no topo desta página)
  const [sessionPrefill, setSessionPrefill] = useState(
    () => location.state?.prefill || null,
  );

  // ADICIONE AQUI
  const [selectedSession, setSelectedSession] = useState(null);
  const [selectedApproval, setSelectedApproval] = useState(null);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  // Sessão aberta no formulário de edição (AddSessionModal em modo edição)
  const [editingSession, setEditingSession] = useState(null);
  const [deleteErrorMessage, setDeleteErrorMessage] = useState(null);

  // Limpa o state da navegação pra um refresh/voltar não reabrir o modal
  useEffect(() => {
    if (location.state?.preselectedPartnerId || location.state?.openAddSession) {
      navigate(location.pathname + location.hash, { replace: true, state: {} });
    }
  }, [location, navigate]);

  useEffect(() => {
    const fetchMyProfile = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        setCurrentUser(user);

        const { data: profile } = await supabase
          .from("profiles")
          .select("full_name, speaks, learns")
          .eq("id", user.id)
          .single();

        if (profile) setMyProfile(profile);
      } catch (err) {
        console.error("Erro ao carregar perfil:", err);
      }
    };

    fetchMyProfile();
  }, []);

  // =========================
  // LINK DIRETO PARA AS CALLS (/sessions#calls)
  // =========================
  // O react-router não rola até o #hash sozinho, e a seção só tem altura
  // depois que os convites carregam — por isso espera o callsLoading.
  useEffect(() => {
    if (location.hash === "#calls" && !callsLoading) {
      document.getElementById("calls")?.scrollIntoView({ behavior: "smooth" });
    }
  }, [location.hash, callsLoading]);

  const handleSessionAdded = () => {
    if (refetch) {
      refetch();
    }
    setStatsReloadKey((key) => key + 1);
    // A sessão nova pode ser a de uma call do lembrete "Vocês praticaram?"
    // — recarrega pra ele sumir
    refetchCalls();
  };

  // Lembrete "Vocês praticaram?": abre o formulário já preenchido com os
  // dados da call (a pessoa ainda pode editar tudo)
  const handleLogSessionFromCall = (invite) => {
    setPreselectedPartnerId(invite.otherProfile?.id || null);
    setSessionPrefill(callSessionPrefill(invite));
    setIsModalOpen(true);
  };

  // =========================
  // EDITAR SESSÃO
  // =========================
  const handleEditSession = (session) => {
    setSelectedSession(null);
    setEditingSession(session);
  };

  // result vem de useAddSession.updateSession. O status final é o que o
  // banco devolveu (pública editada volta para aguardando lá, não aqui).
  const handleSessionSaved = (result) => {
    const session = editingSession;
    refetch();

    if (result.unchanged) {
      notifyInfo(undefined, t("sessions.editModal.nothingChanged"));
      return;
    }

    const backToApproval =
      session?.status === "publica" && result.status === "pendente_aprovacao";

    // titleText/text: o nome vem do perfil do parceiro
    notifySuccess(
      t("sessions.editModal.savedTitle"),
      backToApproval ? t("sessions.editModal.savedPendingText", { partner: session.partner }) : undefined,
    );
  };

  const confirmDeleteSession = async () => {
    if (!selectedSession) return;

    const result = await deleteSession(selectedSession.id);

    if (result.success) {
      setSelectedSession(null);
      setStatsReloadKey((key) => key + 1);
    } else {
      setDeleteErrorMessage(result.error);
    }
  };

  const handleMakePublic = async (session) => {
    // Texto puro (o wrapper usa titleText/text): o nome vem do perfil do
    // parceiro, e no Swal "html"/"title" viram HTML de verdade.
    const confirmResult = await confirmAction({
      title: t("sessions.makePublicSwal.title"),
      text: t("sessions.makePublicSwal.html", { partner: session.partner }),
      confirmText: t("sessions.makePublicSwal.confirmText"),
      cancelText: t("confirmModal.cancel"),
    });

    if (!confirmResult.isConfirmed) return;

    const result = await requestPublicApproval(session);

    if (result.success) {
      setSelectedSession(null);
      notifySuccess(
        t("sessions.makePublicSwal.successTitle"),
        t("sessions.makePublicSwal.successText", { partner: session.partner }),
      );
    } else {
      notifyError(t("sessions.swalErrorTitle"), result.error || t("sessions.makePublicError"));
    }
  };

  const handleApprove = async (sessionId) => {
    const result = await approve(sessionId);
    if (result.success) {
      // Sessão virou pública: passa a aparecer também na lista de "Minhas
      // Sessões" de quem só participou como parceiro.
      refetch();
    } else {
      notifyError(t("sessions.swalErrorTitle"), result.error || t("sessions.approveError"));
    }
    return result;
  };

  const handleReject = async (sessionId) => {
    const result = await reject(sessionId);
    if (!result.success) {
      notifyError(t("sessions.swalErrorTitle"), result.error || t("sessions.rejectError"));
    }
    return result;
  };

  const formatLanguages = (langs) => {
    if (!langs) return [];
    if (Array.isArray(langs)) return langs;
    return typeof langs === "string" ? langs.split(",") : [langs];
  };

  const renderVisibilityBadge = (status) => {
    if (status === "pendente_aprovacao") {
      return (
        <span className="session-visibility-badge session-visibility-badge--pending">
          {t("sessions.visibility.pendingApproval")}
        </span>
      );
    }

    if (status === "publica") {
      return (
        <span className="session-visibility-badge session-visibility-badge--public">
          <Globe2 size={14} />
          {t("sessions.visibility.public")}
        </span>
      );
    }

    if (status === "privada") {
      return (
        <span className="session-visibility-badge session-visibility-badge--private">
          <Lock size={14} />
          {t("sessions.visibility.private")}
        </span>
      );
    }

    return null;
  };

  // =========================
  // FILTRO DE BUSCA
  // =========================
  // Busca em tempo real, case-insensitive e por correspondência parcial em
  // parceiro, idioma, hub e país.
  const filteredSessions = sessions.filter((session) => {
    const searchStr = sessionSearch.trim().toLowerCase();
    if (!searchStr) return true;

    return (
      (session.partner || "").toLowerCase().includes(searchStr) ||
      (session.languages || "").toLowerCase().includes(searchStr) ||
      (session.hub || "").toLowerCase().includes(searchStr) ||
      (session.country || "").toLowerCase().includes(searchStr)
    );
  });

  return (
    <DashboardLayout>
      <div className="sessions-page">
        <div className="sessions-header">
          <h2>{t("sessions.title")}</h2>

          <div className="sessions-header-actions">
            <div className="container-new-session-btn">
              <button
                className="btn btn-primary"
                onClick={() => setIsModalOpen(true)}
              >
                <PlusCircle size={20} />
                {t("sessions.newSession")}
              </button>
            </div>
          </div>
        </div>

        {/* NÚMEROS (vieram do Início) */}
        <SessionStatsPills
          countries={countryProgress}
          sessionsCount={statsSessionsCount}
          totalMinutes={statsTotalMinutes}
          loading={statsLoading}
        />

        {/* CALLS (convites, próximas calls e lembrete "Vocês praticaram?").
            O contêiner com id existe sempre, mesmo quando a seção não tem nada
            pra mostrar, pra links /sessions#calls não quebrarem. */}
        <div id="calls" className="sessions-calls-anchor">
          <CallsSection
            received={receivedCalls}
            upcoming={upcomingCalls}
            past={pastCalls}
            onRespond={respondInvite}
            onCancel={cancelInvite}
            onRefresh={refetchCalls}
            onSayHi={(profile) => setSelectedPartner(profile)}
            onLogSession={handleLogSessionFromCall}
          />
        </div>

        {/* PEDIDOS DE SESSÃO PÚBLICA (eu como parceiro) */}
        {!pendingLoading && pendingApprovals.length > 0 && (
          <div className="pending-approvals-section">
            <h3>{t("sessions.pendingApprovals.sectionTitle")}</h3>

            <div className="pending-approvals-list">
              {pendingApprovals.map((item) => (
                <div key={item.id} className="pending-approval-card">
                  <div className="pending-approval-thumb">
                    {item.session_photo_url ? (
                      <img src={item.session_photo_url} alt={item.requester} loading="lazy" />
                    ) : (
                      <div className="pending-approval-thumb-placeholder">
                        {t("sessions.noPhoto")}
                      </div>
                    )}
                  </div>

                  <div className="pending-approval-body">
                    <p className="pending-approval-title">
                      <strong>{item.requester}</strong>{" "}
                      {t("sessions.pendingApprovals.itemTitle", { hub: item.hub })}
                    </p>

                    <div className="pending-approval-meta">
                      <span>
                        <Calendar size={16} />
                        {item.date}
                      </span>
                      <span>
                        <Languages size={16} />
                        {item.languages}
                      </span>
                    </div>
                  </div>

                  <button
                    className="btn btn-secondary pending-approval-review-btn"
                    onClick={() => setSelectedApproval(item)}
                  >
                    {t("sessions.pendingApprovals.review")}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SESSÕES REGISTRADAS: título + busca na mesma linha */}
        <section className="sessions-registered">
          <div className="sessions-section-header">
            <h2 className="sessions-section-title">{t("dashboardPage.stats.sessionsLogged")}</h2>
            {!loading && !error && sessions.length > 0 && (
              <div className="sessions-search-wrapper">
                <Search size={16} className="sessions-search-icon" />
                <input
                  type="text"
                  className="input sessions-search-input"
                  placeholder={t("sessions.searchPlaceholder")}
                  value={sessionSearch}
                  onChange={(e) => setSessionSearch(e.target.value)}
                />
              </div>
            )}
          </div>

          {/* LOADING */}
          {loading && (
            <div className="state-message state-message--loading">
              <p>{t("sessions.loading")}</p>
            </div>
          )}

          {/* ERRO */}
          {error && (
            <div className="state-message state-message--error">
              <p>{t("sessions.loadError", { error })}</p>
            </div>
          )}

          {/* VAZIO */}
          {!loading && !error && sessions.length === 0 && (
            <div className="state-message state-message--empty">
              <p>
                {t("sessions.empty")}
              </p>
            </div>
          )}

          {/* SEM RESULTADOS NA BUSCA */}
          {!loading && !error && sessions.length > 0 && filteredSessions.length === 0 && (
            <div className="state-message state-message--empty">
              <p>{t("sessions.emptySearch")}</p>
            </div>
          )}

          {/* TABELA */}
          {!loading && !error && filteredSessions.length > 0 && (
            <div className="sessions-grid">
              {filteredSessions.map((session) => (
                <SessionCard
                  key={session.id}
                  photoUrl={session.session_photo_url}
                  personA={session.selfPerson}
                  personB={session.otherPerson}
                  date={session.date}
                  duration={session.duration}
                  languages={session.languages}
                  statusBadge={
                    session.status === "pendente_aprovacao"
                      ? "pending"
                      : session.status === "publica"
                        ? "public"
                        : "private"
                  }
                  onClick={() => setSelectedSession(session)}
                />
              ))}
            </div>
          )}
        </section>

        {/* MAPA DE BANDEIRAS (fim da página) */}
        <FlagMapPreview countryProgress={countryProgress} loading={statsLoading} />
      </div>

      {/* MODAL NOVA SESSÃO */}
      <AddSessionModal
        key={preselectedPartnerId || "new-session"}
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setPreselectedPartnerId(null);
          setSessionPrefill(null);
        }}
        partners={partners}
        initialPartnerId={preselectedPartnerId}
        initialValues={sessionPrefill}
        onSessionAdded={handleSessionAdded}
      />

      {/* MODAL EDITAR SESSÃO — mesmo formulário, uma instância por sessão */}
      {editingSession && (
        <AddSessionModal
          key={`edit-${editingSession.id}`}
          isOpen
          onClose={() => setEditingSession(null)}
          partners={partners}
          editingSession={editingSession}
          onSessionSaved={handleSessionSaved}
        />
      )}

      {/* MODAL FOTO */}
      {selectedImage && (
        <div
          className="sessions-image-modal-overlay"
          onClick={() => setSelectedImage(null)}
        >
          <div className="sessions-image-modal" onClick={(e) => e.stopPropagation()}>
            <button
              className="btn btn-ghost--icon sessions-close-image-btn"
              onClick={() => setSelectedImage(null)}
            >
              <X size={22} />
            </button>
            <img
              src={selectedImage}
              alt={t("sessions.sessionExpandedAlt")}
              loading="lazy"
            />
          </div>
        </div>
      )}

      {selectedSession && (
        <div
          className="le-modal-overlay details-overlay"
          onClick={() => setSelectedSession(null)}
        >
          <div
            className={`le-modal details-modal${
              selectedSession.session_photo_url ? " details-modal--photo" : ""
            }`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="session-details-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="le-modal__header">
              <h2 id="session-details-title" className="le-modal__title">
                {t("sessions.detailsTitle")}
              </h2>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-ghost--icon le-modal__close"
              onClick={() => setSelectedSession(null)}
              aria-label={t("closeModal")}
            >
              <X size={20} />
            </button>

            <div className="le-modal__body">
              {selectedSession.session_photo_url && (
                <div className="details-image-wrapper">
                  <img
                    src={selectedSession.session_photo_url}
                    alt={selectedSession.partner}
                    className="details-image"
                    onClick={() =>
                      setSelectedImage(selectedSession.session_photo_url)
                    }
                    loading="lazy"
                  />
                  <div className="details-image-badge">
                    {renderVisibilityBadge(selectedSession.status)}
                  </div>
                </div>
              )}

              <SessionCardPeople
                personA={selectedSession.selfPerson}
                personB={selectedSession.otherPerson}
                size="lg"
              />

              <div className="details-content">
                {!selectedSession.session_photo_url &&
                  renderVisibilityBadge(selectedSession.status)}

                <div className="detail-row">
                  <Calendar size={18} />
                  <span>{selectedSession.date}</span>
                </div>

                <div className="detail-row">
                  <Clock size={18} />
                  <span>{t("sessions.durationMinutes", { count: selectedSession.duration })}</span>
                </div>

                <div className="detail-row">
                  <Languages size={18} />
                  <div className="languages-cell">
                    {formatLanguages(selectedSession.languages).map(
                      (lang, index) => (
                        <span key={index} className="lang-badge">
                          {lang.trim()}
                        </span>
                      ),
                    )}
                  </div>
                </div>

                {selectedSession.notes && (
                  <div className="session-description">
                    <h4>{t("sessions.notes.label")}</h4>
                    <p>{selectedSession.notes}</p>
                  </div>
                )}
              </div>
            </div>

            {/* Rodapé só para quem registrou: Excluir · Editar · Tornar pública */}
            {selectedSession.isOwner && (
              <div className="le-modal__footer">
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => setIsDeleteConfirmOpen(true)}
                >
                  <Trash2 size={18} />
                  {t("sessions.deleteButton")}
                </button>

                <button
                  type="button"
                  className="btn btn-secondary edit-session-btn"
                  onClick={() => handleEditSession(selectedSession)}
                >
                  <Pencil size={18} />
                  {t("sessions.editButton")}
                </button>

                {selectedSession.status === "privada" && (
                  <button
                    type="button"
                    className="btn btn-primary make-public-btn"
                    onClick={() => handleMakePublic(selectedSession)}
                  >
                    <Globe2 size={18} />
                    {t("sessions.makePublicButton")}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {isDeleteConfirmOpen && (
        <ConfirmModal
          title={t("sessions.deleteConfirm.title")}
          message={t("sessions.deleteConfirm.message", { partner: selectedSession?.partner })}
          confirmText={t("sessions.deleteConfirm.confirmText")}
          onConfirm={confirmDeleteSession}
          onClose={() => setIsDeleteConfirmOpen(false)}
        />
      )}

      {deleteErrorMessage && (
        <div className="info-modal-overlay">
          <div className="info-modal-box">
            <h3>{t("sessions.deleteError.title")}</h3>
            <p>{deleteErrorMessage}</p>
            <button onClick={() => setDeleteErrorMessage(null)}>
              {t("sessions.deleteError.gotIt")}
            </button>
          </div>
        </div>
      )}

      <PendingApprovalModal
        approval={selectedApproval}
        onClose={() => setSelectedApproval(null)}
        onApprove={handleApprove}
        onReject={handleReject}
      />

      {/* "Mandar oi" da seção Calls — o parceiro já é conexão aceita, então
          o modal abre direto nos dados de contato */}
      <PartnerModal
        partner={selectedPartner}
        currentUser={currentUser}
        myProfile={myProfile}
        onClose={() => setSelectedPartner(null)}
        onCallChange={refetchCalls}
      />
    </DashboardLayout>
  );
};

export default MySessions;
