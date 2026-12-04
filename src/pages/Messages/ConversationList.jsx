import React, { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import PersonAvatar from "../../components/common/PersonAvatar";
import { formatListTime, toDateLocale } from "./chatFormat";
import { confirmClearConversation } from "./confirmClearConversation";

// Lista de conversas (coluna da esquerda no desktop, tela inteira no
// celular). Só aparecem conversas com pelo menos uma mensagem; a ordem vem
// pronta de get_chat_conversations (mais recente primeiro).
// onCleared: chamado depois de "Apagar conversa" dar certo (a página sai da
// conversa se ela estava aberta).
const ConversationList = ({ conversations, profilesById, userId, activePartnerId, onCleared }) => {
  const { t, i18n } = useTranslation("messages");
  // "Hoje" calculado uma vez, ao montar (não a cada render)
  const [today] = useState(() => new Date());
  const locale = toDateLocale(i18n.language);

  if (conversations.length === 0) {
    return <p className="messages-empty-list">{t("emptyList")}</p>;
  }

  const snippet = (conversation) => {
    const text =
      conversation.last_kind === "call_invite" ? t("callInviteSnippet") : conversation.last_body || "";
    return conversation.last_sender_id === userId ? `${t("you")} ${text}` : text;
  };

  const handleClear = async (partnerId, name) => {
    if (await confirmClearConversation(partnerId, name, t)) onCleared?.(partnerId);
  };

  return (
    <ul className="conversation-list">
      {conversations.map((conversation) => {
        const profile = profilesById[conversation.partner_id];
        const unread = conversation.unread_count || 0;
        const isActive = conversation.partner_id === activePartnerId;

        return (
          <li key={conversation.partner_id} className="conversation-row">
            <Link
              to={`/messages/${conversation.partner_id}`}
              className={`conversation-item${isActive ? " conversation-item--active" : ""}${unread > 0 ? " conversation-item--unread" : ""}`}
              aria-current={isActive ? "page" : undefined}
            >
              <PersonAvatar
                photoUrl={profile?.photo_url}
                seed={conversation.partner_id}
                name={profile?.full_name}
                size={48}
                clickable={false}
              />
              <div className="conversation-item-text">
                <div className="conversation-item-top">
                  <span className="conversation-item-name">{profile?.full_name || "…"}</span>
                  <time className="conversation-item-time" dateTime={conversation.last_created_at}>
                    {formatListTime(conversation.last_created_at, today, locale, t)}
                  </time>
                </div>
                <div className="conversation-item-bottom">
                  <span className="conversation-item-snippet">{snippet(conversation)}</span>
                  {unread > 0 && (
                    <span className="chat-unread-badge">{unread > 99 ? "99+" : unread}</span>
                  )}
                </div>
              </div>
            </Link>
            <button
              type="button"
              className="conversation-clear-btn"
              onClick={() => handleClear(conversation.partner_id, profile?.full_name)}
              aria-label={t("clearConversation")}
              title={t("clearConversation")}
            >
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
};

export default ConversationList;
