import React, { useEffect, useState } from "react";
import { supabase } from "../../services/supabaseClient";
import PartnerModal from "./PartnerModal";

// Perfil de quem confirmou/participou de um evento: busca a pessoa e o meu
// perfil (o PartnerModal usa speaks/learns dos dois) e abre o mesmo modal de
// perfil do resto do app. personId null = fechado.
const PROFILE_FIELDS = "id, full_name, photo_url, country, description, hub, interests, speaks, learns";

const EventPersonModal = ({ personId, userId, onClose }) => {
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!personId || !userId) return undefined;
    let active = true;
    Promise.all([
      supabase.from("profiles").select(PROFILE_FIELDS).eq("id", personId).maybeSingle(),
      supabase.from("profiles").select("id, full_name, speaks, learns, hub").eq("id", userId).maybeSingle(),
    ])
      .then(([partnerRes, meRes]) => {
        if (!active) return;
        if (partnerRes.error) throw partnerRes.error;
        if (!partnerRes.data) {
          onClose();
          return;
        }
        setData({ partner: partnerRes.data, me: meRes.data || { id: userId } });
      })
      .catch((err) => {
        console.error("Erro ao abrir o perfil:", err);
        if (active) onClose();
      });
    return () => {
      active = false;
    };
  }, [personId, userId, onClose]);

  if (!personId || !data || data.partner.id !== personId) return null;

  return (
    <PartnerModal
      partner={data.partner}
      currentUser={{ id: userId }}
      myProfile={data.me}
      onClose={onClose}
    />
  );
};

export default EventPersonModal;
