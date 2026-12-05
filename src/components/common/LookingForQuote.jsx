import React from "react";
import "./LookingForQuote.css";

// Quadrinho laranja-claro com aspa do "o que você procura agora"
// (profiles.looking_for). No card do Explorar fica em 2 linhas com
// reticências (clamp); no modal de perfil aparece inteiro. Também mostra a
// mensagem de um pedido recebido no modal (clamp={3}: até 3 linhas).
const LookingForQuote = ({ text, clamp = false }) => (
  <div
    className={`looking-for-quote${clamp ? " looking-for-quote--clamp" : ""}`}
    style={typeof clamp === "number" ? { "--looking-for-lines": clamp } : undefined}
  >
    <span className="looking-for-quote-mark" aria-hidden="true">“</span>
    <p className="looking-for-quote-text">{text}</p>
  </div>
);

export default LookingForQuote;
