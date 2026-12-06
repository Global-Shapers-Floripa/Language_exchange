// Cards de evento clicáveis (Comunidade › Eventos e lista do Admin):
// Enter (e espaço) abre o modal de detalhes, só se o foco estiver no
// próprio card — não num botão dentro dele.
export const cardKeyHandler = (onOpen) => (e) => {
  if (e.target !== e.currentTarget) return;
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    onOpen();
  }
};
