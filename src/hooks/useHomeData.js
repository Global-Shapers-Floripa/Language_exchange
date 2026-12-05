import { useCallback, useEffect, useState } from "react";
import { supabase } from "../services/supabaseClient";
import { fetchCallInvitesData, groupCallInvites } from "./useCallInvites";

// =========================
// DADOS DO INÍCIO ("o que fazer agora")
// =========================
// Uma busca só (3 consultas em paralelo + as de calls, reaproveitadas de
// useCallInvites) para os blocos "Sua próxima call", "Bora marcar?" e para
// tirar do "Comece uma conversa" quem já tem relação comigo. Sem cache e sem
// tempo real: recarrega ao montar, ao voltar para a aba (no máximo a cada
// 20 s) e quando a pessoa chama refresh() depois de uma ação.

// Call confirmada ainda conta como "próxima" até 1 h depois de começar
const NEXT_CALL_GRACE_MS = 60 * 60 * 1000;
const RESYNC_THROTTLE_MS = 20_000;

const PROFILE_FIELDS =
  "id, full_name, hub, country, speaks, learns, interests, description, photo_url, looking_for";

// Fora do componente: só é chamado dentro de efeitos/handlers
const currentTimeMs = () => Date.now();

const EMPTY = {
  nextCall: null,
  pendingPractice: null,
  unpracticed: [],
  relatedIds: new Set(),
};

const loadHomeData = async (userId) => {
  const [requestsResult, sessionsResult, callsData] = await Promise.all([
    // Todos os meus pedidos, nas duas direções (a RLS já limita a mim)
    supabase
      .from("connection_requests")
      .select(
        `id, sender_id, receiver_id, status, accepted_at, created_at, sender:profiles!sender_id(${PROFILE_FIELDS}), receiver:profiles!receiver_id(${PROFILE_FIELDS})`,
      )
      .or(`sender_id.eq.${userId},receiver_id.eq.${userId}`),
    // Com quem já existe sessão registrada, em qualquer direção (a RLS
    // deixa ler as sessões em que sou dona ou parceira)
    supabase
      .from("sessions")
      .select("user_id, partner_id")
      .or(`user_id.eq.${userId},partner_id.eq.${userId}`),
    fetchCallInvitesData(userId),
  ]);

  if (requestsResult.error) throw requestsResult.error;
  if (sessionsResult.error) throw sessionsResult.error;

  const now = currentTimeMs();
  const rows = requestsResult.data || [];
  const otherId = (row) => (row.sender_id === userId ? row.receiver_id : row.sender_id);

  // ---------- Calls ----------
  const { withOther, past } = groupCallInvites({ ...callsData, userId, now });

  const nextCall =
    withOther
      .filter(
        (i) =>
          i.status === "confirmado" &&
          i.chosen_time &&
          new Date(i.chosen_time).getTime() + NEXT_CALL_GRACE_MS > now,
      )
      .sort((a, b) => new Date(a.chosen_time) - new Date(b.chosen_time))[0] || null;

  // Call que já passou e ainda espera o "Você praticou?" (a mais recente)
  const pendingPractice = past[0] || null;

  // Pessoas com call confirmada que ainda não começou
  const futureCallIds = new Set(
    withOther
      .filter((i) => i.status === "confirmado" && new Date(i.chosen_time).getTime() > now)
      .map((i) => i.otherProfile?.id),
  );

  // ---------- Conexões sem nenhuma sessão ----------
  const practicedIds = new Set(
    (sessionsResult.data || []).map((s) => (s.user_id === userId ? s.partner_id : s.user_id)),
  );

  const unpracticed = rows
    .filter((r) => r.status === "aceito")
    .map((r) => ({
      id: r.id,
      acceptedAt: r.accepted_at,
      createdAt: r.created_at,
      profile: r.sender_id === userId ? r.receiver : r.sender,
    }))
    .filter(
      (c) => c.profile && !practicedIds.has(c.profile.id) && !futureCallIds.has(c.profile.id),
    )
    // Mais recentes primeiro: data do aceite quando existe; antes dela
    // (aceites anteriores ao sininho) cai na data do pedido
    .sort(
      (a, b) =>
        new Date(b.acceptedAt || b.createdAt) - new Date(a.acceptedAt || a.createdAt),
    );

  // ---------- Quem não entra no "Comece uma conversa" ----------
  // Conexão aceita, pedido pendente (ida ou volta) ou recusado em qualquer
  // direção — o bloqueio sempre vem junto de um "rejeitado", e a tabela de
  // bloqueios não é legível pelo site. Expirado não tira ninguém.
  const relatedIds = new Set(
    rows
      .filter((r) => ["aceito", "pendente", "rejeitado"].includes(r.status))
      .map(otherId),
  );

  return { nextCall, pendingPractice, unpracticed, relatedIds };
};

export const useHomeData = (userId) => {
  const [data, setData] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const refresh = useCallback(() => setReloadKey((key) => key + 1), []);

  // =========================
  // BUSCAR
  // =========================
  // Só a primeira carga mostra esqueleto; as recargas trocam os dados quando
  // chegam, sem piscar a tela.
  useEffect(() => {
    if (!userId) return undefined;
    let active = true;

    loadHomeData(userId)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((err) => {
        console.error("Erro ao carregar o Início:", err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [userId, reloadKey]);

  // =========================
  // VOLTOU PARA A ABA
  // =========================
  useEffect(() => {
    let lastSync = currentTimeMs();
    const handleVisibility = () => {
      if (document.visibilityState !== "visible") return;
      if (currentTimeMs() - lastSync < RESYNC_THROTTLE_MS) return;
      lastSync = currentTimeMs();
      refresh();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [refresh]);

  return { ...data, loading, refresh };
};
