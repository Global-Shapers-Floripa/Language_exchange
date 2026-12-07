import { useSyncExternalStore } from "react";
import { supabase } from "../services/supabaseClient";
import { fetchCallInvitesData, groupCallInvites } from "./useCallInvites";
import { onChatEvent, useChatSummary } from "./useChatSummary";
import { toLocalDateString } from "../utils/calendar";
import { NOTIFICATIONS_REFRESH_EVENT } from "../utils/notificationEvents";

// Central de notificações (sininho do cabeçalho). Não existe tabela de
// notificações: a lista é montada a partir do que já está no banco
// (migration 20261214120000_notifications_bell.sql só acrescentou o "visto"
// e as datas que faltavam). Dois tipos de item:
// - PENDÊNCIAS: ficam na lista até serem resolvidas (pedido de conexão
//   recebido, convite de call recebido, mensagens não lidas, sessão
//   aguardando minha aprovação, "Você praticou?", call hoje/amanhã e, só
//   para admins, cadastros aguardando aprovação);
// - NOVIDADES: ficam na lista por NEWS_WINDOW_DAYS (pedido aceito, pedido
//   não aceito/expirado, sessão decidida, resposta a convite de call).
// A bolinha segue o padrão de apps: conta só os itens (dos dois tipos) que
// SURGIRAM depois do último "visto" (notification_reads.seen_at). Abrir o
// painel marca tudo como visto e zera a bolinha na hora. Cada item tem um
// arrivedAt ("quando surgiu"), que pode ser diferente do horário mostrado
// (ex.: call hoje/amanhã mostra o início da call).
//
// Fica no nível do módulo, como useChatSummary.js: cada página monta o
// próprio DashboardLayout, e assim a lista sobrevive à troca de página sem
// buscar tudo de novo. Quem liga é o DashboardLayout (startNotifications) e
// quem desliga é o logout (clearListCaches → resetNotifications).
//
// Atualiza: ao abrir o site, ao voltar para a aba (evento "resync" do chat),
// ao abrir o painel e depois das ações da própria pessoa
// (requestNotificationsRefresh). Mensagens não lidas vêm ao vivo do resumo
// do chat; convites de call e pedidos de conexão usam o mesmo canal Realtime
// do chat. Nada de consultar a cada X segundos.
//
// Segurança: todas as consultas rodam como a pessoa logada, sob a RLS — só
// voltam linhas em que ela é participante. Dos outros, só nome e foto (e o
// hub, para esconder as contas de teste).

const NEWS_WINDOW_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const TEST_HUB = "E2E-TEST";
// Voltar para a aba / abrir o painel não busca de novo se a última busca
// foi há menos que isso (ações da própria pessoa sempre buscam)
const MIN_REFRESH_GAP_MS = 20 * 1000;
const REFRESH_DEBOUNCE_MS = 600;
const PROFILE_FIELDS = "id, full_name, photo_url, hub";
const EVENT_FIELDS =
  "id, title, starts_at, duration_minutes, created_at, published_at, cancelled_at, rescheduled_at";
const EVENTS_TAB = "/comunidade?tab=eventos";

const emptyData = {
  callData: null,
  pendingRequests: [],
  acceptedRequests: [],
  closedRequests: [],
  sessionsToApprove: [],
  decidedSessions: [],
  newEvents: [],
  myEventRsvps: [],
  pendingSignups: [],
};

let state = {
  userId: null,
  loaded: false,
  // ISO do servidor; null = nunca abriu (tudo o que é novidade conta)
  seenAt: null,
  fetchedAt: 0,
  profiles: {},
  ...emptyData,
};
const listeners = new Set();
let lastRefreshAt = 0;
let refreshTimer = null;
let unsubscribeChat = null;
let windowBound = false;
const requestedProfileIds = new Set();

const setState = (patch) => {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
};

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const getSnapshot = () => state;

// =========================
// PERFIS (nome e foto de quem está envolvido)
// =========================
const fetchProfiles = async (ids) => {
  const userId = state.userId;
  const missing = [...new Set(ids)].filter(
    (id) => id && !(id in state.profiles) && !requestedProfileIds.has(id),
  );
  if (missing.length === 0) return;
  missing.forEach((id) => requestedProfileIds.add(id));

  try {
    const { data, error } = await supabase.from("profiles").select(PROFILE_FIELDS).in("id", missing);
    if (error) throw error;
    if (state.userId !== userId) return;

    const profiles = { ...state.profiles };
    // Quem não voltou (conta apagada, sem permissão) fica como null: não
    // pergunta de novo e o item não aparece
    missing.forEach((id) => {
      profiles[id] = null;
    });
    (data || []).forEach((p) => {
      profiles[p.id] = p;
    });
    setState({ profiles });
  } catch (err) {
    console.error("Erro ao buscar perfis das notificações:", err);
  } finally {
    missing.forEach((id) => requestedProfileIds.delete(id));
  }
};

// Usado pelo sininho para as conversas com mensagem não lida (o resumo do
// chat traz só o id da outra pessoa)
export const ensureNotificationProfiles = (ids) => {
  if (state.userId) fetchProfiles(ids);
};

// =========================
// CADASTROS AGUARDANDO APROVAÇÃO (só admins)
// =========================
// Sem tabela nova: pela RLS de profiles, só admin enxerga perfis de outras
// pessoas com is_approved = false — para quem não é admin, a consulta volta
// vazia e nada mais é chamado. Quem ainda não confirmou o e-mail não conta
// (não dá para aprovar ainda), nem as contas de teste.
const fetchPendingSignups = async (userId) => {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, hub, created_at")
    .eq("is_approved", false)
    .neq("id", userId);
  if (error) throw error;
  const candidates = (data || []).filter((p) => p.hub !== TEST_HUB);
  if (candidates.length === 0) return [];

  const { data: unconfirmed, error: rpcError } = await supabase.rpc("admin_unconfirmed_email_ids");
  if (rpcError) throw rpcError;
  const unconfirmedIds = new Set(unconfirmed || []);
  return candidates.filter((p) => !unconfirmedIds.has(p.id));
};

// =========================
// BUSCAR TUDO
// =========================
// Cada parte é independente: se uma consulta falhar (ex.: a migration ainda
// não foi aplicada e a coluna nova não existe), as outras continuam e a
// parte que falhou mantém o que tinha.
const settle = async (label, promise) => {
  try {
    const result = await promise;
    if (result?.error) throw result.error;
    return { ok: true, data: result?.data ?? result };
  } catch (err) {
    console.error(`Erro ao buscar notificações (${label}):`, err);
    return { ok: false };
  }
};

export const refreshNotifications = async () => {
  const userId = state.userId;
  if (!userId) return;
  lastRefreshAt = Date.now();

  const since = new Date(Date.now() - NEWS_WINDOW_DAYS * DAY_MS);
  const sinceIso = since.toISOString();

  const [
    seen,
    callData,
    pendingRequests,
    acceptedRequests,
    closedRequests,
    sessionsToApprove,
    decidedSessions,
    newEvents,
    myEventRsvps,
    pendingSignups,
  ] = await Promise.all([
      settle(
        "visto",
        supabase.from("notification_reads").select("seen_at").eq("user_id", userId).maybeSingle(),
      ),
      settle("calls", fetchCallInvitesData(userId, { includeDeclinedSince: since })),
      settle(
        "pedidos recebidos",
        supabase
          .from("connection_requests")
          .select("id, sender_id, created_at, message, reminder_sent_at")
          .eq("receiver_id", userId)
          .eq("status", "pendente"),
      ),
      settle(
        "pedidos aceitos",
        supabase
          .from("connection_requests")
          .select("id, receiver_id, accepted_at")
          .eq("sender_id", userId)
          .eq("status", "aceito")
          .gte("accepted_at", sinceIso),
      ),
      // Recusados ("Agora não" ou bloqueio) e expirados: o mesmo aviso
      // gentil. closed_at NULL (expirados em silêncio na migration) fica de fora.
      settle(
        "pedidos não aceitos",
        supabase
          .from("connection_requests")
          .select("id, receiver_id, closed_at")
          .eq("sender_id", userId)
          .in("status", ["rejeitado", "expirado"])
          .gte("closed_at", sinceIso),
      ),
      settle(
        "sessões para aprovar",
        supabase
          .from("sessions")
          .select("id, user_id, created_at")
          .eq("partner_id", userId)
          .eq("status", "pendente_aprovacao"),
      ),
      settle(
        "sessões decididas",
        supabase
          .from("sessions")
          .select("id, partner_id, status, public_decision, public_decided_at")
          .eq("user_id", userId)
          .gte("public_decided_at", sinceIso),
      ),
      // Eventos (migration 20261220120000_events.sql): publicados nos
      // últimos 14 dias. Rascunho (published_at nulo) nunca entra — nem para
      // o admin, que é o único que enxerga rascunhos.
      settle(
        "eventos novos",
        supabase
          .from("events")
          .select(EVENT_FIELDS)
          .is("cancelled_at", null)
          .gte("published_at", sinceIso),
      ),
      // ...e as minhas confirmações, com o evento (lembretes, cancelamento e
      // mudança de horário). Quem confirmou continua lendo o cancelado.
      settle(
        "minhas confirmações de evento",
        supabase
          .from("event_rsvps")
          .select(`reminded_day_at, reminded_hour_at, event:events(${EVENT_FIELDS})`)
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .limit(50),
      ),
      settle("cadastros aguardando aprovação", fetchPendingSignups(userId)),
    ]);

  // A pessoa pode ter saído enquanto a busca acontecia
  if (state.userId !== userId) return;

  const patch = { loaded: true, fetchedAt: Date.now() };
  if (seen.ok) patch.seenAt = laterSeenAt(state.seenAt, seen.data?.seen_at || null);
  if (callData.ok) patch.callData = callData.data;
  if (pendingRequests.ok) patch.pendingRequests = pendingRequests.data || [];
  if (acceptedRequests.ok) patch.acceptedRequests = acceptedRequests.data || [];
  if (closedRequests.ok) patch.closedRequests = closedRequests.data || [];
  if (sessionsToApprove.ok) patch.sessionsToApprove = sessionsToApprove.data || [];
  if (decidedSessions.ok) patch.decidedSessions = decidedSessions.data || [];
  if (newEvents.ok) patch.newEvents = newEvents.data || [];
  if (myEventRsvps.ok) patch.myEventRsvps = (myEventRsvps.data || []).filter((r) => r.event);
  if (pendingSignups.ok) patch.pendingSignups = pendingSignups.data || [];
  setState(patch);

  // Convites já trazem os perfis embutidos; o resto precisa buscar
  fetchProfiles([
    ...state.pendingRequests.map((r) => r.sender_id),
    ...state.acceptedRequests.map((r) => r.receiver_id),
    ...state.closedRequests.map((r) => r.receiver_id),
    ...state.sessionsToApprove.map((s) => s.user_id),
    ...state.decidedSessions.map((s) => s.partner_id),
  ]);
};

// Junta vários avisos seguidos (ex.: Realtime + a própria ação) numa busca só
const scheduleRefresh = () => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refreshNotifications, REFRESH_DEBOUNCE_MS);
};

const refreshIfStale = () => {
  if (Date.now() - lastRefreshAt >= MIN_REFRESH_GAP_MS) refreshNotifications();
};

const handleChatEvent = (event) => {
  if (event.type === "invite") scheduleRefresh();
  // Convite novo vira um cartão no chat (kind = 'call_invite')
  else if (event.type === "message" && event.message?.kind === "call_invite") scheduleRefresh();
  // Pedido de conexão novo/aceito/recusado/expirado. DELETE chega de
  // qualquer pedido (só o id): só busca se for um que está na lista
  else if (event.type === "connection") {
    if (event.event !== "DELETE" || state.pendingRequests.some((r) => r.id === event.id)) {
      scheduleRefresh();
    }
  } else if (event.type === "resync") refreshIfStale();
};

// =========================
// API PÚBLICA
// =========================
export const startNotifications = (userId) => {
  if (!userId || state.userId === userId) return;
  resetNotifications();
  setState({ userId });

  unsubscribeChat = onChatEvent(handleChatEvent);
  if (!windowBound) {
    window.addEventListener(NOTIFICATIONS_REFRESH_EVENT, scheduleRefresh);
    windowBound = true;
  }

  refreshNotifications();
};

export const resetNotifications = () => {
  clearTimeout(refreshTimer);
  refreshTimer = null;
  unsubscribeChat?.();
  unsubscribeChat = null;
  lastRefreshAt = 0;
  setState({ userId: null, loaded: false, seenAt: null, fetchedAt: 0, profiles: {}, ...emptyData });
};

// O "visto" só anda para a frente: uma busca que saiu antes de o painel ser
// aberto não pode trazer de volta o valor antigo
const laterSeenAt = (a, b) => {
  if (!a) return b;
  if (!b) return a;
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
};

// Painel aberto: atualiza a lista e marca tudo como visto. A bolinha zera na
// hora (relógio do aparelho); depois vale o horário que o servidor gravou.
export const openNotifications = async () => {
  if (!state.userId) return;
  setState({ seenAt: laterSeenAt(state.seenAt, new Date().toISOString()) });
  refreshIfStale();

  const userId = state.userId;
  try {
    const { data, error } = await supabase.rpc("mark_notifications_seen");
    if (error) throw error;
    if (state.userId === userId && data) setState({ seenAt: laterSeenAt(state.seenAt, data) });
  } catch (err) {
    console.error("Erro ao marcar notificações como vistas:", err);
  }
};

// =========================
// MONTAR A LISTA
// =========================
// Cada item: { key, type, person, time (ms, o que aparece na tela), arrivedAt
// (ms, quando surgiu — decide a bolinha), to, isNews, isNew, extra }
const buildItems = (snapshot, conversations) => {
  const { profiles, callData, fetchedAt } = snapshot;
  const seenAtMs = snapshot.seenAt ? new Date(snapshot.seenAt).getTime() : 0;
  const now = fetchedAt;
  const newsSince = now - NEWS_WINDOW_DAYS * DAY_MS;
  const pending = [];
  const news = [];

  // Sem perfil (ainda carregando ou conta apagada) ou conta de teste: fica de fora
  const visible = (person) => person && person.hub !== TEST_HUB;
  // Sem arrivedAt próprio, o item surgiu no horário que mostra
  const withArrival = (item) => ({ ...item, arrivedAt: item.arrivedAt ?? item.time });
  // Itens de evento não têm pessoa (system: true)
  const addPending = (item) => {
    if (!item.system && !visible(item.person)) return;
    const full = withArrival(item);
    pending.push({ ...full, isNews: false, isNew: full.arrivedAt > seenAtMs });
  };
  const addNews = (item) => {
    if ((item.system || visible(item.person)) && item.time >= newsSince) {
      const full = withArrival(item);
      news.push({ ...full, isNews: true, isNew: full.arrivedAt > seenAtMs });
    }
  };

  // ----- Pedidos de conexão recebidos -----
  // Com o lembrete de 3 dias (reminder_sent_at), o item "surge de novo":
  // acende a bolinha uma vez e muda o texto
  snapshot.pendingRequests.forEach((r) =>
    addPending({
      key: `request-${r.id}`,
      type: r.reminder_sent_at ? "connectionRequestReminder" : "connectionRequest",
      person: profiles[r.sender_id],
      time: new Date(r.created_at).getTime(),
      arrivedAt: r.reminder_sent_at
        ? new Date(r.reminder_sent_at).getTime()
        : new Date(r.created_at).getTime(),
      to: "/partners?tab=connections&requests=received",
      extra: { message: r.message || null },
    }),
  );

  // ----- Mensagens não lidas (um item por conversa) -----
  // Surgiu com a última mensagem: se ela é não lida, é a mais nova delas; se
  // é minha, eu estava na conversa e as dela já foram marcadas como lidas
  conversations
    .filter((c) => c.unread_count > 0)
    .forEach((c) =>
      addPending({
        key: `chat-${c.partner_id}`,
        type: "unreadMessages",
        person: profiles[c.partner_id],
        time: new Date(c.last_created_at).getTime(),
        to: `/messages/${c.partner_id}`,
        extra: { count: c.unread_count },
      }),
    );

  // ----- Sessões aguardando a MINHA aprovação -----
  // sessions não guarda quando o pedido foi feito; created_at é o mais perto
  // (pedido feito depois, numa sessão antiga, não acende a bolinha)
  snapshot.sessionsToApprove.forEach((s) =>
    addPending({
      key: `approve-${s.id}`,
      type: "sessionApproval",
      person: profiles[s.user_id],
      time: new Date(s.created_at).getTime(),
      to: "/sessions",
    }),
  );

  // ----- Calls (mesma regra da seção Calls da página Sessões) -----
  if (callData) {
    const { withOther, received, upcoming, past } = groupCallInvites({
      ...callData,
      userId: snapshot.userId,
      now,
    });

    // Convite com todos os horários já vencidos não espera mais resposta
    received
      .filter((i) => i.proposed_times.some((iso) => new Date(iso).getTime() > now))
      .forEach((i) =>
        addPending({
          key: `invite-${i.id}`,
          type: "callInvite",
          person: i.otherProfile,
          time: new Date(i.created_at).getTime(),
          to: `/messages/${i.sender_id}`,
        }),
      );

    // Call hoje/amanhã entra na lista à meia-noite do dia anterior (é quando
    // passa a ser "amanhã"); continua o mesmo item quando vira "hoje"
    const startOfDayBefore = (iso) => {
      const d = new Date(iso);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - 1);
      return d.getTime();
    };
    const today = toLocalDateString(new Date(now).toISOString());
    const tomorrow = toLocalDateString(new Date(now + DAY_MS).toISOString());
    upcoming
      .filter((i) => i.status === "confirmado")
      .forEach((i) => {
        const day = toLocalDateString(i.chosen_time);
        if (day !== today && day !== tomorrow) return;
        addPending({
          key: `soon-${i.id}`,
          type: "callSoon",
          person: i.otherProfile,
          time: new Date(i.chosen_time).getTime(),
          arrivedAt: startOfDayBefore(i.chosen_time),
          to: "/sessions#calls",
          extra: { start: i.chosen_time, isToday: day === today },
        });
      });

    // Surge quando a call termina
    past.forEach((i) =>
      addPending({
        key: `practiced-${i.id}`,
        type: "didYouPractice",
        person: i.otherProfile,
        time: new Date(i.chosen_time).getTime() + i.duration_minutes * 60_000,
        to: "/sessions#calls",
      }),
    );

    // Novidades: respostas aos convites que EU mandei. updated_at é gravado
    // pelas RPCs ao responder (o link da call não mexe nele).
    withOther
      .filter((i) => i.isSender && (i.status === "confirmado" || i.status === "recusado"))
      .forEach((i) =>
        addNews({
          key: `invite-answer-${i.id}`,
          type: i.status === "confirmado" ? "callAccepted" : "callDeclined",
          person: i.otherProfile,
          time: new Date(i.updated_at).getTime(),
          to: i.status === "confirmado" ? "/sessions#calls" : `/messages/${i.receiver_id}`,
        }),
      );
  }

  // ----- Novidades: meus pedidos aceitos -----
  snapshot.acceptedRequests.forEach((r) =>
    addNews({
      key: `accepted-${r.id}`,
      type: "connectionAccepted",
      person: profiles[r.receiver_id],
      time: new Date(r.accepted_at).getTime(),
      to: "/partners?tab=connections",
    }),
  );

  // ----- Novidades: meus pedidos não aceitos (recusa ou expiração) -----
  // Um texto só para os dois casos — nunca revela se foi bloqueio
  snapshot.closedRequests.forEach((r) =>
    addNews({
      key: `not-available-${r.id}`,
      type: "connectionNotAvailable",
      person: profiles[r.receiver_id],
      time: new Date(r.closed_at).getTime(),
      to: "/partners?tab=explore",
    }),
  );

  // ----- Novidades: decisão sobre as minhas sessões -----
  // Editada depois e aguardando de novo: a decisão antiga não vale mais
  snapshot.decidedSessions
    .filter((s) => s.status !== "pendente_aprovacao" && s.public_decision)
    .forEach((s) =>
      addNews({
        key: `decided-${s.id}`,
        type: s.public_decision === "publica" ? "sessionApproved" : "sessionDeclined",
        person: profiles[s.partner_id],
        time: new Date(s.public_decided_at).getTime(),
        to: s.public_decision === "publica" ? "/comunidade" : "/sessions",
      }),
    );

  // ----- Eventos -----
  const eventEnd = (e) => new Date(e.starts_at).getTime() + e.duration_minutes * 60_000;

  // Novidade: evento publicado (some quando o evento termina). Quem já
  // confirmou também vê — o item só leva para a aba Eventos.
  snapshot.newEvents
    .filter((e) => eventEnd(e) > now)
    .forEach((e) =>
      addNews({
        key: `event-new-${e.id}`,
        type: "eventNew",
        system: true,
        time: new Date(e.published_at).getTime(),
        to: EVENTS_TAB,
        extra: { title: e.title, start: e.starts_at },
      }),
    );

  snapshot.myEventRsvps.forEach((r) => {
    const e = r.event;
    if (e.cancelled_at) {
      addNews({
        key: `event-cancelled-${e.id}`,
        type: "eventCancelled",
        system: true,
        time: new Date(e.cancelled_at).getTime(),
        to: EVENTS_TAB,
        extra: { title: e.title, start: e.starts_at },
      });
      return;
    }
    if (eventEnd(e) <= now) return;

    if (e.rescheduled_at) {
      addNews({
        key: `event-rescheduled-${e.id}-${e.rescheduled_at}`,
        type: "eventRescheduled",
        system: true,
        time: new Date(e.rescheduled_at).getTime(),
        to: EVENTS_TAB,
        extra: { title: e.title, start: e.starts_at },
      });
    }

    // Pendência: lembrete enviado (24 h ou 1 h) — fica até o evento acabar.
    // Surge quando a função event-reminders marcou a coluna.
    const remindedAt = r.reminded_hour_at || r.reminded_day_at;
    if (remindedAt) {
      addPending({
        key: `event-soon-${e.id}`,
        type: "eventSoon",
        system: true,
        time: new Date(e.starts_at).getTime(),
        arrivedAt: new Date(remindedAt).getTime(),
        to: EVENTS_TAB,
        extra: {
          title: e.title,
          start: e.starts_at,
          isToday: toLocalDateString(e.starts_at) === toLocalDateString(new Date(now).toISOString()),
          started: new Date(e.starts_at).getTime() <= now,
        },
      });
    }
  });

  // ----- Cadastros aguardando aprovação (só admins; um item com o total) -----
  // Surge com o cadastro mais recente; some quando não sobra nenhum
  if (snapshot.pendingSignups.length > 0) {
    const newest = Math.max(
      ...snapshot.pendingSignups.map((p) => new Date(p.created_at || 0).getTime()),
    );
    addPending({
      key: "pending-signups",
      type: "pendingSignups",
      system: true,
      time: newest,
      to: "/admin?tab=usuarios",
      extra: { count: snapshot.pendingSignups.length },
    });
  }

  const byTimeDesc = (a, b) => b.time - a.time;
  pending.sort(byTimeDesc);
  news.sort(byTimeDesc);
  return { pending, news };
};

export const useNotifications = () => {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot);
  const { conversations } = useChatSummary();
  const { pending, news } = buildItems(snapshot, conversations);
  const badgeCount = [...pending, ...news].filter((item) => item.isNew).length;

  // Conversas com não lidas cujo perfil ainda não foi buscado
  const missingChatProfiles = conversations
    .filter((c) => c.unread_count > 0 && !(c.partner_id in snapshot.profiles))
    .map((c) => c.partner_id);

  return {
    loaded: snapshot.loaded,
    seenAt: snapshot.seenAt,
    pending,
    news,
    badgeCount,
    missingChatProfiles,
  };
};
