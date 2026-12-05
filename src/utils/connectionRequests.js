import { supabase } from "../services/supabaseClient";
import { requestNotificationsRefresh } from "./notificationEvents";

// =========================
// AVISO DE CONEXÃO ACEITA (best-effort)
// =========================
// E-mail + push para quem tinha enviado o pedido (e também para mim, no
// match mútuo). A conexão já foi aceita no banco, então uma falha aqui só
// é logada. A Edge Function confere que a linha está 'aceito' e que eu
// sou o receiver, e não avisa duas vezes.
export const notifyConnectionAccepted = (requestId, mutual) => {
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
// ACEITAR PEDIDO RECEBIDO
// =========================
// Usado pelo PartnerModal (modo revisão) e pelo card de pedido do Início.
// O trigger connection_request_message_to_chat põe a mensagem do pedido
// como 1ª do chat. Devolve a linha atualizada; lança erro se não deu (RLS
// barrando em silêncio volta sem linha, por isso o .select()).
export const acceptConnectionRequest = async (requestId) => {
  const { data: updated, error } = await supabase
    .from("connection_requests")
    .update({ status: "aceito" })
    .eq("id", requestId)
    .select()
    .single();

  if (error) throw error;
  if (!updated) {
    throw new Error("Não foi possível aceitar a solicitação (permissão negada).");
  }

  notifyConnectionAccepted(updated.id, false);
  return updated;
};
