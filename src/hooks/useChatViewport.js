import { useEffect } from "react";

// Conversa aberta no celular (/messages/<id>): a tela fica presa à área
// visível de verdade, como no WhatsApp — cabeçalho sempre em cima, campo de
// texto logo acima do teclado, e só a lista de mensagens rola.
//
// Por que precisa disto: no Chrome do Android (e no Safari do iPhone), o
// teclado encolhe só a área VISÍVEL (visualViewport); a página continua com
// a altura antiga e o navegador a desliza para cima para mostrar o campo —
// o cabeçalho saía pelo topo. Aqui:
// 1. enquanto a conversa está aberta (e só no celular), a meta viewport
//    ganha interactive-widget=resizes-content (o Chrome passa a encolher a
//    página junto com o teclado) e viewport-fit=cover (env(safe-area-*)
//    passa a valer no app instalado); ao sair, volta a original — as outras
//    páginas não mudam;
// 2. como garantia (iPhone ignora o item 1), --chat-vv-height e
//    --chat-vv-top recebem a altura e a posição da área visível, usadas
//    pela regra .dashboard-root--chat-open em components/layout/styles.css;
// 3. html.chat-keyboard-open indica teclado aberto (para não somar o
//    respiro da barra de gestos em cima do teclado).

const MOBILE_QUERY = "(max-width: 900px)";
const CHAT_VIEWPORT_EXTRA = "interactive-widget=resizes-content, viewport-fit=cover";
// Diferença de altura (px) a partir da qual consideramos o teclado aberto
const KEYBOARD_THRESHOLD = 120;

export const useChatViewport = (active) => {
  useEffect(() => {
    if (!active) return undefined;

    const root = document.documentElement;
    const meta = document.querySelector('meta[name="viewport"]');
    const originalContent = meta?.getAttribute("content") || "";
    const mobileQuery = window.matchMedia(MOBILE_QUERY);
    const viewport = window.visualViewport;
    // Altura da tela sem teclado (a maior vista desde que a conversa abriu)
    let fullHeight = window.innerHeight;

    const applyMeta = () => {
      if (!meta) return;
      meta.setAttribute(
        "content",
        mobileQuery.matches ? `${originalContent}, ${CHAT_VIEWPORT_EXTRA}` : originalContent,
      );
    };

    const updateViewport = () => {
      if (!viewport) return;
      fullHeight = Math.max(fullHeight, window.innerHeight, viewport.height);
      root.style.setProperty("--chat-vv-height", `${viewport.height}px`);
      root.style.setProperty("--chat-vv-top", `${viewport.offsetTop}px`);
      root.classList.toggle("chat-keyboard-open", fullHeight - viewport.height > KEYBOARD_THRESHOLD);
    };

    applyMeta();
    updateViewport();

    viewport?.addEventListener("resize", updateViewport);
    viewport?.addEventListener("scroll", updateViewport);
    mobileQuery.addEventListener("change", applyMeta);

    return () => {
      viewport?.removeEventListener("resize", updateViewport);
      viewport?.removeEventListener("scroll", updateViewport);
      mobileQuery.removeEventListener("change", applyMeta);
      if (meta) meta.setAttribute("content", originalContent);
      root.style.removeProperty("--chat-vv-height");
      root.style.removeProperty("--chat-vv-top");
      root.classList.remove("chat-keyboard-open");
    };
  }, [active]);
};
