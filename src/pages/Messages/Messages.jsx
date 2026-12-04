import React, { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MessageCircle } from "lucide-react";
import DashboardLayout from "../../components/layout/DashboardLayout";
import { supabase } from "../../services/supabaseClient";
import { useChatSummary } from "../../hooks/useChatSummary";
import { useChatViewport } from "../../hooks/useChatViewport";
import ConversationList from "./ConversationList";
import ChatThread from "./ChatThread";
import "./messages.css";

// Mesmos campos que o PartnerModal/ProposeCallForm usam (+ is_approved:
// admin enxerga perfis pendentes pela RLS, mas o chat não abre com eles)
const PROFILE_FIELDS =
  "id, full_name, hub, country, speaks, learns, interests, description, photo_url, is_approved";

// Id do endereço que nem é um UUID nem chega ao banco (o Postgres daria
// erro na consulta inteira, inclusive para os outros perfis da lista)
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Página Mensagens (/messages e /messages/<id da outra pessoa>).
// Desktop: lista à esquerda e conversa aberta à direita. Celular: só a
// lista, ou só a conversa em tela cheia (com Voltar) — a barra de menu de
// baixo some com a conversa aberta (ver chatOpen no DashboardLayout).
const Messages = () => {
  const { t } = useTranslation("messages");
  const { partnerId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { userId, conversations, loaded } = useChatSummary();
  // Aviso "Conversa não encontrada." depois de um redirecionamento (some na
  // próxima navegação, porque vem no state do endereço)
  const showNotFound = location.state?.chatNotFound === true;
  // Conversa aberta: tela presa à área visível no celular (teclado)
  useChatViewport(Boolean(partnerId));

  const [myProfile, setMyProfile] = useState(null);
  const [profilesById, setProfilesById] = useState({});

  // =========================
  // MEU PERFIL (para o formulário de call e o PartnerModal)
  // =========================
  useEffect(() => {
    if (!userId) return;
    const fetchMyProfile = async () => {
      try {
        const { data, error } = await supabase
          .from("profiles")
          .select("full_name, speaks, learns")
          .eq("id", userId)
          .single();
        if (error) throw error;
        setMyProfile(data);
      } catch (err) {
        console.error("Erro ao carregar meu perfil:", err);
      }
    };
    fetchMyProfile();
  }, [userId]);

  // =========================
  // PERFIS DAS CONVERSAS (+ a conversa aberta pelo botão "Mensagem")
  // =========================
  // Só busca quem ainda não foi buscado.
  const neededIds = [
    ...new Set(
      [...conversations.map((c) => c.partner_id), partnerId].filter(
        (id) => id && id !== userId && UUID_PATTERN.test(id),
      ),
    ),
  ];
  const missingKey = neededIds.filter((id) => !(id in profilesById)).sort().join(",");

  useEffect(() => {
    if (!missingKey) return;
    const ids = missingKey.split(",");
    const fetchProfiles = async () => {
      try {
        const { data, error } = await supabase.from("profiles").select(PROFILE_FIELDS).in("id", ids);
        if (error) throw error;
        setProfilesById((prev) => {
          const next = { ...prev };
          // null = não encontrado (perfil apagado/não aprovado) — não busca de novo
          ids.forEach((id) => {
            next[id] = (data || []).find((p) => p.id === id) || null;
          });
          return next;
        });
      } catch (err) {
        console.error("Erro ao carregar perfis das conversas:", err);
      }
    };
    fetchProfiles();
  }, [missingKey]);

  // =========================
  // CONVERSA QUE NÃO PODE EXISTIR → volta para /messages
  // =========================
  // - o próprio id: volta sem aviso (não existe "conversa comigo mesma");
  // - id inválido, perfil inexistente ou não aprovado: volta com o aviso;
  // - nunca houve conexão nem mensagem: quem descobre é o ChatThread,
  //   depois de carregar (onNotFound abaixo).
  // Conversa de quem desfez a conexão continua abrindo (só leitura).
  const partnerProfile = partnerId ? profilesById[partnerId] : undefined;
  const isSelf = Boolean(partnerId && userId && partnerId === userId);
  const isInvalid = Boolean(
    partnerId &&
      (!UUID_PATTERN.test(partnerId) ||
        partnerProfile === null ||
        partnerProfile?.is_approved === false),
  );

  useEffect(() => {
    if (isSelf) navigate("/messages", { replace: true });
    else if (isInvalid) navigate("/messages", { replace: true, state: { chatNotFound: true } });
  }, [isSelf, isInvalid, navigate]);

  const handleThreadNotFound = () =>
    navigate("/messages", { replace: true, state: { chatNotFound: true } });

  // Só abre a conversa depois de saber que a outra pessoa existe e está aprovada
  const canOpenThread = Boolean(partnerId && userId && !isSelf && !isInvalid && partnerProfile);

  return (
    <DashboardLayout fillHeight chatOpen={Boolean(partnerId)}>
      <div className={`messages-page${partnerId ? " messages-page--thread-open" : ""}`}>
        {/* ========================= */}
        {/* LISTA DE CONVERSAS */}
        {/* ========================= */}
        <aside className="messages-list-pane">
          <h2 className="messages-title">{t("title")}</h2>
          {showNotFound && !partnerId && (
            <p className="messages-notice" role="status">
              {t("notFound")}
            </p>
          )}
          {loaded ? (
            <ConversationList
              conversations={conversations}
              profilesById={profilesById}
              userId={userId}
              activePartnerId={partnerId}
              onCleared={(clearedId) => {
                if (clearedId === partnerId) navigate("/messages");
              }}
            />
          ) : (
            <p className="messages-empty-list">{t("loading")}</p>
          )}
        </aside>

        {/* ========================= */}
        {/* CONVERSA ABERTA */}
        {/* ========================= */}
        <section className="messages-thread-pane">
          {canOpenThread ? (
            <ChatThread
              key={partnerId}
              userId={userId}
              partnerId={partnerId}
              partner={partnerProfile}
              myProfile={myProfile}
              onNotFound={handleThreadNotFound}
            />
          ) : partnerId ? (
            <p className="messages-empty-list">{t("loading")}</p>
          ) : (
            <div className="messages-placeholder">
              <MessageCircle size={40} aria-hidden="true" />
              <p>{t("noneSelected")}</p>
            </div>
          )}
        </section>
      </div>
    </DashboardLayout>
  );
};

export default Messages;
