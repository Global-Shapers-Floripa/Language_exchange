import { useEffect, useState } from "react";

import { supabase } from "../services/supabaseClient";

// =========================
// ID DO USUÁRIO DA SESSÃO (espera a sessão carregar)
// =========================
// undefined = sessão ainda carregando; null = deslogado; string = id.
// Usa o evento INITIAL_SESSION do onAuthStateChange, que só dispara depois
// que o supabase-js terminou de ler a sessão — assim quem usa este hook não
// busca dados cedo demais (antes isso gerava "Usuário não autenticado" no
// console do Dashboard). Lê a sessão local, sem chamar getUser() na rede; a
// RLS continua conferindo o usuário em cada query.
export const useSessionUserId = () => {
  const [userId, setUserId] = useState(undefined);

  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      // Só atualiza estado aqui — chamar outros métodos do supabase dentro
      // deste callback pode travar (ver docs do onAuthStateChange)
      setUserId(session?.user?.id ?? null);
    });

    return () => subscription.unsubscribe();
  }, []);

  return userId;
};
