import { useEffect, useState } from "react";

// =========================
// MEDIA QUERY (CSS) NO REACT
// =========================
// Devolve true enquanto a media query bate — e atualiza ao girar o celular
// ou redimensionar a janela. Usado onde o CSS sozinho não basta (ex.: no
// Admin, trocar a tabela de usuários por cards em vez de renderizar os dois).
export const useMediaQuery = (query) => {
  const [matches, setMatches] = useState(
    () => typeof window !== "undefined" && window.matchMedia(query).matches,
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia(query);
    const handleChange = (e) => setMatches(e.matches);
    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, [query]);

  return matches;
};

// Mesmo corte do CSS do Admin (admin.css / admin-events.css)
export const ADMIN_MOBILE_QUERY = "(max-width: 768px)";
