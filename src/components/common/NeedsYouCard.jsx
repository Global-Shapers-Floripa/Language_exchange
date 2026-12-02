import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CalendarClock, Inbox, CheckCircle2 } from "lucide-react";
import { supabase } from "../../services/supabaseClient";
import { useCallInvites } from "../../hooks/useCallInvites";
import { useChatSummary } from "../../hooks/useChatSummary";
import { formatCallDate } from "../../utils/calendar";
import "./NeedsYouCard.css";

// Quadro "O que precisa de você" do topo do Início (Dashboard): próxima call
// confirmada e o que está esperando resposta (convites de call recebidos,
// pedidos de conexão recebidos — ambos só os pendentes — e mensagens não
// lidas do chat).
const NeedsYouCard = () => {
  const { t, i18n } = useTranslation("dashboard");
  const { received, upcoming, loading: callsLoading } = useCallInvites();
  // Ligado pelo DashboardLayout; "loaded" fica true mesmo se a busca falhar
  const { totalUnread, loaded: chatLoaded } = useChatSummary();
  const [pendingRequests, setPendingRequests] = useState(0);
  const [requestsLoading, setRequestsLoading] = useState(true);

  // =========================
  // PEDIDOS DE CONEXÃO RECEBIDOS (só a contagem)
  // =========================
  useEffect(() => {
    const fetchPendingRequests = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;

        // head: true → o banco devolve só o número, sem as linhas
        const { count, error } = await supabase
          .from("connection_requests")
          .select("id", { count: "exact", head: true })
          .eq("receiver_id", user.id)
          .eq("status", "pendente");

        if (error) throw error;
        setPendingRequests(count || 0);
      } catch (err) {
        console.error("Erro ao contar solicitações recebidas:", err);
      } finally {
        setRequestsLoading(false);
      }
    };

    fetchPendingRequests();
  }, []);

  // Sem isso o quadro piscaria "Tudo em dia!" antes dos dados chegarem
  if (callsLoading || requestsLoading || !chatLoaded) return null;

  // upcoming já vem ordenado por horário (confirmadas primeiro); inclui uma
  // call em andamento, que ainda não terminou
  const nextCall = upcoming.find((invite) => invite.status === "confirmado");
  const pendingInvites = received.length;
  const allCaughtUp = pendingInvites === 0 && pendingRequests === 0 && totalUnread === 0;

  return (
    <section className="needs-you-card">
      <h3 className="needs-you-title">{t("dashboardPage.needsYou.title")}</h3>

      <div className="needs-you-grid">
        {/* ========================= */}
        {/* PRÓXIMA CALL */}
        {/* ========================= */}
        <div className="needs-you-block">
          <span className="needs-you-label">
            <CalendarClock size={16} />
            {t("dashboardPage.needsYou.nextCall")}
          </span>
          {nextCall ? (
            <Link to="/sessions#calls" className="needs-you-link">
              {t("dashboardPage.needsYou.nextCallValue", {
                date: formatCallDate(nextCall.chosen_time, i18n.language),
                name: nextCall.otherProfile?.full_name || t("partnerFallbackName"),
              })}
            </Link>
          ) : (
            <p className="needs-you-text">
              {t("dashboardPage.needsYou.noCalls")}{" "}
              <Link to="/partners?tab=connections" className="needs-you-link">
                {t("sidebar.connections")}
              </Link>
            </p>
          )}
        </div>

        {/* ========================= */}
        {/* ESPERANDO SUA RESPOSTA */}
        {/* ========================= */}
        <div className="needs-you-block">
          <span className="needs-you-label">
            <Inbox size={16} />
            {t("dashboardPage.needsYou.waiting")}
          </span>
          {allCaughtUp ? (
            <p className="needs-you-text needs-you-done">
              <CheckCircle2 size={16} />
              {t("dashboardPage.needsYou.allCaughtUp")}
            </p>
          ) : (
            <ul className="needs-you-list">
              {totalUnread > 0 && (
                <li>
                  <Link to="/messages" className="needs-you-link">
                    {t("dashboardPage.needsYou.unreadMessages", { count: totalUnread })}
                  </Link>
                </li>
              )}
              {pendingInvites > 0 && (
                <li>
                  <Link to="/sessions#calls" className="needs-you-link">
                    {t("dashboardPage.needsYou.callInvites", { count: pendingInvites })}
                  </Link>
                </li>
              )}
              {pendingRequests > 0 && (
                <li>
                  <Link
                    to="/partners?tab=connections&requests=received"
                    className="needs-you-link"
                  >
                    {t("dashboardPage.needsYou.connectionRequests", { count: pendingRequests })}
                  </Link>
                </li>
              )}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
};

export default NeedsYouCard;
