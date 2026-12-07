import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import DashboardLayout from "../../components/layout/DashboardLayout";
import { supabase } from "../../services/supabaseClient";
import { confirmAction, notifyInfo } from "../../utils/alerts";
import PartnerModal from "../../components/common/PartnerModal";
import IncomingRequestCard from "./IncomingRequestCard";
import NextCallCard from "./NextCallCard";
import ScheduleCard from "./ScheduleCard";
import SuggestedPeople from "./SuggestedPeople";
import { InstallCard, LogSessionCard, ProficiencyCard, SurveyCard } from "./HomeShortcuts";
import { useInstallPrompt } from "../../hooks/useInstallPrompt";
import WhatsAppBanner from "../../components/common/WhatsAppBanner";
import PushCard from "../../components/common/PushCard";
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
// "Comece uma conversa esta semana" → balões de recursos.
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

  // Modal da pessoa (cards do "Comece uma conversa"). modalOpenCount vira a
  // `key`: remonta a cada abertura, pra openRequestForm valer de novo.
  const [modal, setModal] = useState({ partner: null, requestForm: false });
  const [modalOpenCount, setModalOpenCount] = useState(0);

  // Pesquisa de satisfação (remover quando encerrar): o pop-up some depois
  // de responder; o card da pilha da esquerda fica sempre.
  const [surveyAnswered, setSurveyAnswered] = useState(hasAnsweredSurvey);
  const handleSurveyAnswered = () => setSurveyAnswered(true);
  // App não instalado num navegador que instala: o card "Instale o app"
  // ocupa o lugar do "Sua opinião importa" (mesmo lugar e tamanho)
  const { canInstall } = useInstallPrompt();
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
  const openPartner = (partner, { withRequestForm = false } = {}) => {
    if (isProfileIncomplete) {
      confirmAction({
        title: tp("page.restrictedAccess.title"),
        text: tp("page.restrictedAccess.text"),
        icon: "warning",
        confirmText: tp("page.restrictedAccess.completeProfile"),
        cancelText: tp("page.restrictedAccess.notNow"),
      }).then((result) => {
        if (result.isConfirmed) {
          navigate("/profile?edit=1");
        }
      });
      return;
    }
    setModalOpenCount((count) => count + 1);
    setModal({ partner, requestForm: withRequestForm });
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
          notifyInfo(td("dashboardPage.welcomeSwal.title"), td("dashboardPage.welcomeSwal.text"), {
            confirmButtonText: td("dashboardPage.welcomeSwal.confirmText"),
            allowOutsideClick: true,
            allowEscapeKey: false,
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

  // Duas metades iguais; em cada uma os itens empilham e crescem juntos para
  // as duas terminarem na mesma altura (CSS). O que vai em cada metade:
  // - com "Bora marcar?": esquerda = call compacta (ou "Registrar") + nível
  //   + pesquisa; direita = "Bora marcar?";
  // - sem ele: esquerda = call alta (ou "Registrar"); direita = nível +
  //   pesquisa.
  // No celular vira uma coluna: call/"Registrar" → "Bora marcar?" → nível →
  // pesquisa (ordem pelo CSS).
  let actionRow;
  if (showHomeSkeleton) {
    actionRow = (
      <div className="home-action-row">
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
        size={hasScheduleBlock ? "compact" : "tall"}
      />
    ) : (
      <LogSessionCard />
    );
    const levelCard = <ProficiencyCard />;
    const surveyCard = canInstall ? (
      <InstallCard />
    ) : (
      <SurveyCard onAnswered={handleSurveyAnswered} />
    );

    actionRow = hasScheduleBlock ? (
      <div className="home-action-row">
        <div className="home-half">
          {topCard}
          {levelCard}
          {surveyCard}
        </div>
        <div className="home-half">
          <ScheduleCard connections={unpracticed} myProfile={myProfile} />
        </div>
      </div>
    ) : (
      <div className="home-action-row">
        <div className="home-half">{topCard}</div>
        <div className="home-half">
          {levelCard}
          {surveyCard}
        </div>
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

        {/* 2. SUA PRÓXIMA CALL (OU REGISTRAR) + PESQUISA | BORA MARCAR? */}
        {actionRow}

        {/* 3. COMECE UMA CONVERSA ESTA SEMANA */}
        <SuggestedPeople
          relatedIds={relatedIds}
          waiting={showHomeSkeleton}
          onOpen={openPartner}
        />

        {/* 4. RECURSOS: os 4 no computador; no celular só Quebra-gelos + link */}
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
        onClose={() => setModal({ partner: null, requestForm: false })}
        onConnectionChange={refreshHome}
        onCallChange={refreshHome}
      />
    </DashboardLayout>
  );
};

export default Dashboard;
