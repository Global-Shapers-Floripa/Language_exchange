import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import DashboardLayout from "../../components/layout/DashboardLayout";
import { supabase } from "../../services/supabaseClient";
import Swal from "sweetalert2";
import PartnerModal from "../../components/common/PartnerModal";
import IncomingRequestCard from "./IncomingRequestCard";
import NextCallCard from "./NextCallCard";
import ScheduleCard from "./ScheduleCard";
import SuggestedPeople from "./SuggestedPeople";
import { LogSessionCard, SurveyCard } from "./HomeShortcuts";
import WhatsAppBanner from "../../components/common/WhatsAppBanner";
import PushCard from "../../components/common/PushCard";
import ProficiencyTestBanner from "../../components/common/ProficiencyTestBanner";
import { getResourceList } from "../Resources/resourceList";
import SurveyPopup from "../../components/common/SurveyPopup";
import { hasAnsweredSurvey } from "../../components/common/surveyConfig";
import { useHomeData } from "../../hooks/useHomeData";
import { PenLine } from "lucide-react";

import "./dashboard.css";
import "../Resources/recursos.css";

// Banner do grupo do WhatsApp ("Toda a comunidade em um só lugar") em
// stand-by: escondido por enquanto, sem apagar o componente. Para voltar a
// mostrar, é só trocar para true.
const SHOW_WHATSAPP_BANNER = false;

// =========================
// INÍCIO ("o que fazer agora")
// =========================
// De cima para baixo: avisos → pedido recebido → próxima call + "Bora
// marcar?" (com a pesquisa e o "Registrar" na pilha da esquerda) →
// "Comece uma conversa esta semana" → teste de nível → balões de recursos.
// Cada bloco só aparece se tiver conteúdo; os números e o Mapa de Bandeiras
// foram para Sessões e Conexões.
const Dashboard = () => {
  const navigate = useNavigate();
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

  // Pesquisa de satisfação (remover quando encerrar): o pop-up some depois
  // de responder; o card da pilha da esquerda fica sempre.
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

  // Três jeitos de montar a linha (no celular tudo empilha):
  // - com "Bora marcar?": esquerda (40%) = call ou "Registrar" (cresce para
  //   igualar a altura) + faixa da pesquisa; direita (60%) = "Bora marcar?";
  // - sem ele, com call: call na linha inteira e a faixa da pesquisa embaixo;
  // - sem ele e sem call: "Registrar" e pesquisa, duas faixas lado a lado.
  let actionRow;
  if (showHomeSkeleton) {
    actionRow = (
      <div className="home-action-row home-action-row--split">
        <div className="home-skeleton home-skeleton--block" />
        <div className="home-skeleton home-skeleton--block" />
      </div>
    );
  } else {
    const topCard = hasCallBlock ? (
      <NextCallCard
        nextCall={nextCall}
        pendingPractice={pendingPractice}
        onRefresh={refreshHome}
      />
    ) : (
      <LogSessionCard />
    );
    const surveyCard = <SurveyCard onAnswered={handleSurveyAnswered} />;

    if (hasScheduleBlock) {
      actionRow = (
        <div className="home-action-row home-action-row--split">
          <div className="home-left-stack">
            {topCard}
            {surveyCard}
          </div>
          <div className="home-schedule-slot">
            <ScheduleCard
              connections={unpracticed}
              myProfile={myProfile}
              onPropose={(profile) => openPartner(profile, { withCallForm: true })}
            />
          </div>
        </div>
      );
    } else {
      actionRow = (
        <div
          className={`home-action-row ${hasCallBlock ? "home-action-row--full" : "home-action-row--strips"}`}
        >
          {topCard}
          {surveyCard}
        </div>
      );
    }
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

        {/* 2. SUA PRÓXIMA CALL (OU REGISTRAR) + PESQUISA | BORA MARCAR? */}
        {actionRow}

        {/* 3. COMECE UMA CONVERSA ESTA SEMANA */}
        <SuggestedPeople
          relatedIds={relatedIds}
          waiting={showHomeSkeleton}
          onOpen={openPartner}
        />

        {/* 4. TESTE DE NÍVEL (o mesmo banner da página Recursos) */}
        <div className="home-proficiency">
          <ProficiencyTestBanner />
        </div>

        {/* 5. RECURSOS: os 4 no computador; no celular só Quebra-gelos + link */}
        <section className="home-resources">
          <div className="resources-grid home-resources-grid">
            {getResourceList(td).map((item) => (
              <div
                className={`resource-card ${item.themeClass} home-resource-card${item.pdfKey === "quebragelos" ? " home-resource-card--featured" : ""}`}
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
          <Link className="home-link home-resources-all" to="/resources">
            {td("home.resources.seeAll")}
          </Link>
        </section>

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
