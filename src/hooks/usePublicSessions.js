import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";

import { supabase } from "../services/supabaseClient";
import { formatSessionDate } from "../utils/sessionDate";

import { LANGUAGES } from "../constants/languages";
import { getCachedPublicSessions, setCachedPublicSessions } from "./useCache";

// Feed público: sessões com status = 'publica', visíveis para qualquer
// usuário aprovado — não filtra por user_id/partner_id como useSessions.js.
export const usePublicSessions = () => {
  const { t, i18n } = useTranslation("constants");
  const cachedPublicSessions = getCachedPublicSessions();
  const [publicSessions, setPublicSessions] = useState(cachedPublicSessions || []);

  const [loading, setLoading] = useState(!cachedPublicSessions);

  const [error, setError] = useState(null);

  const fetchPublicSessions = async () => {
    try {
      setLoading(true);

      const { data, error: fetchError } = await supabase
        .from("sessions")
        .select(
          `
            id,
            user_id,
            date,
            duration,
            languages,
            notes,
            session_photo_url,
            partner:profiles!partner_id (
              id,
              full_name,
              hub,
              country,
              photo_url
            )
          `,
        )
        .eq("status", "publica")
        .order("date", { ascending: false });

      if (fetchError) throw fetchError;

      // 'sessions.user_id' referencia auth.users, não profiles — sem FK
      // direta pro PostgREST embutir via 'profiles!user_id' (diferente de
      // 'partner_id', que referencia profiles). Busca os perfis à parte.
      const ownerIds = [...new Set(data.map((s) => s.user_id))];
      const { data: ownerProfiles, error: profilesError } = ownerIds.length
        ? await supabase
            .from("profiles")
            .select("id, full_name, hub, country, photo_url")
            .in("id", ownerIds)
        : { data: [], error: null };

      if (profilesError) throw profilesError;

      const ownerById = new Map((ownerProfiles || []).map((p) => [p.id, p]));

      const formatted = data.map((session) => {
        const languageNames = session.languages
          ?.split(",")
          .map((lang) => {
            const found = LANGUAGES.find((item) => item.code === lang.trim());

            return found ? t(`languages.${found.code}`) : lang;
          })
          .join(", ");

        const ownerProfile = ownerById.get(session.user_id);

        return {
          id: session.id,
          ownerName: ownerProfile?.full_name || "Desconhecido",
          partnerName: session.partner?.full_name || "Desconhecido",
          hub: ownerProfile?.hub || session.partner?.hub || "N/A",
          date: formatSessionDate(session.date, i18n.resolvedLanguage),
          duration: session.duration,
          languages: languageNames || "N/A",
          notes: session.notes || "",
          session_photo_url: session.session_photo_url,

          // Usados pelo SessionCard, que mostra os dois participantes lado a
          // lado (ver useSessions.js, mesmo formato de selfPerson/otherPerson
          // — aqui sem "self" porque quem vê o feed é só espectador).
          owner: {
            id: session.user_id,
            name: ownerProfile?.full_name || "Desconhecido",
            hub: ownerProfile?.hub || "N/A",
            countryCode: ownerProfile?.country || "",
            photoUrl: ownerProfile?.photo_url || null,
          },

          partner: {
            id: session.partner?.id,
            name: session.partner?.full_name || "Desconhecido",
            hub: session.partner?.hub || "N/A",
            countryCode: session.partner?.country || "",
            photoUrl: session.partner?.photo_url || null,
          },
        };
      });

      // Contas de teste E2E (hub "E2E-TEST", ver E2E_TEST_DATA_SETUP.sql) não
      // aparecem no feed — hoje as sessões de teste são privadas, isso é só
      // uma garantia a mais caso alguma vire pública por engano.
      const visible = formatted.filter(
        (session) => session.owner.hub !== "E2E-TEST" && session.partner.hub !== "E2E-TEST",
      );

      setPublicSessions(visible);
      setCachedPublicSessions(visible);
      setError(null);
    } catch (err) {
      console.error("Erro ao buscar feed de sessões públicas:", err);

      setError(err.message);
      setPublicSessions([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Cache ainda válido (ver useCache.js) — usa os dados já em mãos, sem
    // rebuscar sessões + fotos de dono/parceiro só porque a página remontou.
    if (cachedPublicSessions) {
      return;
    }

    const init = async () => {
      await fetchPublicSessions();
    };

    init();
  }, []);

  return {
    publicSessions,
    loading,
    error,
    refetch: fetchPublicSessions,
  };
};
