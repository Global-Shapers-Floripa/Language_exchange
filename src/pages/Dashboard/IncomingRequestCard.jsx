import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Check, MessageCircle } from "lucide-react";
import { notifyError } from "../../utils/alerts";
import { supabase } from "../../services/supabaseClient";
import PersonAvatar from "../../components/common/PersonAvatar";
import PartnerModal from "../../components/common/PartnerModal";
import LookingForQuote from "../../components/common/LookingForQuote";
import { onChatEvent } from "../../hooks/useChatSummary";
import { calculateMatch } from "../../services/matchService";
import { getLanguageCodeByName } from "../../constants/languages";
import { parseLanguageString } from "../../utils/languageLevel";
import { acceptConnectionRequest } from "../../utils/connectionRequests";
import "./incoming-request-card.css";

// Quanto tempo o "Conexão aceita!" fica na tela antes de passar para o
// próximo pedido (ou sumir)
const ACCEPTED_DISPLAY_MS = 6000;

// Pedidos pendentes recebidos, mais recente primeiro, com o perfil de quem pediu
const fetchPendingRequests = async (myId) => {
  const { data, error } = await supabase
    .from("connection_requests")
    .select(
      "*, sender:profiles!sender_id(id, full_name, hub, country, speaks, learns, interests, description, photo_url)",
    )
    .eq("receiver_id", myId)
    .eq("status", "pendente")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data || []).filter((r) => r.sender);
};

// =========================
// CARD "VOCÊ RECEBEU UM PEDIDO DE CONEXÃO!" (topo do Início)
// =========================
// Mostra o pedido pendente mais recente. Aceitar usa a mesma função do
// PartnerModal (a mensagem do pedido vira a 1ª do chat); "Ver perfil" abre o
// modal em modo revisão (Aceitar + "Agora não"/bloquear). Atualiza ao vivo
// pelo mesmo canal das telas de Conexões.
const IncomingRequestCard = ({ currentUser, myProfile }) => {
  const navigate = useNavigate();
  const { t } = useTranslation("constants");
  const { t: td } = useTranslation("dashboard");
  const { t: tp } = useTranslation("partners");

  const [requests, setRequests] = useState([]);
  const [accepting, setAccepting] = useState(false);
  // Pedido recém-aceito (a linha com `sender`): o card mostra "Conexão
  // aceita!" com ele mesmo depois que a lista recarregada já não o tem
  const [accepted, setAccepted] = useState(null);
  const [reviewing, setReviewing] = useState(null);
  const acceptedTimer = useRef(null);

  const myId = currentUser?.id;

  // =========================
  // CARREGAR PEDIDOS PENDENTES
  // =========================
  const loadRequests = useCallback(async () => {
    if (!myId) return;
    try {
      setRequests(await fetchPendingRequests(myId));
    } catch (err) {
      console.error("Erro ao buscar pedidos recebidos:", err);
    }
  }, [myId]);

  useEffect(() => {
    if (!myId) return undefined;
    let active = true;
    fetchPendingRequests(myId)
      .then((rows) => {
        if (active) setRequests(rows);
      })
      .catch((err) => console.error("Erro ao buscar pedidos recebidos:", err));
    return () => {
      active = false;
    };
  }, [myId]);

  // =========================
  // ATUALIZAR SOZINHO (Realtime)
  // =========================
  // Mesmo canal do chat/sininho; vários eventos seguidos viram uma busca só
  useEffect(() => {
    if (!myId) return undefined;
    let timer = null;
    const unsubscribe = onChatEvent((event) => {
      if (event.type !== "connection" && event.type !== "resync") return;
      clearTimeout(timer);
      timer = setTimeout(loadRequests, 400);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [myId, loadRequests]);

  useEffect(() => () => clearTimeout(acceptedTimer.current), []);

  // =========================
  // ACEITAR
  // =========================
  const showAccepted = (request) => {
    clearTimeout(acceptedTimer.current);
    setAccepted(request);
    acceptedTimer.current = setTimeout(() => {
      setAccepted(null);
      setRequests((current) => current.filter((r) => r.id !== request.id));
    }, ACCEPTED_DISPLAY_MS);
  };

  const handleAccept = async (request) => {
    setAccepting(true);
    try {
      await acceptConnectionRequest(request.id);
      showAccepted(request);
    } catch (err) {
      console.error(err);
      notifyError(tp("modal.swal.errorTitle"), tp("modal.swal.acceptErrorText"));
      loadRequests();
    } finally {
      setAccepting(false);
    }
  };

  // Pedido aceito/recusado pelo modal "Ver perfil"
  const handleModalChange = (row) => {
    if (row?.status === "aceito" && reviewing?.id === row.id) {
      showAccepted(reviewing);
      return;
    }
    loadRequests();
  };

  const visible = accepted || requests[0] || null;
  if (!visible) return null;

  const sender = visible.sender;
  const waiting = requests.filter((r) => r.id !== visible.id).length;

  // =========================
  // LINHA DE IDIOMAS: o que ela me ensina ↔ o que quer aprender e eu falo
  // =========================
  const languageName = (name) => {
    const code = getLanguageCodeByName(name);
    return code ? t(`languages.${code}`) : name;
  };
  const senderSpeaks = parseLanguageString(sender.speaks);
  const senderLearns = parseLanguageString(sender.learns);
  const match = myProfile ? calculateMatch(myProfile, sender) : null;
  const pick = (list, matches) =>
    list.find((lang) => matches?.includes(lang.name.toLowerCase())) || list[0];
  const teaches = pick(senderSpeaks, match?.teachesWhatILearn);
  const wantsToLearn = pick(senderLearns, match?.learnsWhatISpeak);
  const languagePair = [teaches, wantsToLearn]
    .filter(Boolean)
    .map((lang) => languageName(lang.name))
    .join(" ↔ ");
  const subtitle = [languagePair, sender.hub ? `${tp("card.hub")} ${sender.hub}` : ""]
    .filter(Boolean)
    .join(" · ");

  const isAccepted = accepted?.id === visible.id;

  return (
    <section className="incoming-request-card" aria-live="polite">
      <div className="incoming-request-head">
        <h3>{isAccepted ? td("dashboardPage.incomingRequest.accepted") : td("dashboardPage.incomingRequest.title")}</h3>
        {!isAccepted && (
          <span className="incoming-request-badge">{td("dashboardPage.incomingRequest.new")}</span>
        )}
        {waiting > 0 && (
          <Link
            className="incoming-request-more"
            to="/partners?tab=connections&requests=received"
          >
            {td("dashboardPage.incomingRequest.moreWaiting", { count: waiting })}
          </Link>
        )}
      </div>

      {/* Faixa: pessoa | mensagem | botões (empilha no celular) */}
      <div className="incoming-request-row">
        <div className="incoming-request-person">
          <PersonAvatar
            photoUrl={sender.photo_url}
            seed={sender.id}
            name={sender.full_name}
            size={44}
          />
          <div className="incoming-request-person-text">
            <strong>{sender.full_name}</strong>
            {subtitle && <span>{subtitle}</span>}
          </div>
        </div>

        {/* Mensagem no mesmo quadrinho com aspa do "procura agora" */}
        {!isAccepted && visible.message && (
          <div className="incoming-request-message">
            <LookingForQuote text={visible.message} clamp />
          </div>
        )}

        <div className="incoming-request-actions">
          {isAccepted ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => navigate(`/messages/${accepted.sender_id}`)}
            >
              <MessageCircle size={16} aria-hidden="true" />
              {td("dashboardPage.incomingRequest.openChat")}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleAccept(visible)}
                disabled={accepting}
              >
                <Check size={16} aria-hidden="true" />
                {accepting ? tp("modal.actions.processing") : td("dashboardPage.incomingRequest.accept")}
              </button>
              <button
                type="button"
                className="btn btn-secondary incoming-request-outline"
                onClick={() => setReviewing(visible)}
                disabled={accepting}
              >
                {td("dashboardPage.incomingRequest.viewProfile")}
              </button>
            </>
          )}
        </div>
      </div>

      <PartnerModal
        mode="review"
        partner={reviewing?.sender}
        request={reviewing}
        currentUser={currentUser}
        myProfile={myProfile}
        onClose={() => setReviewing(null)}
        onConnectionChange={handleModalChange}
      />
    </section>
  );
};

export default IncomingRequestCard;
