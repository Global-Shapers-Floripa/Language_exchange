import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import DashboardLayout from "../../components/layout/DashboardLayout";
import ProficiencyTestBanner from "../../components/common/ProficiencyTestBanner";
import {
  Calendar,
  ExternalLink,
  Download,
  X,
} from "lucide-react";
import { getResourceList } from "./resourceList";
import "./recursos.css";
import {
  HelpCircle,
  Mail,
  ChevronDown,
  ChevronUp,
  Video,
  Languages,
  BookOpen,
  Volume2,
  Clock3,
} from "lucide-react";

// Idiomas com PDF disponível em public/Recursos-PDF/<chave>.<idioma>.pdf —
// qualquer outro idioma resolvido pelo i18next cai no pt (ver getPdfUrl).
const PDF_LANGUAGES = ["pt", "en", "es"];

const getPdfUrl = (pdfKey, lang) => {
  const safeLang = PDF_LANGUAGES.includes(lang) ? lang : "pt";
  return `/Recursos-PDF/${pdfKey}.${safeLang}.pdf`;
};

// Celular/tablet não mostra PDF direito dentro de iframe: o Chrome do Android
// deixa o quadro vazio (pdfViewerEnabled = false) e o Safari do iPhone mostra
// só a primeira página, sem rolar. Nesses casos o modal troca o iframe por um
// aviso e os botões "Abrir em nova aba" / "Baixar PDF".
const canEmbedPdf = () => {
  if (typeof navigator === "undefined") return false;
  if (navigator.pdfViewerEnabled === false) return false;
  return !window.matchMedia?.("(pointer: coarse)").matches;
};

const Resources = () => {
  const { t, i18n } = useTranslation("dashboard");
  // ?open=<pdfKey> abre a página já com o recurso aberto (cards da prévia
  // no Início). Guarda só a chave; o recurso sai de resourceList abaixo.
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedKey, setSelectedKey] = useState(() => searchParams.get("open"));
  const pdfLang = i18n.resolvedLanguage || i18n.language;

  // Os 4 recursos (mesma lista da prévia do Início — resourceList.jsx)
  const resourceList = getResourceList(t);

  const selectedResource =
    resourceList.find((item) => item.pdfKey === selectedKey) || null;

  const closeResource = () => {
    setSelectedKey(null);
    if (searchParams.has("open")) {
      const next = new URLSearchParams(searchParams);
      next.delete("open");
      setSearchParams(next, { replace: true });
    }
  };

  // Nomes de ferramentas são marcas/nomes próprios — não traduzidos, só a descrição.
  const tools = [
    {
      name: "Google Meet",
      icon: <Video size={22} />,
      description: t("resourcesPage.tools.googleMeet"),
      link: "https://meet.google.com",
    },
    {
      name: "Google Agenda",
      icon: <Calendar size={22} />,
      description: t("resourcesPage.tools.googleAgenda"),
      link: "https://calendar.google.com",
    },
    {
      name: "DeepL Translator",
      icon: <Languages size={22} />,
      description: t("resourcesPage.tools.deepl"),
      link: "https://www.deepl.com",
    },
    {
      name: "Reverso Context",
      icon: <BookOpen size={22} />,
      description: t("resourcesPage.tools.reverso"),
      link: "https://context.reverso.net",
    },
    {
      name: "YouGlish",
      icon: <Volume2 size={22} />,
      description: t("resourcesPage.tools.youglish"),
      link: "https://youglish.com",
    },
    {
      name: "World Time Buddy",
      icon: <Clock3 size={22} />,
      description: t("resourcesPage.tools.worldTimeBuddy"),
      link: "https://www.worldtimebuddy.com",
    },
  ];

  return (
    <DashboardLayout>
      <div className="resources-header">
        <h2>{t("resourcesPage.title")}</h2>
      </div>

      <ProficiencyTestBanner />

      {/* Balões: todos brancos nesta página, e o balão inteiro é o link
          (um <a> só, sem link dentro de link). O clique abre o mesmo modal
          do PDF de antes; o href ?open= serve para abrir em nova aba/copiar
          o link e é o mesmo formato que o Início usa. */}
      <div className="resources-grid">
        {resourceList.map((item) => (
          <a
            className="resource-card resource-card--light resource-card--link"
            key={item.pdfKey}
            href={`/resources?open=${item.pdfKey}`}
            onClick={(e) => {
              // Ctrl/Cmd/Shift/botão do meio: deixa o navegador abrir em outra aba
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              setSelectedKey(item.pdfKey);
            }}
          >
            <div className="resource-icon-wrapper">
              {item.icon}
              <h3>{item.title}</h3>
            </div>
            <p>{item.desc}</p>

            <span className="resource-actions">
              <span className="resource-link">
                {t("resourcesPage.accessNow")} <ExternalLink size={14} aria-hidden="true" />
              </span>
            </span>
          </a>
        ))}
      </div>

      {/* RECURSOS */}
      <div className="resource-help-card">
          <h2>{t("resourcesPage.recommendedToolsTitle")}</h2>

        <div className="tools-grid">
          {tools.map((tool, index) => (
            <a
              key={index}
              href={tool.link}
              target="_blank"
              rel="noopener noreferrer"
              className="tool-card"
            >
              <div className="tool-header">
                {tool.icon}
                <h4>{tool.name}</h4>
                {/* Abre em nova aba: o ícone avisa */}
                <ExternalLink size={16} className="tool-external-icon" aria-hidden="true" />
              </div>

              <p>{tool.description}</p>
            </a>
          ))}
        </div>
      </div>

      {/* MODAL OVERLAY */}
      {selectedResource && (() => {
        // Recalculado a cada render (não guardado no estado do clique), pra
        // acompanhar a troca de idioma em tempo real com o modal já aberto.
        const pdfUrl = getPdfUrl(selectedResource.pdfKey, pdfLang);
        return (
          <div
            className="le-modal-overlay resources-modal-overlay"
            onClick={closeResource}
          >
            <div
              className="le-modal resources-modal-content"
              role="dialog"
              aria-modal="true"
              aria-labelledby="resources-modal-title"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="btn btn-ghost btn-ghost--icon le-modal__close"
                aria-label={t("common:close")}
                onClick={closeResource}
              >
                <X size={18} aria-hidden="true" />
              </button>

              {/* Header limpo, só com o ícone e o título */}
              <div className="le-modal__header modal-header-resource">
                <div className="modal-icon-wrapper">
                  {selectedResource.icon}
                </div>
                <h2 id="resources-modal-title" className="le-modal__title">
                  {selectedResource.title}
                </h2>
              </div>

              {/* Container do PDF */}
              {canEmbedPdf() ? (
                <div className="modal-body-pdf">
                  <iframe
                    src={`${pdfUrl}#toolbar=0&view=FitH`}
                    title={selectedResource.title}
                    className="pdf-viewer"
                  />
                </div>
              ) : (
                <p className="modal-pdf-no-preview">
                  {t("resourcesPage.pdfNoPreview")}
                </p>
              )}

              {/* Rodapé: abrir em nova aba (saída para quem não vê o PDF
                  no quadro) e baixar */}
              <div className="le-modal__footer resources-modal-footer">
                <a
                  href={pdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary"
                >
                  <ExternalLink size={18} /> {t("resourcesPage.openPdf")}
                </a>
                <a
                  href={pdfUrl}
                  download
                  className="btn btn-primary"
                >
                  <Download size={18} /> {t("resourcesPage.downloadPdf")}
                </a>
              </div>
            </div>
          </div>
        );
      })()}
    </DashboardLayout>
  );
};

export default Resources;
