import { useCallback, useEffect, useState } from "react";
import { supabase } from "../services/supabaseClient";
import { useSessionUserId } from "./useSessionUserId";
import { requestNotificationsRefresh } from "../utils/notificationEvents";

// =========================
// EVENTOS DA COMUNIDADE (aba Eventos)
// =========================
// Eventos não cancelados (a RLS já esconde os cancelados de quem não é
// admin; o filtro aqui cobre o admin vendo a Comunidade) + quem confirmou,
// com nome e foto. Rascunhos (published_at nulo) só voltam para admin — o
// card mostra a tag "Rascunho · só admins veem". Sem cache de propósito: a
// tabela é pequena e a contagem
// de confirmados precisa estar em dia. Contas de teste (hub E2E-TEST) não
// aparecem nas fotinhas nem na contagem, a não ser a própria pessoa.

const EVENT_FIELDS =
  "id, title, description, starts_at, duration_minutes, languages, meet_url, cover_path, photo_path, created_at, published_at";
const RSVP_FIELDS = "event_id, user_id, created_at, profile:profiles(id, full_name, photo_url, hub)";
const TEST_HUB = "E2E-TEST";

// Busca tudo de uma vez; não mexe em estado (quem chama aplica)
const fetchCommunityEvents = async (userId) => {
  const [{ data: eventRows, error: eventsError }, { data: me }] = await Promise.all([
    supabase
      .from("events")
      .select(EVENT_FIELDS)
      .is("cancelled_at", null)
      .order("starts_at", { ascending: false }),
    supabase.from("profiles").select("id, full_name, photo_url, hub").eq("id", userId).maybeSingle(),
  ]);
  if (eventsError) throw eventsError;

  const ids = (eventRows || []).map((e) => e.id);
  let rsvpRows = [];
  if (ids.length > 0) {
    const { data, error } = await supabase
      .from("event_rsvps")
      .select(RSVP_FIELDS)
      .in("event_id", ids)
      .order("created_at", { ascending: true });
    if (error) throw error;
    rsvpRows = data || [];
  }

  const grouped = {};
  rsvpRows
    .filter((row) => row.user_id === userId || (row.profile && row.profile.hub !== TEST_HUB))
    .forEach((row) => {
      (grouped[row.event_id] ||= []).push(row);
    });

  return { events: eventRows || [], rsvps: grouped, me: me || { id: userId } };
};

export const useEvents = () => {
  const userId = useSessionUserId();
  const [events, setEvents] = useState([]);
  // { [eventId]: [{ user_id, created_at, profile }] }, mais antigo primeiro
  const [rsvps, setRsvps] = useState({});
  const [myProfile, setMyProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // setState só dentro dos callbacks da promessa (regra do React para
  // buscas disparadas por efeito)
  const loadEvents = useCallback(() => {
    if (!userId) return Promise.resolve();
    return fetchCommunityEvents(userId)
      .then((result) => {
        setEvents(result.events);
        setRsvps(result.rsvps);
        setMyProfile(result.me);
        setError(null);
      })
      .catch((err) => {
        console.error("Erro ao carregar eventos:", err);
        setError(err.message || String(err));
      })
      .finally(() => setLoading(false));
  }, [userId]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  // =========================
  // CONFIRMAR / DESFAZER (otimista)
  // =========================
  // A foto da pessoa entra (ou sai) na hora; se o banco recusar, volta como
  // estava e o erro sobe para a tela mostrar o aviso.
  const confirmAttendance = useCallback(
    async (eventId) => {
      if (!userId) return;
      const optimistic = { user_id: userId, created_at: new Date().toISOString(), profile: myProfile };
      setRsvps((prev) => ({
        ...prev,
        [eventId]: [...(prev[eventId] || []).filter((r) => r.user_id !== userId), optimistic],
      }));

      try {
        const { data, error: insertError } = await supabase
          .from("event_rsvps")
          .insert({ event_id: eventId, user_id: userId })
          .select(RSVP_FIELDS);
        // RLS pode bloquear em silêncio (lista vazia, sem erro)
        if (insertError && insertError.code !== "23505") throw insertError;
        if (!insertError && !data?.length) throw new Error("RSVP_BLOCKED");
        if (data?.[0]) {
          setRsvps((prev) => ({
            ...prev,
            [eventId]: (prev[eventId] || []).map((r) => (r.user_id === userId ? data[0] : r)),
          }));
        }
        requestNotificationsRefresh();
      } catch (err) {
        setRsvps((prev) => ({
          ...prev,
          [eventId]: (prev[eventId] || []).filter((r) => r.user_id !== userId),
        }));
        throw err;
      }
    },
    [userId, myProfile],
  );

  const undoAttendance = useCallback(
    async (eventId) => {
      if (!userId) return;
      const previous = rsvps[eventId] || [];
      setRsvps((prev) => ({
        ...prev,
        [eventId]: (prev[eventId] || []).filter((r) => r.user_id !== userId),
      }));

      try {
        const { data, error: deleteError } = await supabase
          .from("event_rsvps")
          .delete()
          .eq("event_id", eventId)
          .eq("user_id", userId)
          .select("event_id");
        if (deleteError) throw deleteError;
        if (!data?.length) throw new Error("RSVP_BLOCKED");
        requestNotificationsRefresh();
      } catch (err) {
        setRsvps((prev) => ({ ...prev, [eventId]: previous }));
        throw err;
      }
    },
    [userId, rsvps],
  );

  return {
    userId,
    events,
    rsvps,
    // Deslogado (userId null): nada para carregar
    loading: userId === null ? false : loading,
    error,
    reload: loadEvents,
    confirmAttendance,
    undoAttendance,
  };
};
