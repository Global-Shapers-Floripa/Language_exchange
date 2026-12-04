import React, { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, MoreHorizontal, Info } from "lucide-react";
import PersonAvatar from "../../components/common/PersonAvatar";
import PartnerModal from "../../components/common/PartnerModal";
import ProposeCallForm from "../../components/common/ProposeCallForm";
import ReportIssueModal from "../../components/common/ReportIssueModal";
import CallInviteCard from "../../components/common/CallInviteCard";
import { useChatThread } from "../../hooks/useChatThread";
import { respondCallInvite, cancelCallInvite } from "../../hooks/useCallInvites";
import ChatComposer from "./ChatComposer";
import { dayKey, formatDayLabel, formatTime, toDateLocale } from "./chatFormat";
import { confirmClearConversation } from "./confirmClearConversation";

// Distância do fim (px) em que ainda consideramos "lá embaixo" — mensagem
// nova só rola a tela sozinha se a pessoa não estiver lendo algo antigo.
const NEAR_BOTTOM_PX = 80;
// Distância do topo (px) que dispara "carregar anteriores" ao rolar
const LOAD_OLDER_PX = 60;

// Conversa aberta: cabeçalho, aviso dos 90 dias, mensagens com separadores
// de dia, cartões de convite de call e o campo de texto.
// onNotFound: chamado uma vez, depois da primeira carga, se nunca houve
// conexão nem mensagem com essa pessoa (o chat só existe entre quem já se
// conectou). Conversa de conexão desfeita, com mensagens, abre normalmente.
const ChatThread = ({ userId, partnerId, partner, myProfile, onNotFound }) => {
  const { t, i18n } = useTranslation("messages");
  const navigate = useNavigate();
  const {
    messages,
    loading,
    loadingMore,
    hasMore,
    error,
    isConnected,
    setIsConnected,
    loadOlder,
    fetchNewer,
    refreshInvite,
    updateInvite,
    sendMessage,
  } = useChatThread(userId, partnerId);

  const [menuOpen, setMenuOpen] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [showProposeForm, setShowProposeForm] = useState(false);
  // "Hoje" calculado uma vez, ao abrir a conversa
  const [today] = useState(() => new Date());
  const locale = toDateLocale(i18n.language);

  const scrollRef = useRef(null);
  const menuRef = useRef(null);
  const nearBottomRef = useRef(true);
  const prevFirstIdRef = useRef(null);
  const prevLastIdRef = useRef(null);
  const prevScrollHeightRef = useRef(0);
  const existenceCheckedRef = useRef(false);

  const partnerName = partner?.full_name || "";
  // Objeto estável: o PartnerModal rebusca a conexão quando ele muda
  const currentUser = useMemo(() => (userId ? { id: userId } : null), [userId]);

  // =========================
  // CONVERSA QUE NÃO EXISTE
  // =========================
  // Só na primeira carga: depois disso, desfazer a conexão pelo perfil
  // deixa a conversa aberta, em modo só leitura.
  useEffect(() => {
    if (loading || existenceCheckedRef.current) return;
    existenceCheckedRef.current = true;
    if (!error && isConnected === false && messages.length === 0) onNotFound?.();
  }, [loading, error, isConnected, messages.length, onNotFound]);

  // =========================
  // ROLAGEM
  // =========================
  // - primeira carga e mensagem nova (minha, ou com a pessoa lá embaixo):
  //   vai para o fim;
  // - "carregar anteriores": mantém na tela a mesma mensagem que estava
  //   (o CSS desliga o "scroll anchoring" do navegador para não somar os dois).
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const firstId = messages[0]?.id ?? null;
    const last = messages[messages.length - 1];
    const lastId = last?.id ?? null;

    if (prevFirstIdRef.current !== null && firstId !== null && firstId < prevFirstIdRef.current) {
      el.scrollTop += el.scrollHeight - prevScrollHeightRef.current;
    } else if (lastId !== prevLastIdRef.current) {
      const isMine = last?.sender_id === userId;
      if (prevLastIdRef.current === null || nearBottomRef.current || isMine) {
        el.scrollTop = el.scrollHeight;
      }
    }

    prevFirstIdRef.current = firstId;
    prevLastIdRef.current = lastId;
    prevScrollHeightRef.current = el.scrollHeight;
  }, [messages, userId]);

  // Teclado abrindo/fechando (ou a janela mudando de tamanho) muda a altura
  // da lista: quem estava no fim continua vendo a última mensagem.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => {
      if (nearBottomRef.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    if (el.scrollTop < LOAD_OLDER_PX && hasMore && !loadingMore) {
      prevScrollHeightRef.current = el.scrollHeight;
      loadOlder();
    }
  };

  const handleLoadOlderClick = () => {
    if (scrollRef.current) prevScrollHeightRef.current = scrollRef.current.scrollHeight;
    loadOlder();
  };

  // =========================
  // MENU ⋯ (fecha ao clicar fora)
  // =========================
  useEffect(() => {
    if (!menuOpen) return undefined;
    const handleOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
    };
  }, [menuOpen]);

  // =========================
  // CARTÕES DE CONVITE
  // =========================
  const handleRespond = async (inviteId, chosenTime) => {
    updateInvite(await respondCallInvite(inviteId, chosenTime));
  };

  const handleCancel = async (inviteId) => {
    updateInvite(await cancelCallInvite(inviteId));
  };

  // =========================
  // APAGAR CONVERSA (só para mim)
  // =========================
  // Depois de apagar, volta para a lista — a conversa já saiu dela.
  const handleClearConversation = async () => {
    setMenuOpen(false);
    if (await confirmClearConversation(partnerId, partnerName, t)) navigate("/messages");
  };

  const renderMessage = (message) => {
    const mine = message.sender_id === userId;

    if (message.kind === "call_invite") {
      if (!message.call_invite) return null;
      const invite = {
        ...message.call_invite,
        isSender: message.call_invite.sender_id === userId,
        otherProfile: partner || { id: partnerId },
      };
      return (
        <div className={`chat-card-row${mine ? " chat-card-row--mine" : ""}`}>
          <CallInviteCard
            invite={invite}
            showFinished
            onRespond={handleRespond}
            onCancel={handleCancel}
            onRefresh={() => refreshInvite(message.call_invite_id)}
          />
        </div>
      );
    }

    return (
      <div className={`chat-bubble-row${mine ? " chat-bubble-row--mine" : ""}`}>
        <div className="chat-bubble">
          {/* Texto puro: o React escapa tudo, sem HTML e sem links automáticos */}
          <p className="chat-bubble-text">{message.body}</p>
          <time className="chat-bubble-time" dateTime={message.created_at}>
            {formatTime(message.created_at, locale)}
          </time>
        </div>
      </div>
    );
  };

  return (
    <div className="chat-thread">
      {/* ========================= */}
      {/* CABEÇALHO */}
      {/* ========================= */}
      <header className="chat-header">
        <Link to="/messages" className="chat-back-btn" aria-label={t("back")} title={t("back")}>
          <ArrowLeft size={20} />
        </Link>

        <button type="button" className="chat-header-person" onClick={() => setShowProfile(true)}>
          <PersonAvatar
            photoUrl={partner?.photo_url}
            seed={partnerId}
            name={partnerName}
            size={40}
            clickable={false}
          />
          <span className="chat-header-name">{partnerName}</span>
        </button>

        <div className="chat-menu-wrapper" ref={menuRef}>
          <button
            type="button"
            className="chat-menu-btn"
            onClick={() => setMenuOpen((open) => !open)}
            aria-label={t("moreOptions")}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <MoreHorizontal size={20} />
          </button>
          {menuOpen && (
            <div className="chat-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setShowProfile(true);
                }}
              >
                {t("viewProfile")}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setShowReport(true);
                }}
              >
                {t("report")}
              </button>
              <button
                type="button"
                role="menuitem"
                className="chat-menu-danger"
                onClick={handleClearConversation}
              >
                {t("clearConversation")}
              </button>
            </div>
          )}
        </div>
      </header>

      <p className="chat-notice">
        <Info size={14} aria-hidden="true" />
        {t("notice")}
      </p>

      {/* ========================= */}
      {/* MENSAGENS */}
      {/* ========================= */}
      <div className="chat-messages" ref={scrollRef} onScroll={handleScroll}>
        {hasMore && (
          <button
            type="button"
            className="chat-load-more"
            onClick={handleLoadOlderClick}
            disabled={loadingMore}
          >
            {loadingMore ? t("loading") : t("loadEarlier")}
          </button>
        )}

        {loading ? (
          <p className="chat-status">{t("loading")}</p>
        ) : error ? (
          <p className="chat-status">{t("loadError")}</p>
        ) : messages.length === 0 ? (
          <p className="chat-status">{t("emptyThread")}</p>
        ) : (
          messages.map((message, index) => {
            const previous = messages[index - 1];
            const newDay = !previous || dayKey(previous.created_at) !== dayKey(message.created_at);
            return (
              <Fragment key={message.id}>
                {newDay && (
                  <div className="chat-day-separator">
                    <span>{formatDayLabel(message.created_at, today, locale, t)}</span>
                  </div>
                )}
                {renderMessage(message)}
              </Fragment>
            );
          })
        )}
      </div>

      {/* ========================= */}
      {/* CAMPO DE TEXTO (ou aviso de só leitura) */}
      {/* ========================= */}
      {isConnected === false ? (
        <p className="chat-readonly">{t("notConnected")}</p>
      ) : (
        isConnected && (
          <ChatComposer onSend={sendMessage} onProposeTime={() => setShowProposeForm(true)} />
        )
      )}

      {/* ========================= */}
      {/* PROPOR HORÁRIO (mesmo formulário do PartnerModal) */}
      {/* ========================= */}
      {showProposeForm && partner && (
        <div className="chat-propose-overlay" onClick={() => setShowProposeForm(false)}>
          <div className="chat-propose-modal" onClick={(e) => e.stopPropagation()}>
            <ProposeCallForm
              partner={partner}
              currentUser={currentUser}
              myProfile={myProfile}
              onCancel={() => setShowProposeForm(false)}
              onSent={() => {
                setShowProposeForm(false);
                // O cartão do convite é criado pelo banco — busca para mostrar
                fetchNewer();
              }}
            />
          </div>
        </div>
      )}

      <PartnerModal
        partner={showProfile ? partner : null}
        currentUser={currentUser}
        myProfile={myProfile}
        hideMessageButton
        onClose={() => setShowProfile(false)}
        onConnectionChange={(change) => setIsConnected(!change?._removed && change?.status === "aceito")}
        onCallChange={fetchNewer}
      />

      {showReport && <ReportIssueModal onClose={() => setShowReport(false)} />}
    </div>
  );
};

export default ChatThread;
