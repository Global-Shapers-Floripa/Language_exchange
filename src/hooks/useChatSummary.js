import { useSyncExternalStore } from "react";
import { supabase } from "../services/supabaseClient";

// Resumo do chat (lista de conversas + não lidas) e o canal Realtime do
// usuário logado. Fica no nível do módulo, e não num estado de componente,
// porque cada página monta o próprio DashboardLayout: guardado aqui, o
// resumo e o canal sobrevivem à troca de página (sem recarregar a cada
// clique no menu). Quem liga é o DashboardLayout (startChat) e quem desliga
// é o logout (clearListCaches → resetChat).
//
// Realtime: UM canal por aba, que escuta
// - INSERT em chat_messages com recipient_id = eu (mensagens que chegam);
// - UPDATE em call_invites (o cartão do convite muda de estado na hora);
// - pedidos de conexão em que sou sender ou receiver (INSERT/UPDATE) e
//   DELETE de qualquer pedido (só o id) — o sininho e a página Conexões
//   se atualizam sozinhos.
// A RLS vale no Realtime também: só chegam linhas que eu posso ler.
// Com a aba escondida por mais de HIDDEN_DISCONNECT_MS, o canal é fechado
// (libera uma das 200 conexões do plano Free); ao voltar, reabre e recarrega
// o que chegou nesse meio tempo.

const HIDDEN_DISCONNECT_MS = 2 * 60 * 1000;

let state = { userId: null, conversations: [], loaded: false };
const listeners = new Set();
// Quem quer saber de cada evento do Realtime (a conversa aberta)
const eventListeners = new Set();
let channel = null;
let hiddenTimer = null;
let visibilityBound = false;
// Conversa aberta E visível agora — mensagens dela não contam como não lidas
let activePartnerId = null;

const setState = (patch) => {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
};

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const getSnapshot = () => state;

const emit = (event) => eventListeners.forEach((listener) => listener(event));

// =========================
// BUSCAR O RESUMO
// =========================
export const refreshChatSummary = async () => {
  const userId = state.userId;
  if (!userId) return;

  try {
    const { data, error } = await supabase.rpc("get_chat_conversations");
    if (error) throw error;
    // A pessoa pode ter saído enquanto a busca acontecia
    if (state.userId !== userId) return;

    const conversations = (data || []).map((row) =>
      row.partner_id === activePartnerId ? { ...row, unread_count: 0 } : row,
    );
    setState({ conversations, loaded: true });
  } catch (err) {
    console.error("Erro ao carregar as conversas:", err);
    // "Carregado" mesmo com erro: o quadro do Início espera isso para
    // aparecer e não pode ficar escondido para sempre.
    if (state.userId === userId) setState({ loaded: true });
  }
};

// =========================
// REALTIME
// =========================
// Atualiza a última mensagem da conversa e a leva para o topo da lista
const applyMessage = (message, partnerId, countsAsUnread) => {
  const existing = state.conversations.find((c) => c.partner_id === partnerId);

  if (!existing) {
    // Conversa nova: o resumo traz também se estamos conectados
    refreshChatSummary();
    return;
  }

  const updated = {
    ...existing,
    last_message_id: message.id,
    last_kind: message.kind,
    last_body: message.body ? message.body.slice(0, 120) : null,
    last_sender_id: message.sender_id,
    last_created_at: message.created_at,
    unread_count: countsAsUnread ? existing.unread_count + 1 : existing.unread_count,
  };
  setState({
    conversations: [updated, ...state.conversations.filter((c) => c.partner_id !== partnerId)],
  });
};

const handleIncomingMessage = (message) => {
  applyMessage(message, message.sender_id, message.sender_id !== activePartnerId);
  emit({ type: "message", message });
};

// { type: "connection", event: "INSERT" | "UPDATE" | "DELETE", row, id }
// row = a linha nova (INSERT/UPDATE) ou null (DELETE); id sempre vem.
const handleConnectionChange = (payload) => {
  const row = payload.eventType === "DELETE" ? null : payload.new;
  const id = row?.id ?? payload.old?.id;
  if (!id) return;
  // Conexão aceita: a mensagem do pedido entra no chat de quem pediu sem
  // passar pelo canal (ela é "minha"), então o resumo busca de novo
  if (row?.status === "aceito") refreshChatSummary();
  emit({ type: "connection", event: payload.eventType, row, id });
};

const openChannel = () => {
  if (channel || !state.userId) return;

  channel = supabase
    .channel(`chat:${state.userId}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "chat_messages",
        filter: `recipient_id=eq.${state.userId}`,
      },
      (payload) => handleIncomingMessage(payload.new),
    )
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "call_invites" },
      (payload) => emit({ type: "invite", invite: payload.new }),
    )
    // Pedidos de conexão (migration 20261217120000_connection_requests_realtime.sql):
    // novo, aceito, recusado, expirado — dos dois lados. O filtro aceita uma
    // coluna só, por isso são dois "ouvidos"; a RLS ainda confere cada linha.
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "connection_requests",
        filter: `sender_id=eq.${state.userId}`,
      },
      handleConnectionChange,
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "connection_requests",
        filter: `receiver_id=eq.${state.userId}`,
      },
      handleConnectionChange,
    )
    // Pedido cancelado / conexão desfeita (DELETE). O Realtime não filtra
    // DELETE nem confere a RLS nele: chega para todos, mas só com o id da
    // linha (nada de quem enviou, recebeu ou a mensagem). Cada tela só reage
    // se o id for de um pedido que ela já mostra.
    .on(
      "postgres_changes",
      { event: "DELETE", schema: "public", table: "connection_requests" },
      handleConnectionChange,
    )
    .subscribe();
};

const closeChannel = () => {
  if (!channel) return;
  supabase.removeChannel(channel);
  channel = null;
};

const handleVisibilityChange = () => {
  if (!state.userId) return;

  if (document.visibilityState === "hidden") {
    clearTimeout(hiddenTimer);
    hiddenTimer = setTimeout(closeChannel, HIDDEN_DISCONNECT_MS);
    return;
  }

  clearTimeout(hiddenTimer);
  hiddenTimer = null;
  if (!channel) openChannel();
  // Pode ter chegado mensagem com o canal fechado (ou sem internet)
  refreshChatSummary();
  emit({ type: "resync" });
};

// =========================
// API PÚBLICA
// =========================

// Chamado pelo DashboardLayout assim que sabe quem está logado. Não faz
// nada se já está ligado para a mesma pessoa.
export const startChat = (userId) => {
  if (!userId || state.userId === userId) return;
  resetChat();
  setState({ userId });

  if (!visibilityBound) {
    document.addEventListener("visibilitychange", handleVisibilityChange);
    visibilityBound = true;
  }

  if (document.visibilityState === "visible") openChannel();
  refreshChatSummary();
};

// Logout (via clearListCaches): outra conta na mesma aba não pode herdar
// o resumo nem o canal da anterior.
export const resetChat = () => {
  clearTimeout(hiddenTimer);
  hiddenTimer = null;
  closeChannel();
  activePartnerId = null;
  setState({ userId: null, conversations: [], loaded: false });
};

// A conversa aberta avisa quando está (ou deixa de estar) na tela
export const setActiveChatPartner = (partnerId) => {
  activePartnerId = partnerId;
  if (partnerId) markConversationReadLocally(partnerId);
};

export const markConversationReadLocally = (partnerId) => {
  const target = state.conversations.find((c) => c.partner_id === partnerId);
  if (!target || target.unread_count === 0) return;
  setState({
    conversations: state.conversations.map((c) =>
      c.partner_id === partnerId ? { ...c, unread_count: 0 } : c,
    ),
  });
};

// "Apagar conversa" só para mim (clear_chat_conversation, migration
// 20261212120000_chat_clear_conversation.sql): o banco passa a esconder as
// mensagens até agora, e a conversa sai da lista na hora. Volta sozinha se
// chegar mensagem nova (applyMessage → refreshChatSummary). Devolve true se
// deu certo.
export const clearConversation = async (partnerId) => {
  try {
    const { data, error } = await supabase.rpc("clear_chat_conversation", { p_partner_id: partnerId });
    if (error) throw error;
    if (!data) throw new Error("Conversa não apagada.");
  } catch (err) {
    console.error("Erro ao apagar conversa:", err);
    return false;
  }

  if (activePartnerId === partnerId) activePartnerId = null;
  setState({ conversations: state.conversations.filter((c) => c.partner_id !== partnerId) });
  // Uma busca do resumo que começou antes de apagar pode ter trazido a
  // conversa de volta
  refreshChatSummary();
  return true;
};

// Mensagem (ou cartão de convite) que EU acabei de criar — o canal só traz
// as que chegam para mim
export const recordOwnMessage = (message) => {
  if (!state.userId) return;
  applyMessage(message, message.recipient_id, false);
};

// Eventos do canal:{ type: "message", message } | { type: "invite", invite }
// | { type: "connection", event, row, id } | { type: "resync" }
export const onChatEvent = (listener) => {
  eventListeners.add(listener);
  return () => eventListeners.delete(listener);
};

export const useChatSummary = () => {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot);
  const totalUnread = snapshot.conversations.reduce((sum, c) => sum + (c.unread_count || 0), 0);
  return { ...snapshot, totalUnread };
};
