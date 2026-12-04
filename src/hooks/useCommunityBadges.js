import { useState, useEffect } from "react";

import { supabase } from "../services/supabaseClient";
import {
  fetchBadgeData,
  evaluateAllBadges,
} from "../services/badgeService";

// Quantas medalhas mostrar de início / a cada "carregar mais" (~6 linhas
// numa tela de notebook). A lista inteira já vem pro cliente numa única
// leva (ver fetchBadges abaixo) — comunidade pequena o suficiente pra não
// precisar de paginação de servidor — então "carregar mais" só revela mais
// itens do array já em memória.
const PAGE_SIZE = 48;

// Mural de conquistas da Comunidade: uma entrada por combinação (pessoa,
// badge conquistado) — se 8 pessoas têm Photo Memory, são 8 entradas, uma
// por pessoa, não uma seção agrupada. Só usa dado PÚBLICO (profiles
// aprovados + as views de badges), nunca sessão privada.
export const useCommunityBadges = () => {
  const [allAchievements, setAllAchievements] = useState([]);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchBadges = async () => {
    try {
      setLoading(true);

      // Contas de teste E2E (hub "E2E-TEST", ver E2E_TEST_DATA_SETUP.sql) não
      // devem aparecer no mural público da comunidade.
      const { data: profiles, error: profilesError } = await supabase
        .from("profiles")
        .select("id, full_name, photo_url")
        .eq("is_approved", true)
        .neq("hub", "E2E-TEST");

      if (profilesError) throw profilesError;

      const profileIds = (profiles || []).map((p) => p.id);
      // Uma busca por view pra todo mundo de uma vez (nenhuma query por
      // pessoa/por badge). View que falhar (ex: ainda não aplicada) só
      // tira os badges dela do mural — ver fetchBadgeData.
      const badgeData = await fetchBadgeData(profileIds);

      const achievements = [];

      (profiles || []).forEach((profile) => {
        evaluateAllBadges(profile.id, badgeData).forEach((badge) => {
          if (badge.achieved) {
            achievements.push({
              profileId: profile.id,
              name: profile.full_name,
              photoUrl: profile.photo_url,
              badgeId: badge.id,
              level: badge.level,
            });
          }
        });
      });

      // Embaralhada, sem critério fixo (ver decisão de produto) — Fisher-Yates.
      for (let i = achievements.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [achievements[i], achievements[j]] = [achievements[j], achievements[i]];
      }

      setAllAchievements(achievements);
      setError(null);
    } catch (err) {
      console.error("Erro ao buscar mural de conquistas:", err);

      setError(err.message);
      setAllAchievements([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const init = async () => {
      await fetchBadges();
    };

    init();
  }, []);

  const loadMore = () => setVisibleCount((prev) => prev + PAGE_SIZE);

  // Quantas pessoas têm cada badge (cada entrada já é uma pessoa + um badge)
  const holderCounts = {};
  allAchievements.forEach(({ badgeId }) => {
    holderCounts[badgeId] = (holderCounts[badgeId] || 0) + 1;
  });

  return {
    achievements: allAchievements.slice(0, visibleCount),
    holderCounts,
    hasMore: visibleCount < allAchievements.length,
    loading,
    error,
    loadMore,
  };
};
