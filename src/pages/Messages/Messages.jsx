import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MessageCircle } from "lucide-react";
import DashboardLayout from "../../components/layout/DashboardLayout";
import { supabase } from "../../services/supabaseClient";
import { useChatSummary } from "../../hooks/useChatSummary";
import ConversationList from "./ConversationList";
import ChatThread from "./ChatThread";
import "./messages.css";

// Mesmos campos que o PartnerModal/ProposeCallForm usam
const PROFILE_FIELDS =
  "id, full_name, hub, country, speaks, learns, interests, description, photo_url";

// Página Mensagens (/messages e /messages/<id da outra pessoa>).
// Desktop: lista à esquerda e conversa aberta à direita. Celular: só a
// lista, ou só a conversa em tela cheia (com Voltar) — a barra de menu de
// baixo some com a conversa aberta (ver chatOpen no DashboardLayout).
const Messages = () => {
  const { t } = useTranslation("messages");
  const { partnerId } = useParams();
  const { userId, conversations, loaded } = useChatSummary();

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
  const neededIds = [...new Set([...conversations.map((c) => c.partner_id), partnerId].filter(Boolean))];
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

  return (
    <DashboardLayout fillHeight chatOpen={Boolean(partnerId)}>
      <div className={`messages-page${partnerId ? " messages-page--thread-open" : ""}`}>
        {/* ========================= */}
        {/* LISTA DE CONVERSAS */}
        {/* ========================= */}
        <aside className="messages-list-pane">
          <h2 className="messages-title">{t("title")}</h2>
          {loaded ? (
            <ConversationList
              conversations={conversations}
              profilesById={profilesById}
              userId={userId}
              activePartnerId={partnerId}
            />
          ) : (
            <p className="messages-empty-list">{t("loading")}</p>
          )}
        </aside>

        {/* ========================= */}
        {/* CONVERSA ABERTA */}
        {/* ========================= */}
        <section className="messages-thread-pane">
          {partnerId && userId ? (
            <ChatThread
              key={partnerId}
              userId={userId}
              partnerId={partnerId}
              partner={profilesById[partnerId] || null}
              myProfile={myProfile}
            />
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
