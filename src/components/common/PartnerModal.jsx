import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MapPin, Globe, Mail, Phone, Lock, UserPlus, Clock, Check, X, Info, CalendarClock, MessageCircle } from "lucide-react";
import { COUNTRIES } from "../../constants/countries"; // Ajuste o caminho se necessário
import { getLanguageCodeByName } from "../../constants/languages";
import { getInterestCodeByName } from "../../constants/interests";
import { supabase } from "../../services/supabaseClient"; // Adicionado para buscar/inserir a conexão
import PersonAvatar from "./PersonAvatar";
import CopyButton from "./CopyButton";
import FirstContactActions from "./FirstContactActions";
import FirstCallGuide from "./FirstCallGuide";
import ProposeCallForm from "./ProposeCallForm";
import Swal from "sweetalert2";
import { requestPushInvite } from "../../utils/push";
import { requestNotificationsRefresh } from "../../utils/notificationEvents";
import { parseLanguageString, formatLanguageLabel } from "../../utils/languageLevel";
import "./PartnerModal.css";

// mode="connect" (padrão): fluxo de solicitar/cancelar conexão ao navegar pela rede.
// mode="review": fluxo de aceitar/rejeitar uma solicitação já recebida (prop `request`).
// hideMessageButton: aberto de dentro da própria conversa (chat) — o botão
// "Mensagem" não faria sentido ali.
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
}) => {
  const { t } = useTranslation("constants");
  const { t: tp } = useTranslation("partners");
  const navigate = useNavigate();
  const [connectionData, setConnectionData] = useState(null);
  const [loadingConnection, setLoadingConnection] = useState(true);
  const [isRequesting, setIsRequesting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isReviewing, setIsReviewing] = useState(false);
  const [isUndoing, setIsUndoing] = useState(false);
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
      try {
        // Busca se existe alguma requisição entre os dois usuários (ida ou volta)
        const { data } = await supabase
          .from("connection_requests")
          .select("*")
          .or(
            `and(sender_id.eq.${currentUser.id},receiver_id.eq.${partner.id}),and(sender_id.eq.${partner.id},receiver_id.eq.${currentUser.id})`
          )
          .single();

        // Sempre reflete o resultado desta busca (mesmo quando não há conexão),
        // para não manter o status de um parceiro anterior exibido na tela.
        setConnectionData(data ?? null);
      } catch (err) {
        // .single() lança erro quando não encontra nenhuma linha — nesse caso não há conexão
        console.log("Nenhuma conexão prévia encontrada.", err);
        setConnectionData(null);
      } finally {
        setLoadingConnection(false);
      }
    };

    fetchConnectionStatus();
  }, [partner, currentUser, mode]);

  // No modo de revisão, os dados vêm prontos via prop — derivados direto no
  // render (sem passar por state/efeito) pra nunca ficar desatualizado quando
  // o usuário abre a revisão de uma solicitação diferente.
  const effectiveConnectionData = mode === "review" ? (request ?? null) : connectionData;
  const effectiveLoadingConnection = mode === "review" ? false : loadingConnection;

  // =========================
  // BUSCAR CONTATO (só quando a conexão está aceita)
  // =========================
  // Email/telefone não vêm mais junto com o perfil (ver profile_contacts) —
  // são buscados sob demanda aqui, e a RLS da tabela garante que só retornam
  // dado de verdade se existir conexão aceita entre os dois usuários.
  const [contactInfo, setContactInfo] = useState(null);
  const [loadingContact, setLoadingContact] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const syncContact = async () => {
      const isAccepted = effectiveConnectionData?.status === "aceito";

      if (!isAccepted || !partner) {
        setContactInfo(null);
        return;
      }

      setLoadingContact(true);
      try {
        const { data } = await supabase
          .from("profile_contacts")
          .select("email, phone")
          .eq("user_id", partner.id)
          .single();

        if (!cancelled) setContactInfo(data ?? null);
      } finally {
        if (!cancelled) setLoadingContact(false);
      }
    };

    syncContact();
    return () => {
      cancelled = true;
    };
  }, [effectiveConnectionData, partner]);

  // =========================
  // AVISO DE CONEXÃO ACEITA (best-effort)
  // =========================
  // E-mail + push para quem tinha enviado o pedido (e também para mim, no
  // match mútuo). A conexão já foi aceita no banco, então uma falha aqui só
  // é logada. A Edge Function confere que a linha está 'aceito' e que eu
  // sou o receiver, e não avisa duas vezes.
  const notifyConnectionAccepted = (requestId, mutual) => {
    // O pedido recebido some do sininho
    requestNotificationsRefresh();
    supabase.functions
      .invoke("notify-connection-accepted", {
        body: { request_id: requestId, mutual },
      })
      .then(({ error: notifyError }) => {
        if (notifyError) {
          console.error("Erro ao notificar conexão aceita:", notifyError);
        }
      });
  };

  // =========================
  // ENVIAR SOLICITAÇÃO
  // =========================
  const handleRequestConnection = async () => {
    // O banco já barra pedido para si mesma; aqui nem chega a chamar
    if (!partner || !currentUser || partner.id === currentUser.id) return;
    setIsRequesting(true);
    try {
      // Verifica se o outro usuário já tem uma solicitação pendente para mim
      const { data: reverseRequest } = await supabase
        .from("connection_requests")
        .select("*")
        .eq("sender_id", partner.id)
        .eq("receiver_id", currentUser.id)
        .eq("status", "pendente")
        .single();

      if (reverseRequest) {
        // Match mútuo: aceita a solicitação existente em vez de criar uma segunda
        const { data: updated, error: updateError } = await supabase
          .from("connection_requests")
          .update({ status: "aceito" })
          .eq("id", reverseRequest.id)
          .select()
          .single();

        if (updateError) throw updateError;

        // .single() já lançaria erro se o UPDATE não afetasse nenhuma linha (ex: bloqueado por RLS),
        // mas checamos explicitamente para deixar a intenção clara e não confiar em efeito colateral.
        if (!updated) {
          throw new Error(
            "Não foi possível confirmar a conexão (permissão negada).",
          );
        }

        setConnectionData(updated);
        onConnectionChange?.(updated);
        notifyConnectionAccepted(updated.id, true);

        Swal.fire({
          title: tp("modal.swal.mutualMatchTitle"),
          text: tp("modal.swal.mutualMatchText", { name: partner.full_name }),
          icon: "success",
          confirmButtonColor: "#0A3251",
        }).then(requestPushInvite);
        return;
      }

      const { data: created, error } = await supabase
        .from("connection_requests")
        .insert([
          {
            sender_id: currentUser.id,
            receiver_id: partner.id,
            status: "pendente",
          },
        ])
        .select()
        .single();

      if (error) throw error;

      // Atualiza o estado local para refletir a nova requisição
      setConnectionData(created);
      onConnectionChange?.(created);

      // E-mail de notificação é best-effort: a solicitação já foi criada com
      // sucesso, então uma falha aqui não deve virar erro pro usuário. A
      // Edge Function busca o contato do destinatário com service role,
      // porque a RLS de profile_contacts não libera essa leitura pra quem
      // enviou (conexão ainda está pendente, não aceita).
      supabase.functions
        .invoke("notify-connection-request", {
          // O link do e-mail é decidido pela Edge Function (APP_URL)
          body: { request_id: created.id },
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
      const { data: updated, error } = await supabase
        .from("connection_requests")
        .update({ status: "aceito" })
        .eq("id", request.id)
        .select()
        .single();

      if (error) throw error;
      if (!updated) {
        throw new Error(
          "Não foi possível aceitar a solicitação (permissão negada).",
        );
      }

      setConnectionData(updated);
      onConnectionChange?.(updated);
      notifyConnectionAccepted(updated.id, false);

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
  // REJEITAR SOLICITAÇÃO RECEBIDA
  // =========================
  const handleRejectRequest = async () => {
    if (!request) return;

    setIsReviewing(true);
    try {
      // Mesma blindagem usada no cancelamento: confere se a linha foi
      // realmente apagada antes de atualizar a UI como sucesso.
      const { data: deleted, error } = await supabase
        .from("connection_requests")
        .delete()
        .eq("id", request.id)
        .select();

      if (error) throw error;
      if (!deleted || deleted.length === 0) {
        throw new Error(
          "Não foi possível rejeitar a solicitação (permissão negada).",
        );
      }

      onConnectionChange?.({ id: request.id, _removed: true });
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

  // Variável para facilitar a checagem se o contato deve ser mostrado
  const showContactInfo = effectiveConnectionData?.status === "aceito";

  // Próprio perfil: sem "Solicitar Conexão", "Mensagem" nem "Propor uma
  // call" — o modal vira só leitura do perfil. Nenhuma tela abre o próprio
  // perfil aqui hoje (a grade de parceiros exclui a pessoa logada), mas o
  // chat aceitava /messages/<meu id> antes da correção.
  const isOwnProfile = Boolean(currentUser && partner.id === currentUser.id);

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
          
          <div className="modal-location-info">
            <span className="hub-info"><MapPin size={14} color="#FF5A5F" /> {tp("modal.hubLabel")} {partner.hub}</span>
            {countryName && (
              <span className="country-info"><Globe size={14} color="#4A90E2" /> {countryName}</span>
            )}
          </div>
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
                <div className="review-actions">
                  <button
                    className="btn btn-danger"
                    onClick={handleRejectRequest}
                    disabled={isReviewing}
                  >
                    <X size={18} />
                    {tp("modal.actions.reject")}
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
            <div className={`partner-modal-section connection-action-wrapper ${showContactInfo ? 'partner-modal-contact-section' : ''}`}>

              {/* CASO 1: NÃO HÁ CONEXÃO AINDA */}
              {!connectionData && (
                <div className="request-connection-box">
                  <Lock size={24} className="lock-icon" />
                  <h3>{tp("modal.connect.privateDataTitle")}</h3>
                  <p>{tp("modal.connect.privateDataText", { name: partner.full_name })}</p>
                  <button
                    className="btn btn-primary btn-request-connect"
                    onClick={handleRequestConnection}
                    disabled={isRequesting}
                  >
                    <UserPlus size={18} />
                    {isRequesting ? tp("modal.actions.sending") : tp("modal.actions.requestConnection")}
                  </button>
                </div>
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

              {/* CASO 3: CONEXÃO REJEITADA */}
              {connectionData?.status === "rejeitado" && (
                <div className="request-connection-box rejected-box">
                  <h3>{tp("modal.rejected.title")}</h3>
                  <p>{tp("modal.rejected.text")}</p>
                </div>
              )}

              {/* CASO 4: CONEXÃO ACEITA (Mostra os contatos!) */}
              {showContactInfo && (
                <>
                  <h3>{tp("modal.contact.title")}</h3>
                  <div className="contact-info-list">
                    {loadingContact ? (
                      <p>{tp("modal.contact.loading")}</p>
                    ) : (
                      <>
                        <p>
                          <Mail size={16} />
                          <strong>{tp("modal.contact.emailLabel")}</strong>{" "}
                          <span className="contact-value">
                            {contactInfo?.email || tp("card.notInformed")}
                          </span>
                          {contactInfo?.email && (
                            <CopyButton value={contactInfo.email} label={tp("modal.contact.emailCopyLabel")} />
                          )}
                        </p>
                        {contactInfo?.phone && contactInfo.phone.trim() !== "" && (
                          <p>
                            <Phone size={16} />
                            <strong>{tp("modal.contact.phoneLabel")}</strong>{" "}
                            <span className="contact-value">{contactInfo.phone}</span>
                            <CopyButton value={contactInfo.phone} label={tp("modal.contact.phoneCopyLabel")} />
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  {/* ========================= */}
                  {/* PRIMEIRO CONTATO + ROTEIRO DA PRIMEIRA CALL */}
                  {/* ========================= */}
                  {!loadingContact && (
                    <FirstContactActions
                      partner={partner}
                      myProfile={myProfile}
                      contactInfo={contactInfo}
                    />
                  )}

                  {/* ========================= */}
                  {/* MENSAGEM (abre a conversa no chat) */}
                  {/* ========================= */}
                  {!hideMessageButton && (
                    <button
                      type="button"
                      className="btn btn-primary btn-message-partner"
                      onClick={() => {
                        onClose();
                        navigate(`/messages/${partner.id}`);
                      }}
                    >
                      <MessageCircle size={18} />
                      {tp("modal.actions.message")}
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