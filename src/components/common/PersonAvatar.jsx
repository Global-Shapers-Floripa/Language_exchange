import React, { useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import "./PersonAvatar.css";

// Sem foto própria, cai num avatar DiceBear (estilo "thumbs" — formas
// abstratas com "polegar", nunca parece rosto humano real) usando o id do
// usuário como seed, pra cada pessoa sempre receber o mesmo avatar.
//
// `size` define largura/altura inline (usado onde não há uma classe de CSS
// já cuidando disso); `className` deixa o chamador reaproveitar um estilo
// existente (borda, sombra, tamanho responsivo, etc.).
//
// `clickable` (default true) abre um modal com a foto ampliada ao clicar —
// só quando há `photoUrl` real, nunca no placeholder DiceBear. Único lugar
// que desliga isso é o avatar da sidebar/header (DashboardLayout), porque lá
// o clique já navega para /profile (editar foto).
//
// `fallback="initials"`: sem foto, mostra as iniciais da pessoa sobre um
// degradê marinho em vez do DiceBear. Usado só no card de pessoa
// (ExplorePartnerCard); o resto do site continua com o DiceBear.
const getInitials = (name) => {
  const words = (name || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0][0];
  const last = words.length > 1 ? words[words.length - 1][0] : "";
  return `${first}${last}`.toUpperCase();
};

const PersonAvatar = ({
  photoUrl,
  seed,
  name,
  size,
  className = "",
  clickable = true,
  fallback = "dicebear",
}) => {
  const { t } = useTranslation("dashboard");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const hasPhoto = Boolean(photoUrl);
  const isEnlargeable = hasPhoto && clickable;
  const src =
    photoUrl ||
    `https://api.dicebear.com/9.x/thumbs/svg?seed=${encodeURIComponent(seed || name || "user")}`;

  const handleAvatarClick = (e) => {
    if (!isEnlargeable) return;
    e.stopPropagation();
    setIsModalOpen(true);
  };

  const closeModal = () => setIsModalOpen(false);

  if (!hasPhoto && fallback === "initials") {
    return (
      <div
        role="img"
        aria-label={name || t("personAvatar.defaultAlt")}
        className={`person-avatar-initials${className ? ` ${className}` : ""}`}
        style={size ? { width: size, height: size } : undefined}
      >
        <span aria-hidden="true">{getInitials(name)}</span>
      </div>
    );
  }

  return (
    <>
      <img
        src={src}
        alt={name || t("personAvatar.defaultAlt")}
        className={`person-avatar-img${isEnlargeable ? " person-avatar-img--clickable" : ""}${className ? ` ${className}` : ""}`}
        style={size ? { width: size, height: size } : undefined}
        onClick={handleAvatarClick}
        loading="lazy"
      />

      {/* Portal pra document.body: cards com transform no hover (.card--hoverable,
          .partner-card) viram containing block de descendentes position:fixed,
          o que prendia esse modal dentro dos limites/cantos do card. */}
      {isModalOpen &&
        createPortal(
          <div className="le-modal-overlay person-avatar-modal-overlay" onClick={closeModal}>
            <div
              className="le-modal le-modal--photo person-avatar-modal"
              role="dialog"
              aria-modal="true"
              aria-label={name || t("personAvatar.enlargedAlt")}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="btn btn-ghost btn-ghost--icon le-modal__close"
                onClick={closeModal}
                aria-label={t("personAvatar.closeModal")}
              >
                <X size={18} aria-hidden="true" />
              </button>
              <img
                src={photoUrl}
                alt={name || t("personAvatar.enlargedAlt")}
                className="le-modal__photo person-avatar-modal-img"
                loading="lazy"
              />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};

export default PersonAvatar;
