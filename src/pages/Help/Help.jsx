import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import DashboardLayout from "../../components/layout/DashboardLayout";
import {
  HelpCircle,
  Mail,
  MessageCircle,
  ChevronDown,
  ChevronUp,
  Globe,
  Calendar,
  Video,
  Languages,
  BookOpen,
  Volume2,
  Clock3,
} from "lucide-react";

import "./help.css";

const Help = () => {
  const { t } = useTranslation("dashboard");
  const [activeIndex, setActiveIndex] = useState(null);

  // Perguntas agrupadas por tema; os textos ficam em
  // helpPage.faqGroups.<grupo>.items.<pergunta> (pt/en/es)
  const faqGroups = [
    { id: "start", items: ["howItWorks", "findPartner", "multipleLanguages"] },
    { id: "connections", items: ["whyMessage", "notAccepted", "contacts"] },
    { id: "calls", items: ["scheduleCall", "afterCall", "whoSeesSessions", "editSession"] },
    { id: "account", items: ["phoneNotifications", "inappropriate"] },
  ];

  // Uma pergunta aberta por vez na página toda ("grupo.pergunta")
  const toggleFaq = (index) => {
    setActiveIndex(activeIndex === index ? null : index);
  };

  return (
    <DashboardLayout>
      <div className="help-container">
        <div className="help-header">
          <h2>{t("helpPage.title")}</h2>
          <p>
            {t("helpPage.subtitle")}
          </p>
        </div>

        {/* FAQ */}
        <div className="card card--help help-card">
          <div className="section-title">
            <HelpCircle size={22} />
            <h3>{t("helpPage.faqTitle")}</h3>
          </div>

          {faqGroups.map((group) => (
            <div key={group.id} className="faq-group">
              <h4 className="faq-group-title">
                {t(`helpPage.faqGroups.${group.id}.title`)}
              </h4>
              <div className="faq-list">
                {group.items.map((itemId) => {
                  const key = `${group.id}.${itemId}`;
                  const isOpen = activeIndex === key;
                  const base = `helpPage.faqGroups.${group.id}.items.${itemId}`;
                  return (
                    <div key={key} className={`faq-item ${isOpen ? "active" : ""}`}>
                      <button
                        type="button"
                        className="faq-question"
                        onClick={() => toggleFaq(key)}
                        aria-expanded={isOpen}
                      >
                        <span>{t(`${base}.question`)}</span>
                        {isOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                      </button>

                      {isOpen && (
                        <div className="faq-answer">
                          <p>{t(`${base}.answer`)}</p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>


        {/* CONTATO */}
        <section className="help-contact-section">
          <h3>{t("helpPage.moreHelpTitle")}</h3>

          <p>
            {t("helpPage.moreHelpText")}
          </p>

          <div className="contact-info-card">
            <div className="contact-icon-circle">
              <Mail size={20} />
            </div>
            <div>
              <span>{t("helpPage.supportEmailLabel")}</span>
              <strong>Globalshapersflorianopolis@gmail.com</strong>
            </div>
          </div>

          <a
            href="https://forms.gle/mriY3yBHdPPHzrL2A"
            target="_blank"
            rel="noopener noreferrer"
            className="contact-info-card contact-info-card--link"
          >
            <div className="contact-icon-circle">
              <MessageCircle size={20} />
            </div>
            <div>
              <span>{t("helpPage.ticketFormLabel")}</span>
              <strong>{t("helpPage.ticketFormCta")}</strong>
            </div>
          </a>
        </section>
      </div>
    </DashboardLayout>
  );
};

export default Help;
