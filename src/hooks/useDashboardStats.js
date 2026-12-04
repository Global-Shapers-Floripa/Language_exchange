import { useState, useEffect } from "react";

import { supabase } from "../services/supabaseClient";
import { useCountryProgress } from "./useCountryProgress";
import { useSessionUserId } from "./useSessionUserId";

// =========================
// FORMATAR TEMPO PRATICADO
// =========================
const formatPracticedTime = (totalMinutes) => {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  return `${hours}:${String(minutes).padStart(2, "0")}h`;
};

export const useDashboardStats = () => {
  const [connectionsCount, setConnectionsCount] = useState(0);
  const userId = useSessionUserId();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Sessões/duração/países vêm do hook compartilhado — evita duplicar a
  // mesma query "sessions -> profiles!partner_id" usada pelo Mapa de Bandeiras
  const {
    countries: countryProgress,
    sessionsCount,
    totalMinutes,
    loading: loadingCountryProgress,
    error: countryProgressError,
  } = useCountryProgress();

  useEffect(() => {
    // Sessão ainda carregando: continua em "carregando", sem buscar
    if (userId === undefined) return;

    // Deslogado: o DashboardLayout já manda para /login (loading vira
    // false no retorno, abaixo)
    if (userId === null) return;

    const fetchConnectionsCount = async () => {
      try {
        setLoading(true);

        // =========================
        // CONEXÕES ACEITAS (enviadas + recebidas)
        // =========================
        const { data: sentAccepted, error: sentError } = await supabase
          .from("connection_requests")
          .select("id")
          .eq("sender_id", userId)
          .eq("status", "aceito");

        if (sentError) throw sentError;

        const { data: receivedAccepted, error: receivedError } = await supabase
          .from("connection_requests")
          .select("id")
          .eq("receiver_id", userId)
          .eq("status", "aceito");

        if (receivedError) throw receivedError;

        setConnectionsCount(
          (sentAccepted?.length || 0) + (receivedAccepted?.length || 0),
        );

        setError(null);
      } catch (err) {
        console.error("Erro ao buscar estatísticas do dashboard:", err);

        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    fetchConnectionsCount();
  }, [userId]);

  return {
    connectionsCount,
    sessionsCount,
    practicedTimeLabel: formatPracticedTime(totalMinutes),
    countries: countryProgress.map((country) => country.code),
    // Detalhe completo (code, count, people) — reaproveitado pela prévia do
    // Mapa de Bandeiras no Dashboard, sem repetir a query de sessions
    countryProgress,
    loading: (userId === null ? false : loading) || loadingCountryProgress,
    error: error || countryProgressError,
  };
};
