import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import DashboardLayout from "../../components/layout/DashboardLayout";
import { supabase } from "../../services/supabaseClient";
import Swal from "sweetalert2";
import PartnerModal from "../../components/common/PartnerModal";
import IncomingRequestCard from "./IncomingRequestCard";
import NextCallCard from "./NextCallCard";
import ScheduleCard from "./ScheduleCard";
import SuggestedPeople from "./SuggestedPeople";
import HomeShortcuts from "./HomeShortcuts";
import WhatsAppBanner from "../../components/common/WhatsAppBanner";
import PushCard from "../../components/common/PushCard";
import SurveyPopup from "../../components/common/SurveyPopup";
import { hasAnsweredSurvey } from "../../components/common/surveyConfig";
import { useHomeData } from "../../hooks/useHomeData";
import { useCountryProgress } from "../../hooks/useCountryProgress";
import { getFlagUrl } from "../../utils/countryFlag";
import { COUNTRIES } from "../../constants/countries";
import { Globe, Book, MessageCircle, Calendar, PenLine } from "lucide-react";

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

// =========================
// INÍCIO ("o que fazer agora")
// =========================
// De cima para baixo: avisos → pedido recebido → próxima call + "Bora
// marcar?" → "Comece uma conversa esta semana" → atalhos → mapa de
// bandeiras e recursos. Cada bloco só aparece se tiver conteúdo; os números
// foram para o topo de Sessões e de Conexões (StatsPills).
const Dashboard = () => {
  const navigate = useNavigate();
  const { t } = useTranslation("constants");
  const { t: td } = useTranslation("dashboard");
  const { t: tp } = useTranslation("partners");

  const [currentUser, setCurrentUser] = useState(null);
  const [myProfile, setMyProfile] = useState(null);
  const [isProfileIncomplete, setIsProfileIncomplete] = useState(false);
  // Perfil completo mas sem "o que você procura agora": aviso leve no topo
  const [missingLookingFor, setMissingLookingFor] = useState(false);

  // Modal da pessoa (card do "Comece uma conversa" ou "Propor horário" do
  // "Bora marcar?"). modalOpenCount vira a `key`: remonta a cada abertura,
  // pra openRequestForm/openCallForm valerem de novo.
  const [modal, setModal] = useState({ partner: null, requestForm: false, callForm: false });
  const [modalOpenCount, setModalOpenCount] = useState(0);

  // Pesquisa de satisfação (remover quando encerrar): controla pop-up e
  // atalho juntos, para os dois sumirem na hora do clique em "Responder".
  const [surveyAnswered, setSurveyAnswered] = useState(hasAnsweredSurvey);
  const handleSurveyAnswered = () => setSurveyAnswered(true);
  // Mesma condição do Sweetalert de boas-vindas: quando ele aparece, o
  // pop-up da pesquisa não é mostrado nesse acesso (sem salvar nada no storage).
  const [showWelcomeSwal, setShowWelcomeSwal] = useState(false);

  const {
    nextCall,
    pendingPractice,
    unpracticed,
    relatedIds,
    loading: loadingHome,
    refresh: refreshHome,
  } = useHomeData(currentUser?.id);

  const { countries: countryProgress, loading: loadingCountries } = useCountryProgress();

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
  // ABRIR PESSOA
  // =========================
  // Mesma trava de Parceiros.jsx: sem idiomas no perfil não dá pra conectar
  const openPartner = (partner, { withRequestForm = false, withCallForm = false } = {}) => {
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
      return;
    }
    setModalOpenCount((count) => count + 1);
    setModal({ partner, requestForm: withRequestForm, callForm: withCallForm });
  };

  // =========================
  // CARREGAR PERFIL
  // =========================
  useEffect(() => {
    const loadProfile = async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        const user = session?.user;
        if (!user) return;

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
        setShowWelcomeSwal(incomplete);

        // =========================
        // "TERMINE SEU PERFIL"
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
      }
    };

    loadProfile();
  }, [navigate, td]);

  // =========================
  // LINHA "PRÓXIMA CALL" + "BORA MARCAR?"
  // =========================
  const hasCallBlock = Boolean(nextCall || pendingPractice);
  const hasScheduleBlock = unpracticed.length > 0;
  const showHomeSkeleton = !currentUser || loadingHome;

  let actionRow = null;
  if (showHomeSkeleton) {
    actionRow = (
      <div className="home-action-row">
        <div className="home-skeleton home-skeleton--block" />
        <div className="home-skeleton home-skeleton--block" />
      </div>
    );
  } else if (hasCallBlock || hasScheduleBlock) {
    actionRow = (
      <div
        className={`home-action-row${hasCallBlock && hasScheduleBlock ? "" : " home-action-row--single"}`}
      >
        <NextCallCard
          nextCall={nextCall}
          pendingPractice={pendingPractice}
          onRefresh={refreshHome}
        />
        <ScheduleCard
          connections={unpracticed}
          myProfile={myProfile}
          onPropose={(profile) => openPartner(profile, { withCallForm: true })}
        />
      </div>
    );
  }

  return (
    <DashboardLayout>
      <div className="dash-container">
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

        {/* PESQUISA DE SATISFAÇÃO (pop-up) — remover quando encerrar */}
        {!surveyAnswered && !showWelcomeSwal && (
          <SurveyPopup onAnswered={handleSurveyAnswered} />
        )}

        {/* CONVITE PARA ATIVAR NOTIFICAÇÕES (só para quem ainda não ativou) */}
        <PushCard />

        {/* BANNER WHATSAPP */}
        {SHOW_WHATSAPP_BANNER && <WhatsAppBanner />}

        {/* 1. PEDIDO DE CONEXÃO RECEBIDO (o mais recente, ao vivo) */}
        <IncomingRequestCard currentUser={currentUser} myProfile={myProfile} />

        {/* 2. SUA PRÓXIMA CALL + BORA MARCAR? */}
        {actionRow}

        {/* 3. COMECE UMA CONVERSA ESTA SEMANA */}
        <SuggestedPeople
          relatedIds={relatedIds}
          waiting={showHomeSkeleton}
          onOpen={openPartner}
        />

        {/* 4. ATALHOS */}
        <HomeShortcuts
          showSurvey={!surveyAnswered}
          onSurveyAnswered={handleSurveyAnswered}
        />

        <div className="parceiros-dashboard-preview">
          {/* HEADER */}
          <div className="section-header-dashboard">
            <h3>{td("dashboardPage.flagMap.title")}</h3>
            <a href="/profile?scrollTo=mapa-bandeiras">{td("dashboardPage.flagMap.viewAll")}</a>
          </div>
          {/* PRÉVIA (só decorativa — detalhe completo e clique ficam no Perfil) */}
          <div className="country-flags-preview-row">
            {loadingCountries ? (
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
        key={modalOpenCount}
        partner={modal.partner}
        currentUser={currentUser}
        myProfile={myProfile}
        openRequestForm={modal.requestForm}
        openCallForm={modal.callForm}
        onClose={() => setModal({ partner: null, requestForm: false, callForm: false })}
        onConnectionChange={refreshHome}
        onCallChange={refreshHome}
      />
    </DashboardLayout>
  );
};

export default Dashboard;
