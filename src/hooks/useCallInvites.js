import { useState, useEffect } from "react";
import { supabase } from "../services/supabaseClient";
import { getBrowserTimeZone, getCallEnd, toLocalDateString } from "../utils/calendar";
import { sessionDay } from "../utils/sessionDate";
import { requestNotificationsRefresh } from "../utils/notificationEvents";

// Convites de call (call_invites) do usuário logado, já separados nos grupos
// da seção "Calls" (topo da página Sessões); a busca e o agrupamento também
// alimentam o sininho. Sem cache de propósito (não usa useCache.js): convites mudam de estado pelas ações da outra pessoa e
// precisam estar sempre atualizados.

// Calls que já passaram ficam visíveis (lembrete "Vocês praticaram?") por
// até 14 dias depois do fim.
export const PAST_CALL_WINDOW_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

const PROFILE_FIELDS =
  "id, full_name, hub, country, speaks, learns, interests, description, photo_url";

// =========================
// NOTIFICAÇÃO (best-effort)
// =========================
// O e-mail é um extra: a mudança no banco já aconteceu, então uma falha
// aqui só é logada, sem virar erro pro usuário. A Edge Function lê tudo do
// banco e só aceita o evento se ele bater com o estado real do convite.
export const notifyCallInvite = (inviteId, event) => {
  supabase.functions
    .invoke("notify-call-invite", { body: { invite_id: inviteId, event } })
    .then(({ error }) => {
      if (error) console.error(`Erro ao notificar convite de call (${event}):`, error);
    });
};

// =========================
// AÇÕES (via functions SECURITY DEFINER)
// =========================
// Usadas pela seção Calls (via useCallInvites) e pelos cartões de convite do
// chat. As RPCs devolvem a linha atualizada ou lançam erro explícito — não
// há o "bloqueio silencioso" de um .update() barrado por RLS.
export const respondCallInvite = async (inviteId, chosenTime) => {
  const { data, error: rpcError } = await supabase.rpc("respond_call_invite", {
    p_invite_id: inviteId,
    p_chosen_time: chosenTime,
    p_timezone: getBrowserTimeZone(),
  });
  if (rpcError) throw rpcError;
  if (!data?.id) throw new Error("Resposta vazia ao responder o convite.");

  notifyCallInvite(inviteId, chosenTime ? "confirmed" : "declined");
  requestNotificationsRefresh();
  return data;
};

export const cancelCallInvite = async (inviteId) => {
  const { data, error: rpcError } = await supabase.rpc("cancel_call_invite", {
    p_invite_id: inviteId,
  });
  if (rpcError) throw rpcError;
  if (!data?.id) throw new Error("Resposta vazia ao cancelar o convite.");

  notifyCallInvite(inviteId, "cancelled");
  requestNotificationsRefresh();
  return data;
};

// Grava o link de uma call confirmada que ainda não tinha (qualquer um dos
// dois). Sem e-mail/push: a outra pessoa vê o link no cartão (ao vivo no
// chat, via Realtime). Erros com código próprio — ver CallInviteCard.
export const setCallMeetingLink = async (inviteId, link) => {
  const { data, error: rpcError } = await supabase.rpc("set_call_meeting_link", {
    p_invite_id: inviteId,
    p_link: link,
  });
  if (rpcError) throw rpcError;
  if (!data?.id) throw new Error("Resposta vazia ao salvar o link da call.");
  return data;
};

// "Não pratiquei" (lembrete "Vocês praticaram?"): grava a resposta da
// própria pessoa em call_outcomes (migration 20261213120000_call_outcomes.sql).
// O banco só aceita participante, depois do fim da call e uma vez por
// pessoa — a segunda tentativa volta com o código 23505.
export const recordCallOutcome = async (inviteId, reason, reasonText) => {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Usuário não autenticado");

  const { error: insertError } = await supabase.from("call_outcomes").insert({
    call_id: inviteId,
    user_id: user.id,
    reason,
    reason_text: reason === "outro" ? (reasonText || "").trim() || null : null,
  });
  if (insertError) throw insertError;
  requestNotificationsRefresh();
};

// Dados da call para pré-preencher o registro de sessão (lembrete "Você
// praticou com {nome}?"): usado em Sessões e no Início (que manda para
// /sessions com location.state.prefill)
export const callSessionPrefill = (invite) => ({
  date: toLocalDateString(invite.chosen_time),
  duration: invite.duration_minutes,
  languages: (invite.languages || "")
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean),
});

// =========================
// BUSCA E AGRUPAMENTO (compartilhados com o sininho, useNotifications.js)
// =========================
// Convites + sessões que EU registrei + minhas respostas "Não pratiquei".
// includeDeclinedSince (só o sininho): traz também os convites que EU
// mandei e foram recusados desde essa data.
export const fetchCallInvitesData = async (userId, { includeDeclinedSince } = {}) => {
  const windowStart = new Date(Date.now() - (PAST_CALL_WINDOW_DAYS + 1) * DAY_MS);

  let statusFilter = `status.eq.pendente,and(status.eq.confirmado,chosen_time.gte.${windowStart.toISOString()})`;
  if (includeDeclinedSince) {
    statusFilter += `,and(status.eq.recusado,sender_id.eq.${userId},updated_at.gte.${includeDeclinedSince.toISOString()})`;
  }

  // A RLS já limita o SELECT aos convites em que o usuário é sender ou
  // receiver — não precisa filtrar por isso aqui.
  const [invitesResult, sessionsResult, outcomesResult] = await Promise.all([
    supabase
      .from("call_invites")
      .select(
        `*, sender:profiles!sender_id(${PROFILE_FIELDS}), receiver:profiles!receiver_id(${PROFILE_FIELDS})`,
      )
      .or(statusFilter)
      .order("created_at", { ascending: true }),
    // Só user_id = eu, mesmo critério do Dashboard (useCountryProgress):
    // cada pessoa tem o próprio lembrete, que some quando ELA registra
    // a sessão — se sumisse pros dois, quem não registrou perderia a
    // sessão nas estatísticas.
    supabase
      .from("sessions")
      .select("partner_id, date")
      .eq("user_id", userId)
      .gte("date", toLocalDateString(windowStart.toISOString())),
    // Só as minhas respostas: a da outra pessoa não esconde o meu
    // lembrete (e a RLS nem deixa ler a dela)
    supabase
      .from("call_outcomes")
      .select("call_id")
      .eq("user_id", userId)
      .gte("created_at", windowStart.toISOString()),
  ]);

  if (invitesResult.error) throw invitesResult.error;
  if (sessionsResult.error) throw sessionsResult.error;
  // Não derruba a seção: no pior caso o lembrete aparece de novo e a
  // segunda resposta é recusada pelo banco (23505)
  if (outcomesResult.error) {
    console.error("Erro ao buscar respostas \"Não pratiquei\":", outcomesResult.error);
  }

  return {
    invites: invitesResult.data || [],
    loggedSessions: sessionsResult.data || [],
    answeredCallIds: new Set((outcomesResult.data || []).map((o) => o.call_id)),
  };
};

// Separa os convites nos grupos da seção Calls. "now" é o momento da busca
// (ver fetchedAt no hook).
export const groupCallInvites = ({ invites, loggedSessions, answeredCallIds, userId, now }) => {
  const withOther = invites.map((invite) => ({
    ...invite,
    isSender: invite.sender_id === userId,
    otherProfile: invite.sender_id === userId ? invite.receiver : invite.sender,
  }));

  const received = withOther.filter((i) => i.status === "pendente" && !i.isSender);

  const upcoming = withOther
    .filter(
      (i) =>
        (i.status === "pendente" && i.isSender) ||
        (i.status === "confirmado" && getCallEnd(i).getTime() > now),
    )
    .sort((a, b) => {
      // Confirmadas primeiro, por data; pendentes enviadas no fim
      const timeA = a.chosen_time ? new Date(a.chosen_time).getTime() : Infinity;
      const timeB = b.chosen_time ? new Date(b.chosen_time).getTime() : Infinity;
      return timeA - timeB;
    });

  // sessions.date vem do campo "YYYY-MM-DD" do AddSessionModal (gravado como
  // meia-noite UTC) — compara só a parte da data com o dia local da call.
  const hasLoggedSession = (invite) => {
    const callDate = toLocalDateString(invite.chosen_time);
    return loggedSessions.some(
      (s) => s.partner_id === invite.otherProfile?.id && sessionDay(s.date) === callDate,
    );
  };

  const past = withOther
    .filter((i) => {
      if (i.status !== "confirmado") return false;
      const end = getCallEnd(i).getTime();
      return (
        end <= now &&
        now - end <= PAST_CALL_WINDOW_DAYS * DAY_MS &&
        !hasLoggedSession(i) &&
        !answeredCallIds.has(i.id)
      );
    })
    .sort((a, b) => new Date(b.chosen_time) - new Date(a.chosen_time));

  return { withOther, received, upcoming, past };
};

export const useCallInvites = () => {
  const [userId, setUserId] = useState(null);
  const [invites, setInvites] = useState([]);
  // Parte D: sessões que EU registrei recentemente (partner_id + date)
  const [loggedSessions, setLoggedSessions] = useState([]);
  // Calls em que EU já respondi "Não pratiquei" (call_id)
  const [answeredCallIds, setAnsweredCallIds] = useState(() => new Set());
  const [loading, setLoading] = useState(true);
  // Momento da última busca — usado como "agora" para separar próximas e
  // passadas (calcular Date.now() durante o render deixaria a tela instável).
  const [fetchedAt, setFetchedAt] = useState(0);
  const [error, setError] = useState(null);
  // Incrementar este contador dispara uma nova busca (refetch)
  const [reloadKey, setReloadKey] = useState(0);
  const refetch = () => setReloadKey((key) => key + 1);

  // =========================
  // BUSCAR CONVITES
  // =========================
  // Sem setLoading(true) no início: só a primeira carga mostra "carregando"
  // (estado inicial); os refetch depois de uma ação atualizam a lista sem
  // piscar a seção.
  useEffect(() => {
    const fetchInvites = async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) return;
        setUserId(user.id);

        const data = await fetchCallInvitesData(user.id);

        setInvites(data.invites);
        setLoggedSessions(data.loggedSessions);
        setAnsweredCallIds(data.answeredCallIds);
        setFetchedAt(Date.now());
        setError(null);
      } catch (err) {
        console.error("Erro ao buscar convites de call:", err);
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    fetchInvites();
  }, [reloadKey]);

  // =========================
  // AÇÕES (ver respondCallInvite / cancelCallInvite abaixo)
  // =========================
  const respondInvite = async (inviteId, chosenTime) => {
    const data = await respondCallInvite(inviteId, chosenTime);
    refetch();
    return data;
  };

  const cancelInvite = async (inviteId) => {
    const data = await cancelCallInvite(inviteId);
    refetch();
    return data;
  };

  // =========================
  // AGRUPAR PARA A TELA
  // =========================
  const now = fetchedAt;
  const { received, upcoming, past } = groupCallInvites({
    invites,
    loggedSessions,
    answeredCallIds,
    userId,
    now,
  });

  return {
    now,
    received,
    upcoming,
    past,
    loading,
    error,
    refetch,
    respondInvite,
    cancelInvite,
  };
};
