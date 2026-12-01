import React from "react";
import { useTranslation } from "react-i18next";
import { MessageCircle, Mail } from "lucide-react";
import { getLanguageCodeByName } from "../../constants/languages";
import { parseLanguageString } from "../../utils/languageLevel";
import { toWhatsAppNumber } from "../../utils/whatsapp";
import "./FirstContactActions.css";

const firstName = (fullName) => (fullName || "").trim().split(" ")[0];

// Primeiro idioma de `fromList` que também aparece em `toList` (compara pelo
// nome em português salvo no perfil, ignorando o nível CEFR).
const firstOverlap = (fromList, toList) => {
  const names = new Set(toList.map((item) => item.name));
  return fromList.find((item) => names.has(item.name))?.name || null;
};

// Botões "Mandar oi" do PartnerModal (conexão aceita): abrem WhatsApp/e-mail
// com uma mensagem pronta no idioma atual da interface de quem envia.
const FirstContactActions = ({ partner, myProfile, contactInfo }) => {
  const { t } = useTranslation("partners");
  const { t: tc } = useTranslation("constants");

  // =========================
  // MONTAR MENSAGEM
  // =========================
  const translateLanguage = (name) => {
    const code = getLanguageCodeByName(name);
    return code ? tc(`languages.${code}`) : name;
  };

  const theirLanguage = firstOverlap(
    parseLanguageString(partner.speaks),
    parseLanguageString(myProfile?.learns),
  );
  const myLanguage = firstOverlap(
    parseLanguageString(myProfile?.speaks),
    parseLanguageString(partner.learns),
  );

  const names = {
    name: firstName(partner.full_name),
    myName: firstName(myProfile?.full_name),
  };

  const message =
    theirLanguage && myLanguage
      ? t("firstContact.message", {
          ...names,
          theirLanguage: translateLanguage(theirLanguage),
          myLanguage: translateLanguage(myLanguage),
        })
      : t("firstContact.messageNoLanguages", names);

  // =========================
  // LINKS
  // =========================
  // O texto já vai em UTF-8 correto pelo encodeURIComponent, mas o
  // redirecionamento wa.me → WhatsApp Web troca alguns emojis por "�". Por
  // isso o emoji sai só da versão do WhatsApp (vira um ponto final); o
  // e-mail continua com ele.
  const whatsappMessage = message.replace(/\s*\p{Extended_Pictographic}️?/gu, ".");
  const whatsappNumber = toWhatsAppNumber(contactInfo?.phone);
  const whatsappUrl = whatsappNumber
    ? `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(whatsappMessage)}`
    : null;

  const email = contactInfo?.email?.trim();
  const mailtoUrl = email
    ? `mailto:${email}?subject=${encodeURIComponent(t("firstContact.emailSubject"))}&body=${encodeURIComponent(message)}`
    : null;

  if (!whatsappUrl && !mailtoUrl) return null;

  return (
    <div className="first-contact">
      <p className="first-contact-hint">{t("firstContact.hint")}</p>
      <div className="first-contact-buttons">
        {whatsappUrl && (
          <a
            className="btn first-contact-btn first-contact-btn--whatsapp"
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle size={18} />
            {t("firstContact.whatsappButton")}
          </a>
        )}
        {mailtoUrl && (
          <a className="btn first-contact-btn first-contact-btn--email" href={mailtoUrl}>
            <Mail size={18} />
            {t("firstContact.emailButton")}
          </a>
        )}
      </div>
    </div>
  );
};

export default FirstContactActions;
