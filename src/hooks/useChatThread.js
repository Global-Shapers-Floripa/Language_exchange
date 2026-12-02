import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "../services/supabaseClient";
import {
  onChatEvent,
  recordOwnMessage,
  setActiveChatPartner,
  markConversationReadLocally,
} from "./useChatSummary";

// Uma conversa aberta (/messages/<id da outra pessoa>): mensagens, envio,
// "carregar anteriores", cartões de convite e o "estou com a conversa
// aberta" que impede push à toa (ver chat_reads na migration
// 20261203120000_add_chat.sql). Sem cache de propósito, como os convites.

export const CHAT_PAGE_SIZE = 50;
export const CHAT_MAX_LENGTH = 1000;
// Código de erro próprio do limite anti-abuso (trigger do banco)
const RATE_LIMIT_CODE = "CH429";
// Policy de INSERT barrou: sem conexão aceita (foi desfeita)
const RLS_DENIED_CODE = "42501";
// "Sinal de vida" enquanto a conversa está na tela — o banco considera a
// conversa aberta por 45 s a partir de cada sinal.
const HEARTBEAT_MS = 20_000;

const MESSAGE_FIELDS =
  "id, sender_id, recipient_id, kind, body, call_invite_id, created_at, call_invite:call_invites(*)";

// Conversa "vista" = aba visível E janela em foco
const isOnScreen = () => document.visibilityState === "visible" && document.hasFocus();

const mergeById = (list, extra) => {
  const known = new Set(list.map((m) => m.id));
  return [...list, ...extra.filter((m) => !known.has(m.id))].sort((a, b) => a.id - b.id);
};

// =========================
// "ESTOU COM A CONVERSA ABERTA" (best-effort)
// =========================
// Falhas aqui só são logadas: no pior caso a pessoa recebe um push que não
// precisava, ou a bolinha demora a zerar.
const markRead = (partnerId, viewing) =>
  supabase.rpc("mark_chat_read", { p_partner_id: partnerId, p_viewing: viewing }).then(({ data, error }) => {
    if (error || !data?.user_id) console.error("Erro ao marcar conversa como lida:", error);
  });

const setViewing = (partnerId, viewing) =>
  supabase.rpc("set_chat_viewing", { p_partner_id: partnerId, p_viewing: viewing }).then(({ error }) => {
    if (error) console.error("Erro ao atualizar conversa aberta:", error);
  });

export const useChatThread = (userId, partnerId) => {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState(null);
  // null = ainda conferindo; false = sem conexão aceita (só leitura)
  const [isConnected, setIsConnected] = useState(null);
  // Última mensagem conhecida — usada para buscar só o que é mais novo
  const lastIdRef = useRef(0);

  const pairFilter = `and(sender_id.eq.${userId},recipient_id.eq.${partnerId}),and(sender_id.eq.${partnerId},recipient_id.eq.${userId})`;

  useEffect(() => {
    lastIdRef.current = messages.length ? messages[messages.length - 1].id : 0;
  }, [messages]);

  // =========================
  // CARREGAR AS 50 MAIS RECENTES + CONEXÃO
  // =========================
  useEffect(() => {
    if (!userId || !partnerId) return undefined;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setMessages([]);
      setHasMore(false);
      setIsConnected(null);
      setError(null);

      try {
        const [messagesResult, connectionResult] = await Promise.all([
          supabase
            .from("chat_messages")
            .select(MESSAGE_FIELDS)
            .or(pairFilter)
            .order("id", { ascending: false })
            .limit(CHAT_PAGE_SIZE),
          supabase
            .from("connection_requests")
            .select("id")
            .eq("status", "aceito")
            .or(
              `and(sender_id.eq.${userId},receiver_id.eq.${partnerId}),and(sender_id.eq.${partnerId},receiver_id.eq.${userId})`,
            )
            .limit(1),
        ]);

        if (messagesResult.error) throw messagesResult.error;
        if (connectionResult.error) throw connectionResult.error;
        if (cancelled) return;

        const rows = messagesResult.data || [];
        setMessages([...rows].reverse());
        setHasMore(rows.length === CHAT_PAGE_SIZE);
        setIsConnected((connectionResult.data || []).length > 0);
      } catch (err) {
        console.error("Erro ao carregar a conversa:", err);
        if (!cancelled) setError(err.message || "error");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
    // pairFilter deriva de userId/partnerId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, partnerId]);

  // =========================
  // CARREGAR ANTERIORES (+50)
  // =========================
  const loadOlder = useCallback(async () => {
    if (loadingMore || !hasMore || messages.length === 0) return;
    setLoadingMore(true);
    try {
      const { data, error: fetchError } = await supabase
        .from("chat_messages")
        .select(MESSAGE_FIELDS)
        .or(pairFilter)
        .lt("id", messages[0].id)
        .order("id", { ascending: false })
        .limit(CHAT_PAGE_SIZE);

      if (fetchError) throw fetchError;
      const rows = data || [];
      setMessages((prev) => mergeById(prev, rows));
      setHasMore(rows.length === CHAT_PAGE_SIZE);
    } catch (err) {
      console.error("Erro ao carregar mensagens anteriores:", err);
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasMore, messages, pairFilter]);

  // =========================
  // BUSCAR O QUE É MAIS NOVO
  // =========================
  // Depois de propor uma call (o cartão é criado pelo banco) e ao voltar
  // para a aba (o canal pode ter ficado fechado).
  const fetchNewer = useCallback(async () => {
    if (!userId || !partnerId) return;
    try {
      const { data, error: fetchError } = await supabase
        .from("chat_messages")
        .select(MESSAGE_FIELDS)
        .or(pairFilter)
        .gt("id", lastIdRef.current)
        .order("id", { ascending: true })
        .limit(100);

      if (fetchError) throw fetchError;
      const rows = data || [];
      if (rows.length === 0) return;
      setMessages((prev) => mergeById(prev, rows));
      recordOwnMessage(rows[rows.length - 1]);
    } catch (err) {
      console.error("Erro ao atualizar a conversa:", err);
    }
  }, [userId, partnerId, pairFilter]);

  // Estado atual de um convite (depois de uma ação que falhou porque ele
  // mudou enquanto a tela estava aberta)
  const updateInvite = useCallback((invite) => {
    if (!invite?.id) return;
    setMessages((prev) =>
      prev.map((m) =>
        m.call_invite_id === invite.id ? { ...m, call_invite: { ...m.call_invite, ...invite } } : m,
      ),
    );
  }, []);

  const refreshInvite = useCallback(
    async (inviteId) => {
      const { data, error: fetchError } = await supabase
        .from("call_invites")
        .select("*")
        .eq("id", inviteId)
        .maybeSingle();
      if (fetchError) {
        console.error("Erro ao atualizar convite:", fetchError);
        return;
      }
      updateInvite(data);
    },
    [updateInvite],
  );

  // =========================
  // REALTIME (via canal único do useChatSummary)
  // =========================
  useEffect(() => {
    if (!partnerId) return undefined;

    return onChatEvent(async (event) => {
      if (event.type === "invite") {
        updateInvite(event.invite);
        return;
      }

      if (event.type === "resync") {
        fetchNewer();
        return;
      }

      const incoming = event.message;
      if (incoming.sender_id !== partnerId) return;

      if (incoming.kind === "call_invite") {
        // O Realtime não traz o convite junto — busca a linha completa
        const { data } = await supabase
          .from("chat_messages")
          .select(MESSAGE_FIELDS)
          .eq("id", incoming.id)
          .maybeSingle();
        setMessages((prev) => mergeById(prev, [data || { ...incoming, call_invite: null }]));
      } else {
        setMessages((prev) => mergeById(prev, [{ ...incoming, call_invite: null }]));
      }

      if (isOnScreen()) markRead(partnerId, true);
    });
  }, [partnerId, fetchNewer, updateInvite]);

  // =========================
  // CONVERSA NA TELA (lida + sem push)
  // =========================
  useEffect(() => {
    if (!userId || !partnerId || loading) return undefined;
    let onScreen = false;

    const update = () => {
      const nowOnScreen = isOnScreen();
      if (nowOnScreen) {
        setActiveChatPartner(partnerId);
        markRead(partnerId, true);
      } else if (onScreen) {
        setActiveChatPartner(null);
        setViewing(partnerId, false);
      }
      onScreen = nowOnScreen;
    };

    update();
    // Mesmo fora da tela, abrir a conversa já zera a bolinha dela
    markConversationReadLocally(partnerId);
    if (!onScreen) markRead(partnerId, false);

    const heartbeat = setInterval(() => {
      if (isOnScreen()) setViewing(partnerId, true);
    }, HEARTBEAT_MS);

    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);

    return () => {
      clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
      setActiveChatPartner(null);
      if (onScreen) setViewing(partnerId, false);
    };
  }, [userId, partnerId, loading]);

  // =========================
  // ENVIAR
  // =========================
  // Devolve null se deu certo, ou a chave do erro para a tela:
  // "rateLimited" | "notConnected" | "sendError".
  const sendMessage = async (text) => {
    try {
      const { data, error: insertError } = await supabase
        .from("chat_messages")
        .insert([{ sender_id: userId, recipient_id: partnerId, body: text }])
        .select(MESSAGE_FIELDS);

      if (insertError) throw insertError;
      // RLS pode barrar sem erro: só é sucesso se a linha voltou
      if (!data || data.length === 0) throw new Error("Mensagem não gravada.");

      setMessages((prev) => mergeById(prev, data));
      recordOwnMessage(data[0]);
      return null;
    } catch (err) {
      console.error("Erro ao enviar mensagem:", err);
      if (err?.code === RATE_LIMIT_CODE) return "rateLimited";
      if (err?.code === RLS_DENIED_CODE) {
        setIsConnected(false);
        return "notConnected";
      }
      return "sendError";
    }
  };

  return {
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
  };
};
