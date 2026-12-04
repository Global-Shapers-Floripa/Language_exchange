import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import DashboardLayout from "../../components/layout/DashboardLayout";
import ProficiencyTestBanner from "../../components/common/ProficiencyTestBanner";
import {
  Book,
  MessageCircle,
  Globe,
  Calendar,
  ExternalLink,
  Download,
  X,
} from "lucide-react";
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
  // no Dashboard). Guarda só a chave; o recurso sai de resourceList abaixo.
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedKey, setSelectedKey] = useState(() => searchParams.get("open"));
  const pdfLang = i18n.resolvedLanguage || i18n.language;

  // Exatamente 4 recursos mapeando para os 4 PDFs da sua pasta — mesmo
  // conteúdo (título/descrição) da prévia em Dashboard.jsx, então reaproveita
  // as chaves de dashboardPage.resourcesPreview.items em vez de duplicar.
  const resourceList = [
    {
      title: t("dashboardPage.resourcesPreview.items.feedback.title"),
      desc: t("dashboardPage.resourcesPreview.items.feedback.desc"),
      icon: <Book size={24} className="icon-blue" />,
      pdfKey: "guia-feedback",
    },
    {
      title: t("dashboardPage.resourcesPreview.items.icebreakers.title"),
      desc: t("dashboardPage.resourcesPreview.items.icebreakers.desc"),
      icon: <MessageCircle size={24} className="icon-purple" />,
      pdfKey: "quebragelos",
    },
    {
      title: t("dashboardPage.resourcesPreview.items.translationToolkit.title"),
      desc: t("dashboardPage.resourcesPreview.items.translationToolkit.desc"),
      icon: <Globe size={24} className="icon-green" />,
      pdfKey: "traducoes",
    },
    {
      title: t("dashboardPage.resourcesPreview.items.scheduling.title"),
      desc: t("dashboardPage.resourcesPreview.items.scheduling.desc"),
      icon: <Calendar size={24} className="icon-orange" />,
      pdfKey: "guia-agendamento",
    },
  ];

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

      <div className="resources-grid">
        {resourceList.map((item, index) => {
          // As variáveis ficam dentro das chaves, ANTES do return
          const colorClasses = [
            "card-orange",
            "card-navy",
            "card-blue",
            "card-yellow",
          ];
          // Alterna a cor baseada no index do loop
          const themeClass = colorClasses[index % colorClasses.length];

          // Agora retornamos o JSX
          return (
            <div
              className={` resource-card ${themeClass}`}
              key={index}
            >
              <div className="resource-icon-wrapper">
                {item.icon}
                <h3>{item.title}</h3>
              </div>
              <p>{item.desc}</p>

              <div className="resource-actions">
                <button
                  className="btn btn-ghost resource-link"
                  onClick={() => setSelectedKey(item.pdfKey)}
                >
                  {t("resourcesPage.accessNow")} <ExternalLink size={14} />
                </button>

               
              </div>
            </div>
          );
        })}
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
            className="resources-modal-overlay"
            onClick={closeResource}
          >
            <div
              className="resources-modal-content"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                className="resources-modal-close"
                onClick={closeResource}
              >
                <X size={24} color="#64748b" />
              </button>

              {/* Header limpo, só com o título */}
              <div className="modal-header-container">
                <div className="modal-header-resource">
                  <div className="modal-icon-wrapper">
                    {selectedResource.icon}
                  </div>
                  <h3>{selectedResource.title}</h3>
                </div>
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
              <div className="resources-modal-footer">
                <a
                  href={pdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="modal-open-action"
                >
                  <ExternalLink size={18} /> {t("resourcesPage.openPdf")}
                </a>
                <a
                  href={pdfUrl}
                  download
                  className="modal-download-action"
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
