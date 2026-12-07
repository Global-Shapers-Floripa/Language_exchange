import React, { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SendHorizontal } from "lucide-react";
import { CHAT_MAX_LENGTH } from "../../hooks/useChatThread";

// A partir de quantos caracteres o contador aparece
const COUNTER_FROM = 900;

// Desktop (mouse/trackpad): Enter envia e Shift+Enter quebra linha.
// Celular/tablet: Enter quebra linha e quem envia é o botão.
const isDesktopPointer = () => window.matchMedia("(hover: hover) and (pointer: fine)").matches;

// Campo de texto da conversa + botão 📅 "Propor horário" + Enviar.
// onSend(texto) devolve null (deu certo) ou a chave do erro em messages.json.
const ChatComposer = ({ onSend, onProposeTime }) => {
  const { t } = useTranslation("messages");
  const [text, setText] = useState("");
  // Marca interna (e não estado) contra clique duplo: o botão não fica
  // desativado durante o envio — um botão que se desativa com foco tira o
  // foco do campo e fecha o teclado no celular.
  const sendingRef = useRef(false);
  const [errorKey, setErrorKey] = useState(null);
  const textareaRef = useRef(null);

  // Cresce com o texto até o max-height do CSS (~5 linhas). A barra de
  // rolagem só aparece quando o texto passa desse limite. scrollHeight não
  // conta a borda e o campo usa box-sizing: border-box — sem somar a borda,
  // o campo ficava 2px menor que o texto e o navegador mostrava a barra.
  const resize = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const border = el.offsetHeight - el.clientHeight;
    const needed = el.scrollHeight + border;
    const max = parseFloat(window.getComputedStyle(el).maxHeight) || needed;
    el.style.height = `${Math.min(needed, max)}px`;
    el.style.overflowY = needed > max ? "auto" : "hidden";
  };

  const handleChange = (e) => {
    setText(e.target.value);
    setErrorKey(null);
    resize();
  };

  const submit = async () => {
    const trimmed = text.trim();
    if (!trimmed || sendingRef.current) return;
    if (trimmed.length > CHAT_MAX_LENGTH) {
      setErrorKey("maxLength");
      return;
    }

    sendingRef.current = true;
    const result = await onSend(trimmed);
    sendingRef.current = false;

    // Erro (ex.: limite de 20 por minuto): o texto continua no campo
    if (result) {
      setErrorKey(result);
      return;
    }

    setText("");
    // Espera o React limpar o campo antes de medir de novo
    requestAnimationFrame(resize);
    // Por garantia: o campo nunca perde o foco (ver keepFocus), mas se
    // perder, o teclado continua aberto
    textareaRef.current?.focus();
  };

  // O botão Enviar não "rouba" o foco do campo ao ser tocado/clicado — sem
  // isso o teclado do celular fechava e abria de novo a cada mensagem. O
  // clique continua acontecendo normalmente.
  const keepFocus = (e) => e.preventDefault();

  const handleKeyDown = (e) => {
    // isComposing: Enter que confirma um acento/ideograma não envia
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && isDesktopPointer()) {
      e.preventDefault();
      submit();
    }
  };

  const length = text.length;

  return (
    <form
      className="chat-composer"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {errorKey && (
        <p className="chat-composer-error" role="alert">
          {t(errorKey)}
        </p>
      )}

      <div className="chat-composer-row">
        <button
          type="button"
          className="btn btn-secondary chat-propose-btn"
          onClick={onProposeTime}
          title={t("proposeTime")}
          aria-label={t("proposeTime")}
        >
          <span aria-hidden="true">📅</span>
          <span className="chat-propose-label">{t("proposeTime")}</span>
        </button>

        <textarea
          ref={textareaRef}
          className="chat-composer-input"
          rows={1}
          value={text}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          placeholder={t("placeholder")}
          maxLength={CHAT_MAX_LENGTH}
          aria-label={t("placeholder")}
        />

        <button
          type="submit"
          className="btn btn-primary chat-send-btn"
          disabled={!text.trim()}
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
        >
          <SendHorizontal size={18} />
          <span className="chat-send-label">{t("send")}</span>
        </button>
      </div>

      {length >= COUNTER_FROM && (
        <p className={`chat-counter${length >= CHAT_MAX_LENGTH ? " chat-counter--limit" : ""}`}>
          {length >= CHAT_MAX_LENGTH ? t("maxLength") : `${length}/${CHAT_MAX_LENGTH}`}
        </p>
      )}
    </form>
  );
};

export default ChatComposer;
