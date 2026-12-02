import React, { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import PersonAvatar from "../../components/common/PersonAvatar";
import { formatListTime, toDateLocale } from "./chatFormat";

// Lista de conversas (coluna da esquerda no desktop, tela inteira no
// celular). Só aparecem conversas com pelo menos uma mensagem; a ordem vem
// pronta de get_chat_conversations (mais recente primeiro).
const ConversationList = ({ conversations, profilesById, userId, activePartnerId }) => {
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

  return (
    <ul className="conversation-list">
      {conversations.map((conversation) => {
        const profile = profilesById[conversation.partner_id];
        const unread = conversation.unread_count || 0;
        const isActive = conversation.partner_id === activePartnerId;

        return (
          <li key={conversation.partner_id}>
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
          </li>
        );
      })}
    </ul>
  );
};

export default ConversationList;
