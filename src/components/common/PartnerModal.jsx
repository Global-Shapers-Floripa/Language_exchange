import React, { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MapPin, Globe, UserPlus, Clock, Check, X, Info, CalendarClock, MessageCircle, MessageSquareText, Users, Film, Music, Plane, UtensilsCrossed } from "lucide-react";
import { COUNTRIES } from "../../constants/countries"; // Ajuste o caminho se necessário
import { getLanguageCodeByName } from "../../constants/languages";
import { getInterestCodeByName } from "../../constants/interests";
import { supabase } from "../../services/supabaseClient"; // Adicionado para buscar/inserir a conexão
import PersonAvatar from "./PersonAvatar";
import ConnectionRequestForm from "./ConnectionRequestForm";
import FirstCallGuide from "./FirstCallGuide";
import ProposeCallForm from "./ProposeCallForm";
import Swal from "sweetalert2";
import { requestPushInvite } from "../../utils/push";
import { requestNotificationsRefresh } from "../../utils/notificationEvents";
import { acceptConnectionRequest, notifyConnectionAccepted } from "../../utils/connectionRequests";
import { describeTimeDifference } from "../../utils/profileTimezone";
import { onChatEvent } from "../../hooks/useChatSummary";
import { parseLanguageString, formatLanguageLabel } from "../../utils/languageLevel";
import LookingForQuote from "./LookingForQuote";
import "./PartnerModal.css";

// mode="connect" (padrão): fluxo de solicitar/cancelar conexão ao navegar pela rede.
// mode="review": fluxo de aceitar/rejeitar uma solicitação já recebida (prop `request`).
// hideMessageButton: aberto de dentro da própria conversa (chat) — o botão
// "Conversar" não faria sentido ali.
// openRequestForm: abre já com o formulário do pedido (botão "Convidar pra
// praticar" do card do Explorar). Só vale na montagem — quem usa passa uma
// `key` que muda a cada abertura.
// Códigos de erro de send_connection_request (migration
// 20261216120000_connection_request_message.sql) → texto da tela
const SEND_ERROR_KEYS = {
  CR422: "modal.swal.messageLengthText",
  CR409: "modal.swal.alreadyRequestedText",
  CR423: "modal.swal.unavailableText",
  CR429: "modal.swal.dailyLimitText",
};

// Entre duas pessoas pode haver mais de uma linha (uma em cada direção):
// o que vale para a tela é a conexão aceita, senão o pedido pendente, senão
// o meu pedido mais recente (recusado/expirado). Pedido que EU recusei ou
// deixei expirar não conta — posso pedir normalmente.
const pickConnectionRow = (rows, myId) =>
  rows.find((r) => r.status === "aceito") ||
  rows.find((r) => r.status === "pendente") ||
  rows
    .filter((r) => r.sender_id === myId)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0] ||
  null;

// Perguntinhas do perfil + fuso (migration 20261219120000). O modal busca
// sozinho porque cada tela que o abre traz um recorte diferente do perfil.
const EXTRA_PROFILE_COLUMNS =
  "looking_for, favorite_movie, music_style, dream_place, regional_food, timezone";

const GET_TO_KNOW_FIELDS = [
  { key: "favorite_movie", label: "modal.getToKnow.favoriteMovie", Icon: Film },
  { key: "music_style", label: "modal.getToKnow.musicStyle", Icon: Music },
  { key: "dream_place", label: "modal.getToKnow.dreamPlace", Icon: Plane },
  { key: "regional_food", label: "modal.getToKnow.regionalFood", Icon: UtensilsCrossed },
];

// Pedidos entre as duas pessoas (ida e volta) → a linha que vale para a tela
// e se dá para pedir agora. Sem pedido ativo, o banco diz se dá para pedir;
// se a função ainda não existir (migration não aplicada), fica liberado.
const loadConnectionStatus = async (myId, partnerId) => {
  const { data, error } = await supabase
    .from("connection_requests")
    .select("*")
    .or(
      `and(sender_id.eq.${myId},receiver_id.eq.${partnerId}),and(sender_id.eq.${partnerId},receiver_id.eq.${myId})`
    );
  if (error) throw error;

  const row = pickConnectionRow(data || [], myId);
  let allowed = true;
  if (!row || (row.status !== "aceito" && row.status !== "pendente")) {
    const { data: canSend, error: canError } = await supabase.rpc(
      "can_send_connection_request",
      { p_receiver: partnerId },
    );
    if (canError) console.error("Erro ao conferir se dá para pedir conexão:", canError);
    else allowed = canSend !== false;
  }
  return { row, allowed };
};

const PartnerModal = ({
  partner,
  currentUser,
  myProfile,
  onClose,
  onConnectionChange,
  onCallChange,
  mode = "connect",
  request,
  hideMessageButton = false,
  openRequestForm = false,
}) => {
  const { t } = useTranslation("constants");
  const { t: tp, i18n } = useTranslation("partners");
  const navigate = useNavigate();
  const [connectionData, setConnectionData] = useState(null);
  const [loadingConnection, setLoadingConnection] = useState(true);
  const [isRequesting, setIsRequesting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isReviewing, setIsReviewing] = useState(false);
  const [isUndoing, setIsUndoing] = useState(false);
  // Formulário do pedido aberto (guarda o id do parceiro, como o da call)
  const [requestFormPartnerId, setRequestFormPartnerId] = useState(
    () => (openRequestForm ? partner?.id ?? null : null),
  );
  // Perguntinhas + fuso da pessoa aberta ({ id, data }); data null enquanto
  // carrega ou se a busca falhar (as seções só não aparecem)
  const [extraProfile, setExtraProfile] = useState({ id: null, data: null });
  const showRequestForm = !!partner && requestFormPartnerId === partner.id;
  // false = não dá para pedir agora ("Agora não" há menos de 30 dias ou
  // bloqueio — o banco responde igual nos dois casos)
  const [canRequest, setCanRequest] = useState(true);
  // Guarda o id do parceiro cujo formulário de call está aberto — ao trocar
  // de parceiro, o formulário volta fechado sozinho, sem precisar de efeito.
  const [callFormPartnerId, setCallFormPartnerId] = useState(null);
  const showCallForm = !!partner && callFormPartnerId === partner.id;

  // =========================
  // BUSCAR STATUS DA CONEXÃO
  // =========================
  useEffect(() => {
    // No modo de revisão a solicitação já é conhecida (veio da lista de recebidas
    // via prop `request`) — não há nada pra buscar, então nem entramos no efeito.
    if (mode === "review") return;

    const fetchConnectionStatus = async () => {
      if (!partner || !currentUser) return;
      // Próprio perfil: não existe conexão consigo mesma (ver isOwnProfile)
      if (partner.id === currentUser.id) {
        setConnectionData(null);
        setLoadingConnection(false);
        return;
      }

      setLoadingConnection(true);
      setCanRequest(true);
      try {
        const { row, allowed } = await loadConnectionStatus(currentUser.id, partner.id);
        // Sempre reflete o resultado desta busca (mesmo quando não há conexão),
        // para não manter o status de um parceiro anterior exibido na tela.
        setConnectionData(row);
        setCanRequest(allowed);
      } catch (err) {
        console.error("Erro ao buscar conexão:", err);
        setConnectionData(null);
      } finally {
        setLoadingConnection(false);
      }
    };

    fetchConnectionStatus();
  }, [partner, currentUser, mode]);

  // =========================
  // PERGUNTINHAS + FUSO
  // =========================
  const extraPartnerId = partner?.id;
  useEffect(() => {
    if (!extraPartnerId) return undefined;
    let active = true;
    supabase
      .from("profiles")
      .select(EXTRA_PROFILE_COLUMNS)
      .eq("id", extraPartnerId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) console.error("Erro ao buscar detalhes do perfil:", error);
        setExtraProfile({ id: extraPartnerId, data: data || null });
      });
    return () => {
      active = false;
    };
  }, [extraPartnerId]);

  // =========================
  // ATUALIZAR SOZINHO (Realtime)
  // =========================
  // A outra pessoa aceitou, recusou, cancelou ou me pediu enquanto o modal
  // está aberto: busca o status de novo, sem mostrar "carregando". DELETE
  // chega só com o id, então compara com a linha que está na tela.
  const connectionIdRef = useRef(null);
  useEffect(() => {
    connectionIdRef.current = connectionData?.id ?? null;
  }, [connectionData]);

  const partnerId = partner?.id;
  const myId = currentUser?.id;
  useEffect(() => {
    if (mode === "review" || !partnerId || !myId || partnerId === myId) return undefined;
    let timer = null;
    let active = true;

    const refresh = async () => {
      try {
        const { row, allowed } = await loadConnectionStatus(myId, partnerId);
        if (!active) return;
        setConnectionData(row);
        setCanRequest(allowed);
      } catch (err) {
        console.error("Erro ao atualizar conexão:", err);
      }
    };

    const unsubscribe = onChatEvent((event) => {
      if (event.type !== "connection") return;
      const involvesPartner = event.row
        ? event.row.sender_id === partnerId || event.row.receiver_id === partnerId
        : event.id === connectionIdRef.current;
      if (!involvesPartner) return;
      clearTimeout(timer);
      timer = setTimeout(refresh, 400);
    });

    return () => {
      active = false;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [mode, partnerId, myId]);

  // No modo de revisão, os dados vêm prontos via prop — derivados direto no
  // render (sem passar por state/efeito) pra nunca ficar desatualizado quando
  // o usuário abre a revisão de uma solicitação diferente.
  const effectiveConnectionData = mode === "review" ? (request ?? null) : connectionData;
  const effectiveLoadingConnection = mode === "review" ? false : loadingConnection;

  // =========================
  // ENVIAR SOLICITAÇÃO (com mensagem)
  // =========================
  // Tudo acontece em send_connection_request (SECURITY DEFINER): valida a
  // mensagem, o limite de 10 por dia e o "Agora não"/bloqueio, e resolve o
  // match mútuo (a outra pessoa já tinha me pedido → aceita na hora, e as
  // duas mensagens entram no chat).
  const handleRequestConnection = async (message) => {
    // O banco já barra pedido para si mesma; aqui nem chega a chamar
    if (!partner || !currentUser || partner.id === currentUser.id) return;
    setIsRequesting(true);
    try {
      const { data, error } = await supabase.rpc("send_connection_request", {
        p_receiver: partner.id,
        p_message: message,
      });

      if (error) {
        const key = SEND_ERROR_KEYS[error.code];
        if (!key) throw error;
        if (error.code === "CR423") {
          setCanRequest(false);
          setRequestFormPartnerId(null);
        }
        Swal.fire({
          title: tp("modal.swal.notSentTitle"),
          text: tp(key),
          icon: error.code === "CR429" ? "info" : "warning",
          confirmButtonColor: "#0A3251",
        });
        return;
      }

      const row = data?.request;
      if (!row?.id) {
        throw new Error("Não foi possível confirmar o envio do pedido.");
      }

      setConnectionData(row);
      setRequestFormPartnerId(null);
      onConnectionChange?.(row);

      if (data.mutual) {
        notifyConnectionAccepted(row.id, true);
        Swal.fire({
          title: tp("modal.swal.mutualMatchTitle"),
          text: tp("modal.swal.mutualMatchText", { name: partner.full_name }),
          icon: "success",
          confirmButtonColor: "#0A3251",
        }).then(requestPushInvite);
        return;
      }

      // E-mail de notificação é best-effort: a solicitação já foi criada com
      // sucesso, então uma falha aqui não deve virar erro pro usuário. A
      // Edge Function busca o contato do destinatário com service role.
      supabase.functions
        .invoke("notify-connection-request", {
          // O link do e-mail é decidido pela Edge Function (APP_URL)
          body: { request_id: row.id },
        })
        .then(({ error: notifyError }) => {
          if (notifyError) {
            console.error(
              "Erro ao notificar solicitação de conexão:",
              notifyError,
            );
          }
        });

      Swal.fire({
        title: tp("modal.swal.sentTitle"),
        text: tp("modal.swal.sentText", { name: partner.full_name }),
        icon: "success",
        confirmButtonColor: "#0A3251",
      }).then(requestPushInvite);
    } catch (error) {
      console.error(error);
      Swal.fire(tp("modal.swal.errorTitle"), tp("modal.swal.sendErrorText"), "error");
    } finally {
      setIsRequesting(false);
    }
  };

  // =========================
  // CANCELAR SOLICITAÇÃO
  // =========================
  const handleCancelRequest = async () => {
    if (!connectionData) return;

    setIsCancelling(true);
    try {
      // .select() faz o Postgres devolver as linhas de fato apagadas: se o RLS
      // bloquear silenciosamente o delete, "deleted" vem vazio e não há erro —
      // por isso checamos o resultado em vez de confiar só em "error".
      const { data: deleted, error } = await supabase
        .from("connection_requests")
        .delete()
        .eq("id", connectionData.id)
        .select();

      if (error) throw error;

      if (!deleted || deleted.length === 0) {
        throw new Error(
          "Não foi possível cancelar a solicitação (permissão negada).",
        );
      }

      const removedId = connectionData.id;
      setConnectionData(null);
      onConnectionChange?.({ id: removedId, _removed: true });

      Swal.fire({
        title: tp("modal.swal.cancelledTitle"),
        text: tp("modal.swal.cancelledText", { name: partner.full_name }),
        icon: "success",
        confirmButtonColor: "#0A3251",
      });
    } catch (error) {
      console.error(error);
      Swal.fire(tp("modal.swal.errorTitle"), tp("modal.swal.cancelErrorText"), "error");
    } finally {
      setIsCancelling(false);
    }
  };

  // =========================
  // ACEITAR SOLICITAÇÃO RECEBIDA
  // =========================
  const handleAcceptRequest = async () => {
    if (!request) return;

    setIsReviewing(true);
    try {
      const updated = await acceptConnectionRequest(request.id);

      setConnectionData(updated);
      onConnectionChange?.(updated);

      Swal.fire({
        title: tp("modal.swal.acceptedTitle"),
        text: tp("modal.swal.acceptedText", { name: partner.full_name }),
        icon: "success",
        confirmButtonColor: "#0A3251",
      });

      onClose();
    } catch (error) {
      console.error(error);
      Swal.fire(tp("modal.swal.errorTitle"), tp("modal.swal.acceptErrorText"), "error");
    } finally {
      setIsReviewing(false);
    }
  };

  // =========================
  // RECUSAR SOLICITAÇÃO RECEBIDA ("Agora não" ou bloqueio)
  // =========================
  // Pela função decline_connection_request. Quem pediu recebe o MESMO aviso
  // gentil nas duas opções (sininho + push) e nunca fica sabendo qual foi.
  // inputOptions viram HTML no Swal: só textos fixos de tradução ali; o nome
  // vai em titleText/text.
  const handleRejectRequest = async () => {
    if (!request) return;

    const choice = await Swal.fire({
      titleText: tp("modal.decline.title", { name: partner.full_name }),
      text: tp("modal.decline.hint", { name: partner.full_name }),
      input: "radio",
      inputOptions: {
        later: tp("modal.decline.later"),
        block: tp("modal.decline.block"),
      },
      inputValidator: (value) => (!value ? tp("modal.decline.choose") : undefined),
      showCancelButton: true,
      confirmButtonText: tp("modal.decline.confirm"),
      cancelButtonText: tp("modal.decline.back"),
      confirmButtonColor: "#0A3251",
      customClass: { input: "decline-choice-radios" },
    });

    if (!choice.isConfirmed) return;

    setIsReviewing(true);
    try {
      const { data: updated, error } = await supabase.rpc("decline_connection_request", {
        p_request_id: request.id,
        p_block: choice.value === "block",
      });

      // Já respondido (ex.: em outra aba): só some da lista
      if (error?.code === "CR410") {
        onConnectionChange?.({ ...request, status: "rejeitado" });
        requestNotificationsRefresh();
        Swal.fire(tp("modal.swal.errorTitle"), tp("modal.swal.alreadyAnsweredText"), "info");
        onClose();
        return;
      }
      if (error) throw error;
      if (!updated?.id) {
        throw new Error(
          "Não foi possível recusar a solicitação (permissão negada).",
        );
      }

      onConnectionChange?.(updated);
      requestNotificationsRefresh();

      Swal.fire({
        title: tp("modal.swal.rejectedTitle"),
        text: tp("modal.swal.rejectedText", { name: partner.full_name }),
        icon: "success",
        confirmButtonColor: "#0A3251",
      });

      onClose();
    } catch (error) {
      console.error(error);
      Swal.fire(tp("modal.swal.errorTitle"), tp("modal.swal.rejectErrorText"), "error");
    } finally {
      setIsReviewing(false);
    }
  };

  // =========================
  // DESFAZER CONEXÃO ACEITA
  // =========================
  // Ação deliberadamente discreta: só existe aqui dentro do modal de
  // detalhes (não no card), pra evitar clique acidental na listagem.
  const handleUndoConnection = async () => {
    if (!connectionData) return;

    const confirmResult = await Swal.fire({
      title: tp("modal.swal.undoConfirmTitle"),
      text: tp("modal.swal.undoConfirmText", { name: partner.full_name }),
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: tp("modal.swal.undoConfirmYes"),
      cancelButtonText: tp("modal.swal.undoConfirmCancel"),
      confirmButtonColor: "#d33",
    });

    if (!confirmResult.isConfirmed) return;

    setIsUndoing(true);
    try {
      // Mesma blindagem usada nas outras mutações: reconsulta via .select()
      // e só considera sucesso se a linha realmente veio apagada — RLS pode
      // bloquear silenciosamente sem gerar "error".
      const { data: deleted, error } = await supabase
        .from("connection_requests")
        .delete()
        .eq("id", connectionData.id)
        .select();

      if (error) throw error;

      if (!deleted || deleted.length === 0) {
        throw new Error(
          "Não foi possível desfazer a conexão (permissão negada).",
        );
      }

      const removedId = connectionData.id;
      setConnectionData(null);
      onConnectionChange?.({ id: removedId, _removed: true });

      Swal.fire({
        title: tp("modal.swal.undoneTitle"),
        text: tp("modal.swal.undoneText", { name: partner.full_name }),
        icon: "success",
        confirmButtonColor: "#0A3251",
      });

      onClose();
    } catch (error) {
      console.error(error);
      Swal.fire(tp("modal.swal.errorTitle"), tp("modal.swal.undoErrorText"), "error");
    } finally {
      setIsUndoing(false);
    }
  };

  if (!partner) return null;

  const isPerfectMatch = partner.compatibility === "Match Perfeito";
  const countryObj = COUNTRIES?.find((c) => c.code === partner.country);
  const countryName = countryObj ? t(`countries.${countryObj.code}`) : "";
  const flagUrl = partner.country
    ? `https://flagcdn.com/w640/${partner.country.toLowerCase()}.png`
    : "";

  const speaksList = partner.speaksArray || parseLanguageString(partner.speaks);
  const learnsList = partner.learnsArray || parseLanguageString(partner.learns);
  const interestsList = partner.interestsArray || (partner.interests ? partner.interests.split(',').map(i => i.trim()) : []);

  // profiles.speaks/learns/interests armazenam o NOME em português (não o
  // code) — ver CLAUDE.md. Essas funções acham o code a partir do nome já
  // salvo, pra traduzir só a exibição sem tocar no valor armazenado.
  const translatedLanguageLabel = (item) => {
    const code = getLanguageCodeByName(item.name);
    return formatLanguageLabel(
      code ? { ...item, name: t(`languages.${code}`) } : item,
    );
  };

  const translateInterestName = (name) => {
    const code = getInterestCodeByName(name);
    return code ? t(`interests.${code}`) : name;
  };

  const isConnected = effectiveConnectionData?.status === "aceito";
  // Pedido que eu mandei e não foi aceito (recusado ou expirado) vale como
  // "sem pedido": dá para pedir de novo se o banco deixar (canRequest)
  const isClosedSent =
    connectionData?.sender_id === currentUser?.id &&
    (connectionData?.status === "rejeitado" || connectionData?.status === "expirado");
  const canStartRequest = !connectionData || isClosedSent;

  // Próprio perfil: sem "Solicitar Conexão", "Mensagem" nem "Propor uma
  // call" — o modal vira só leitura do perfil. Nenhuma tela abre o próprio
  // perfil aqui hoje (a grade de parceiros exclui a pessoa logada), mas o
  // chat aceitava /messages/<meu id> antes da correção.
  const isOwnProfile = Boolean(currentUser && partner.id === currentUser.id);

  // Campos novos: da busca própria do modal; enquanto ela não volta, usa o
  // que a tela já mandou (o Explorar já traz looking_for)
  const extra = extraProfile.id === partner.id && extraProfile.data ? extraProfile.data : partner;
  const lookingFor = extra.looking_for?.trim();
  const getToKnowItems = GET_TO_KNOW_FIELDS
    .map((field) => ({ ...field, value: extra[field.key]?.trim() }))
    .filter((field) => field.value);
  const timeDifference = isOwnProfile
    ? null
    : describeTimeDifference(extra.timezone, i18n.resolvedLanguage || i18n.language);

  return (
    <div className="partner-modal-overlay" onClick={onClose}>
      <div className="partner-modal" onClick={(e) => e.stopPropagation()}>
        
        <button className="btn btn-ghost--icon close-modal-btn" onClick={onClose}>✕</button>

        {isPerfectMatch && (
          <div className="perfect-match-modal-badge">
            ✨ {tp("card.perfectMatch")}
          </div>
        )}

        {/* BANNER COM BANDEIRA */}
        <div
          className="modal-flag-banner"
          style={{
            backgroundImage: flagUrl
              ? `url(${flagUrl})`
              : "linear-gradient(120deg, #fdfbfb 0%, #ebedee 100%)",
          }}
        ></div>

        <div className="partner-modal-header">
          <PersonAvatar
            photoUrl={partner.photo_url}
            seed={partner.id}
            name={partner.full_name}
            className="partner-modal-avatar"
          />

          <h2>{partner.full_name}</h2>

          {lookingFor && (
            <div className="partner-modal-looking-for">
              <span className="partner-modal-looking-for-label">{tp("modal.lookingFor")}</span>
              <LookingForQuote text={lookingFor} />
            </div>
          )}

          <div className="modal-location-info">
            <span className="hub-info"><MapPin size={14} color="#FF5A5F" /> {tp("modal.hubLabel")} {partner.hub}</span>
            {countryName && (
              <span className="country-info"><Globe size={14} color="#4A90E2" /> {countryName}</span>
            )}
          </div>

          {timeDifference && (
            <p className="partner-modal-timezone">
              <Clock size={14} aria-hidden="true" />
              {timeDifference.same
                ? tp("modal.timezone.same")
                : tp(timeDifference.ahead ? "modal.timezone.ahead" : "modal.timezone.behind", {
                    time: timeDifference.time,
                    diff: timeDifference.diff,
                  })}
            </p>
          )}
        </div>

        <div className="modal-scrollable-content">
          
          {partner.description && partner.description.trim() !== "" && (
            <div className="partner-modal-section">
              <h3>{tp("modal.about")}</h3>
              <p className="description-text">{partner.description}</p>
            </div>
          )}

          <div className="modal-grid-sections">
            <div className="partner-modal-section">
              <h3>{tp("modal.speaksTitle")}</h3>
              <div className="tags-container">
                {speaksList.length > 0 ? (
                  speaksList.map((lang) => (
                    <span key={lang.name} className="tag tag-orange">{translatedLanguageLabel(lang)}</span>
                  ))
                ) : (
                  <span className="empty-info">{tp("card.notInformed")}</span>
                )}
              </div>
            </div>

            <div className="partner-modal-section">
              <h3>{tp("modal.learnsTitle")}</h3>
              <div className="tags-container">
                {learnsList.length > 0 ? (
                  learnsList.map((lang) => (
                    <span key={lang.name} className="tag tag-green">{translatedLanguageLabel(lang)}</span>
                  ))
                ) : (
                  <span className="empty-info">{tp("card.notInformed")}</span>
                )}
              </div>
            </div>
          </div>

          {getToKnowItems.length > 0 && (
            <div className="partner-modal-section">
              <h3>{tp("modal.getToKnow.title", { name: partner.full_name })}</h3>
              <ul className="partner-modal-get-to-know">
                {getToKnowItems.map((item) => {
                  const Icon = item.Icon;
                  return (
                    <li key={item.key}>
                      <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                      <div>
                        <span className="partner-modal-get-to-know-label">{tp(item.label)}</span>
                        <span className="partner-modal-get-to-know-value">{item.value}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {interestsList.length > 0 && (
            <div className="partner-modal-section">
              <h3>{tp("modal.interestsTitle")}</h3>
              <div className="tags-container">
                {interestsList.map((interest) => (
                  <span key={interest} className="tag tag-purple">{translateInterestName(interest)}</span>
                ))}
              </div>
            </div>
          )}

          {/* ========================= */}
          {/* LÓGICA DE CONEXÃO/CONTATO */}
          {/* ========================= */}
          {!effectiveLoadingConnection && mode === "review" && !isOwnProfile && (
            <div className="partner-modal-section connection-action-wrapper">
              <div className="request-connection-box review-request-box">
                <h3>{tp("modal.review.title")}</h3>
                <p>
                  {tp("modal.review.description", { name: partner.full_name })}
                </p>
                {request?.message && (
                  <blockquote className="conn-request-quote">{request.message}</blockquote>
                )}
                <div className="review-actions">
                  <button
                    className="btn btn-danger"
                    onClick={handleRejectRequest}
                    disabled={isReviewing}
                  >
                    <X size={18} />
                    {tp("modal.actions.decline")}
                  </button>
                  <button
                    className="btn btn-primary"
                    onClick={handleAcceptRequest}
                    disabled={isReviewing}
                  >
                    <Check size={18} />
                    {isReviewing ? tp("modal.actions.processing") : tp("modal.actions.accept")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {!effectiveLoadingConnection && mode !== "review" && !isOwnProfile && (
            <div className={`partner-modal-section connection-action-wrapper ${isConnected ? 'partner-modal-contact-section' : ''}`}>

              {/* CASO 1: SEM PEDIDO ATIVO — pedir com mensagem */}
              {canStartRequest && canRequest && !showRequestForm && (
                <div className="request-connection-box">
                  <MessageSquareText size={24} className="lock-icon" />
                  <h3>{tp("modal.connect.title")}</h3>
                  <p>{tp("modal.connect.text", { name: partner.full_name })}</p>
                  <button
                    className="btn btn-primary btn-request-connect"
                    onClick={() => setRequestFormPartnerId(partner.id)}
                  >
                    <UserPlus size={18} />
                    {tp("card.actions.invite")}
                  </button>
                </div>
              )}

              {canStartRequest && canRequest && showRequestForm && (
                <ConnectionRequestForm
                  partnerName={partner.full_name}
                  sending={isRequesting}
                  onSubmit={handleRequestConnection}
                  onCancel={() => setRequestFormPartnerId(null)}
                />
              )}

              {/* CASO 2: CONEXÃO PENDENTE */}
              {connectionData?.status === "pendente" && (
                <div className="request-connection-box pending-box">
                  <Clock size={24} className="clock-icon" />
                  <h3>{tp("modal.pending.title")}</h3>
                  <p>
                    {connectionData.sender_id === currentUser.id
                      ? tp("modal.pending.sentText", { name: partner.full_name })
                      : tp("modal.pending.receivedText", { name: partner.full_name })}
                  </p>
                  {connectionData.message && (
                    <blockquote className="conn-request-quote">{connectionData.message}</blockquote>
                  )}
                  {connectionData.sender_id === currentUser.id && (
                    <button
                      className="btn btn-danger"
                      onClick={handleCancelRequest}
                      disabled={isCancelling}
                    >
                      {isCancelling ? tp("modal.actions.cancelling") : tp("modal.actions.cancelRequest")}
                    </button>
                  )}
                </div>
              )}

              {/* CASO 3: NÃO DÁ PARA PEDIR AGORA — texto neutro, igual para
                  "Agora não" e bloqueio */}
              {canStartRequest && !canRequest && (
                <div className="request-connection-box unavailable-box">
                  <h3>{tp("modal.unavailable.title")}</h3>
                  <p>{tp("modal.unavailable.text", { name: partner.full_name })}</p>
                  <button type="button" className="btn btn-primary btn-request-connect" disabled>
                    <UserPlus size={18} />
                    {tp("card.actions.invite")}
                  </button>
                </div>
              )}

              {/* CASO 4: CONEXÃO ACEITA — a conversa é pelo chat (e-mail e
                  telefone não aparecem mais) */}
              {isConnected && (
                <>
                  <h3 className="partner-modal-connected-title">
                    <Users size={18} aria-hidden="true" />
                    {tp("modal.connected.title")}
                  </h3>
                  <p className="partner-modal-connected-text">
                    {tp("modal.connected.text", { name: partner.full_name })}
                  </p>

                  {/* ========================= */}
                  {/* MENSAGEM (abre a conversa no chat) */}
                  {/* ========================= */}
                  {!hideMessageButton && (
                    <button
                      type="button"
                      className="btn btn-message-partner"
                      onClick={() => {
                        onClose();
                        navigate(`/messages/${partner.id}`);
                      }}
                    >
                      <MessageCircle size={18} />
                      {tp("card.actions.chat")}
                    </button>
                  )}

                  {/* ========================= */}
                  {/* PROPOR UMA CALL */}
                  {/* ========================= */}
                  {showCallForm ? (
                    <ProposeCallForm
                      partner={partner}
                      currentUser={currentUser}
                      myProfile={myProfile}
                      onCancel={() => setCallFormPartnerId(null)}
                      onSent={(invite) => {
                        setCallFormPartnerId(null);
                        onCallChange?.(invite);
                      }}
                      onViewCalls={() => {
                        onClose();
                        navigate("/sessions#calls");
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="btn btn-propose-call"
                      onClick={() => setCallFormPartnerId(partner.id)}
                    >
                      <CalendarClock size={18} />
                      {tp("calls.proposeButton")}
                    </button>
                  )}

                  <FirstCallGuide />

                  {/* ========================= */}
                  {/* PRÓXIMOS PASSOS DA CONEXÃO */}
                  {/* ========================= */}
                  <div className="session-instructions-box">
                    <Info size={20} className="session-instructions-icon" />
                    <p>
                      {tp("modal.contact.nextStepsPrefix", { name: partner.full_name })}{" "}
                      <strong>{tp("modal.contact.nextStepsSessionsLabel")}</strong>.
                    </p>
                  </div>

                  {/* ========================= */}
                  {/* DESFAZER CONEXÃO (discreto, de propósito) */}
                  {/* ========================= */}
                  <div className="undo-connection-wrapper">
                    <button
                      type="button"
                      className="undo-connection-btn"
                      onClick={handleUndoConnection}
                      disabled={isUndoing}
                    >
                      {isUndoing ? tp("modal.actions.undoing") : tp("modal.actions.undoConnection")}
                    </button>
                  </div>
                </>
              )}

            </div>
          )}

        </div>
      </div>
    </div>
  );
};

export default PartnerModal;