import React from "react";
import { Book, MessageCircle, Globe, Calendar } from "lucide-react";

// =========================
// OS 4 RECURSOS "BALÃO" (PDFs em public/Recursos-PDF/)
// =========================
// Lista única usada pela página Recursos e pela prévia do Início.
// t = useTranslation("dashboard").t
export const getResourceList = (t) => [
  {
    title: t("dashboardPage.resourcesPreview.items.feedback.title"),
    desc: t("dashboardPage.resourcesPreview.items.feedback.desc"),
    icon: <Book size={24} className="icon-blue" />,
    themeClass: "resource-card--light",
    pdfKey: "guia-feedback",
  },
  {
    title: t("dashboardPage.resourcesPreview.items.icebreakers.title"),
    desc: t("dashboardPage.resourcesPreview.items.icebreakers.desc"),
    icon: <MessageCircle size={24} className="icon-purple" />,
    themeClass: "resource-card--navy",
    pdfKey: "quebragelos",
  },
  {
    title: t("dashboardPage.resourcesPreview.items.translationToolkit.title"),
    desc: t("dashboardPage.resourcesPreview.items.translationToolkit.desc"),
    icon: <Globe size={24} className="icon-green" />,
    themeClass: "resource-card--light",
    pdfKey: "traducoes",
  },
  {
    title: t("dashboardPage.resourcesPreview.items.scheduling.title"),
    desc: t("dashboardPage.resourcesPreview.items.scheduling.desc"),
    icon: <Calendar size={24} className="icon-orange" />,
    themeClass: "resource-card--navy",
    pdfKey: "guia-agendamento",
  },
];
