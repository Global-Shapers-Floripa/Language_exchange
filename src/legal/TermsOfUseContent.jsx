import React from "react";
import { useTranslation } from "react-i18next";
import ReactMarkdown from "react-markdown";

import termsOfUsePt from "./terms-of-use.pt.md?raw";
import termsOfUseEn from "./terms-of-use.en.md?raw";
import termsOfUseEs from "./terms-of-use.es.md?raw";

// Texto jurídico dos Termos de Uso — nunca editar/parafrasear estes .md por
// aqui. As versões EN/ES trazem no topo o aviso de que são tradução e de que
// a PT prevalece; a PT não tem esse aviso, de propósito (igual à Política de
// Privacidade, ver PrivacyPolicyContent.jsx).
const TERMS_OF_USE_BY_LANGUAGE = {
  pt: termsOfUsePt,
  en: termsOfUseEn,
  es: termsOfUseEs,
};

// PT é a versão vinculante — cai pra ela se o idioma atual não tiver
// tradução correspondente aqui.
const TermsOfUseContent = () => {
  const { i18n } = useTranslation();
  const content =
    TERMS_OF_USE_BY_LANGUAGE[i18n.resolvedLanguage] ||
    TERMS_OF_USE_BY_LANGUAGE[i18n.language] ||
    TERMS_OF_USE_BY_LANGUAGE.pt;

  return <ReactMarkdown>{content}</ReactMarkdown>;
};

export default TermsOfUseContent;
