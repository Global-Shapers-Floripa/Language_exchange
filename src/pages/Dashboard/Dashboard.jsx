import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import DashboardLayout from "../../components/layout/DashboardLayout";
import { supabase } from "../../services/supabaseClient";
import { getMatches } from "../../services/matchService";
import Swal from "sweetalert2";
import ExplorePartnerCard from "../../components/common/ExplorePartnerCard";
import PartnerModal from "../../components/common/PartnerModal";
import IncomingRequestCard from "./IncomingRequestCard";
import WhatsAppBanner from "../../components/common/WhatsAppBanner";
import PushCard from "../../components/common/PushCard";
import SurveyBanner from "../../components/common/SurveyBanner";
import SurveyPopup from "../../components/common/SurveyPopup";
import { hasAnsweredSurvey } from "../../components/common/surveyConfig";
import { useDashboardStats } from "../../hooks/useDashboardStats";
import { getFlagUrl } from "../../utils/countryFlag";
import { COUNTRIES } from "../../constants/countries";
import { Share2, ImageUp, Clock, Globe, Book, MessageCircle, Calendar, PenLine } from "lucide-react";
import Camera from "../../assets/camera.png";

import "./dashboard.css";
import "../Resources/recursos.css";

// Banner do grupo do WhatsApp ("Toda a comunidade em um só lugar") em
// stand-by: escondido por enquanto, sem apagar o componente. Para voltar a
// mostrar, é só trocar para true.
const SHOW_WHATSAPP_BANNER = false;

// Preview dos 4 recursos "balão" da página /resources — mantido em sincronia
// manual com resourceList em Recursos.jsx (mesma lógica de duplicação já
// usada em matchService/usePartners neste projeto).
// Recebe `td` (useTranslation "dashboard") porque é definida fora do
// componente, sem acesso direto ao hook.
const getResourcePreview = (td) => [
  {
    title: td("dashboardPage.resourcesPreview.items.feedback.title"),
    desc: td("dashboardPage.resourcesPreview.items.feedback.desc"),
    icon: <Book size={24} className="icon-blue" />,
    themeClass: "card-orange",
    pdfKey: "guia-feedback",
  },
  {
    title: td("dashboardPage.resourcesPreview.items.icebreakers.title"),
    desc: td("dashboardPage.resourcesPreview.items.icebreakers.desc"),
    icon: <MessageCircle size={24} className="icon-purple" />,
    themeClass: "card-navy",
    pdfKey: "quebragelos",
  },
  {
    title: td("dashboardPage.resourcesPreview.items.translationToolkit.title"),
    desc: td("dashboardPage.resourcesPreview.items.translationToolkit.desc"),
    icon: <Globe size={24} className="icon-green" />,
    themeClass: "card-blue",
    pdfKey: "traducoes",
  },
  {
    title: td("dashboardPage.resourcesPreview.items.scheduling.title"),
    desc: td("dashboardPage.resourcesPreview.items.scheduling.desc"),
    icon: <Calendar size={24} className="icon-orange" />,
    themeClass: "card-yellow",
    pdfKey: "guia-agendamento",
  },
];

const Dashboard = () => {
  const navigate = useNavigate();
  const { t } = useTranslation("constants");
  const { t: td } = useTranslation("dashboard");
  const { t: tp } = useTranslation("partners");

  const [matches, setMatches] = useState([]);
  const [loadingMatches, setLoadingMatches] = useState(true);

  // Modal da pessoa ao clicar num card de "Conexões sugeridas" — mesmo
  // PartnerModal de Conexões/Explorar (busca sozinho o status da conexão)
  const [currentUser, setCurrentUser] = useState(null);
  const [myProfile, setMyProfile] = useState(null);
  const [isProfileIncomplete, setIsProfileIncomplete] = useState(false);
  // Perfil completo mas sem "o que você procura agora": aviso leve no topo
  const [missingLookingFor, setMissingLookingFor] = useState(false);
  const [selectedPartner, setSelectedPartner] = useState(null);

  // NOVO loading geral
  const [loadingData, setLoadingData] = useState(true);

  // Pesquisa de satisfação (remover quando encerrar): controla pop-up e
  // banner juntos, para os dois sumirem na hora do clique em "Responder".
  const [surveyAnswered, setSurveyAnswered] = useState(hasAnsweredSurvey);
  const handleSurveyAnswered = () => setSurveyAnswered(true);
  // Mesma condição do Sweetalert de boas-vindas: quando ele aparece, o
  // pop-up da pesquisa não é mostrado nesse acesso (sem salvar nada no storage).
  const [showWelcomeSwal, setShowWelcomeSwal] = useState(false);

  const {
    connectionsCount,
    sessionsCount,
    practicedTimeLabel,
    countries,
    countryProgress,
    loading: loadingStats,
  } = useDashboardStats();

  // =========================
  // PRÉVIA DO MAPA DE BANDEIRAS
  // =========================
  // Mesma ordenação da versão completa (Perfil): desbloqueados primeiro
  // (mais conexões -> menos), depois bloqueados — mas só uma amostra, sem
  // precisar mostrar os ~67 países aqui.
  const countryProgressMap = new Map(
    (countryProgress || []).map((country) => [country.code, country]),
  );

  const unlockedPreview = COUNTRIES.filter((country) =>
    countryProgressMap.has(country.code),
  ).sort(
    (a, b) =>
      countryProgressMap.get(b.code).count - countryProgressMap.get(a.code).count,
  );

  const lockedPreview = COUNTRIES.filter(
    (country) => !countryProgressMap.has(country.code),
  );

  const flagsPreview = [...unlockedPreview, ...lockedPreview].slice(0, 12);

  // =========================
  // REGISTRAR SESSÃO
  // =========================
  const handleRegisterSession = () => {
    navigate("/sessions");
  };

  // =========================
  // ABRIR PESSOA SUGERIDA
  // =========================
  // Mesma trava de Parceiros.jsx: sem idiomas no perfil não dá pra conectar
  const handleSuggestedClick = (partner) => {
    if (isProfileIncomplete) {
      Swal.fire({
        title: tp("page.restrictedAccess.title"),
        text: tp("page.restrictedAccess.text"),
        icon: "warning",
        confirmButtonText: tp("page.restrictedAccess.completeProfile"),
        showCancelButton: true,
        cancelButtonText: tp("page.restrictedAccess.notNow"),
      }).then((result) => {
        if (result.isConfirmed) {
          navigate("/profile?edit=1");
        }
      });
    } else {
      setSelectedPartner(partner);
    }
  };

  // =========================
  // CARREGAR DADOS
  // =========================
  useEffect(() => {
    const loadDashboardData = async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        const user = session?.user;

        if (!user) {
          setLoadingData(false);
          return;
        }

        // =========================
        // VERIFICAR PERFIL
        // =========================
        const { data: profile, error: profileError } = await supabase
          .from("profiles")
          .select("full_name, speaks, learns, hub, looking_for")
          .eq("id", user.id)
          .single();

        let incomplete = false;

        if (!profileError && profile) {
          // Regra do "termine seu perfil" (a mesma do Funil do Admin):
          // só speaks + learns. looking_for é só um aviso leve à parte.
          incomplete = !profile.speaks || !profile.learns;
          setMyProfile(profile);
          setMissingLookingFor(!incomplete && !profile.looking_for?.trim());
        }

        setCurrentUser(user);
        setIsProfileIncomplete(incomplete);

        // =========================
        // BUSCAR MATCHES
        // =========================
        const result = await getMatches(user.id);
        setMatches(result);
        setShowWelcomeSwal(incomplete);

        // FINALIZA loading ANTES do modal
        setLoadingData(false);

        // =========================
        // MOSTRAR MODAL
        // =========================
        if (incomplete) {
          Swal.fire({
            title: td("dashboardPage.welcomeSwal.title"),
            text: td("dashboardPage.welcomeSwal.text"),
            icon: "info",
            iconColor: "var(--brand-orange, #FF8400)",
            confirmButtonText: td("dashboardPage.welcomeSwal.confirmText"),
            allowOutsideClick: true,
            allowEscapeKey: false,
            customClass: {
              title: "swal-title-brand",
            },
          }).then((result) => {
            if (result.isConfirmed) {
              navigate("/profile?edit=1");
            }
          });
        }
      } catch (error) {
        console.error(error);
      } finally {
        setLoadingMatches(false);
      }
    };

    loadDashboardData();
  }, [navigate, td]);

  // =========================
  // BLOQUEAR RENDERIZAÇÃO
  // =========================
  if (loadingData) {
    return (
      <DashboardLayout>
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            minHeight: "60vh",
            color: "#666",
            fontSize: "16px",
          }}
        >
          {td("dashboardPage.loading")}
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="dash-container">
        {/* PEDIDO DE CONEXÃO RECEBIDO (o mais recente, ao vivo) */}
        <IncomingRequestCard currentUser={currentUser} myProfile={myProfile} />

        {/* AVISO LEVE: perfil completo, mas sem "o que você procura agora" */}
        {missingLookingFor && (
          <div className="looking-for-tip">
            <PenLine size={18} aria-hidden="true" />
            <p>{td("dashboardPage.lookingForTip.text")}</p>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => navigate("/profile?edit=1&scrollTo=pra-te-conhecer")}
            >
              {td("dashboardPage.lookingForTip.button")}
            </button>
          </div>
        )}

        {/* PESQUISA DE SATISFAÇÃO (pop-up + banner) — remover quando encerrar */}
        {!surveyAnswered && (
          <>
            {!showWelcomeSwal && (
              <SurveyPopup onAnswered={handleSurveyAnswered} />
            )}
            <SurveyBanner onAnswered={handleSurveyAnswered} />
          </>
        )}

        {/* CONVITE PARA ATIVAR NOTIFICAÇÕES (só para quem ainda não ativou) */}
        <PushCard />

        {/* BANNER WHATSAPP */}
        {SHOW_WHATSAPP_BANNER && <WhatsAppBanner />}

        {/* SEÇÃO DASHBOARD (ESTATÍSTICAS) */}
        <div className="dashboard-stats-section">
          <h3 className="dashboard-stats-title">{td("dashboardPage.stats.title")}</h3>

          <div className="dashboard-stats-grid">
            {/* Card 1: Conexões */}
            <div className="card card--stat dashboard-stat-card">
              <div className="dashboard-stat-header">
                <span className="dashboard-stat-label">{td("dashboardPage.stats.connections")}</span>
                <Share2 size={20} className="dashboard-stat-icon" />
              </div>
              <div className="dashboard-stat-content">
                <span className="dashboard-stat-value">
                  {loadingStats ? "…" : connectionsCount}
                </span>
              </div>
            </div>

            {/* Card 2: Sessões registradas */}
            <div className="card card--stat dashboard-stat-card">
              <div className="dashboard-stat-header">
                <span className="dashboard-stat-label">
                  {td("dashboardPage.stats.sessionsLogged")}
                </span>
                <ImageUp size={20} className="dashboard-stat-icon" />
              </div>
              <div className="dashboard-stat-content">
                <span className="dashboard-stat-value">
                  {loadingStats ? "…" : sessionsCount}
                </span>
              </div>
            </div>

            {/* Card 3: Horas praticadas */}
            <div className="card card--stat dashboard-stat-card">
              <div className="dashboard-stat-header">
                <span className="dashboard-stat-label">{td("dashboardPage.stats.hoursPracticed")}</span>
                <Clock size={20} className="dashboard-stat-icon" />
              </div>
              <div className="dashboard-stat-content">
                <span className="dashboard-stat-value">
                  {loadingStats ? "…" : practicedTimeLabel}
                </span>
              </div>
            </div>

            {/* Card 4: Países alcançados */}
            <div className="card card--stat dashboard-stat-card">
              <div className="dashboard-stat-header">
                <span className="dashboard-stat-label">{td("dashboardPage.stats.countriesReached")}</span>
                <Globe size={20} className="dashboard-stat-icon" />
              </div>
              <div className="dashboard-stat-content">
                <span className="dashboard-stat-value">
                  {loadingStats ? "…" : countries.length}
                </span>
                {!loadingStats && countries.length > 0 && (
                  <div className="dashboard-country-flags">
                    {countries.map((code) => {
                      const flagUrl = getFlagUrl(code);
                      return flagUrl ? (
                        <img
                          key={code}
                          src={flagUrl}
                          alt={code}
                          className="dashboard-country-flag"
                        />
                      ) : null;
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Card CTA (Mantido conforme seu código original, mas adapte se não for usar) */}
            <div className="dashboard-cta-card">
              {/* Imagem decorativa adicionada aqui */}
              <img src={Camera} alt="" className="dashboard-cta-decor" />

              <div className="dashboard-cta-text">
                <p>{td("dashboardPage.cta.text")}</p>
              </div>

              <button
                className="btn dashboard-cta-btn"
                onClick={handleRegisterSession}
              >
                {td("dashboardPage.cta.button")}
              </button>
            </div>
          </div>
        </div>

        <div className="parceiros-dashboard-preview">
          {/* HEADER */}
          <div className="section-header-dashboard">
            <h3>{td("dashboardPage.suggestedConnections.title")}</h3>
            <a href="/partners?tab=explore">{td("dashboardPage.suggestedConnections.viewAll")}</a>
          </div>
          {/* MATCHES */}
          <div className="partners-grid">
            {loadingMatches ? (
              <>
                {[1, 2, 3].map((item) => (
                  <div key={item} className="match-skeleton">
                    <div className="skeleton-avatar"></div>
                    <div className="skeleton-line short"></div>
                    <div className="skeleton-line"></div>
                    <div className="skeleton-tags">
                      <span></span>
                      <span></span>
                    </div>
                    <div className="skeleton-button"></div>
                  </div>
                ))}
              </>
            ) : matches.length === 0 ? (
              <p style={{ color: "#666" }}>{td("dashboardPage.suggestedConnections.noneFound")}</p>
            ) : (
              matches
                .slice(0, 4)
                .map((partner) => (
                  <ExplorePartnerCard
                    key={partner.id}
                    partner={partner}
                    onOpen={() => handleSuggestedClick(partner)}
                  />
                ))
            )}
          </div>
        </div>

        <div className="parceiros-dashboard-preview">
          {/* HEADER */}
          <div className="section-header-dashboard">
            <h3>{td("dashboardPage.flagMap.title")}</h3>
            <a href="/profile?scrollTo=mapa-bandeiras">{td("dashboardPage.flagMap.viewAll")}</a>
          </div>
          {/* PRÉVIA (só decorativa — detalhe completo e clique ficam no Perfil) */}
          <div className="country-flags-preview-row">
            {loadingStats ? (
              <p style={{ color: "#666" }}>{td("dashboardPage.flagMap.loading")}</p>
            ) : flagsPreview.length === 0 ? (
              <p style={{ color: "#666" }}>
                {td("dashboardPage.flagMap.empty")}
              </p>
            ) : (
              flagsPreview.map((country) => {
                const unlocked = countryProgressMap.has(country.code);
                const flagUrl = getFlagUrl(country.code);

                return flagUrl ? (
                  <img
                    key={country.code}
                    src={flagUrl}
                    alt={t(`countries.${country.code}`)}
                    title={t(`countries.${country.code}`)}
                    className={`country-flags-preview-flag ${unlocked ? "unlocked" : "locked"}`}
                  />
                ) : null;
              })
            )}
          </div>
        </div>

        <div className="parceiros-dashboard-preview">
          {/* HEADER */}
          <div className="section-header-dashboard">
            <h3>{td("dashboardPage.resourcesPreview.title")}</h3>
            <a href="/resources">{td("dashboardPage.resourcesPreview.viewAll")}</a>
          </div>
          {/* PREVIEW — cada card abre /resources já com o recurso aberto */}
          <div className="resources-grid dashboard-resources-grid">
            {getResourcePreview(td).map((item) => (
              <div
                className={`resource-card ${item.themeClass} dashboard-resource-card--clickable`}
                key={item.pdfKey}
                role="link"
                tabIndex={0}
                onClick={() => navigate(`/resources?open=${item.pdfKey}`)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    navigate(`/resources?open=${item.pdfKey}`);
                  }
                }}
              >
                <div className="resource-icon-wrapper">
                  {item.icon}
                  <h3>{item.title}</h3>
                </div>
                <p>{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <PartnerModal
        partner={selectedPartner}
        currentUser={currentUser}
        myProfile={myProfile}
        onClose={() => setSelectedPartner(null)}
      />
    </DashboardLayout>
  );
};

export default Dashboard;
