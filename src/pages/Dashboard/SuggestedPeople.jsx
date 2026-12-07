import React from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Lightbulb } from "lucide-react";
import ExplorePartnerCard from "../../components/common/ExplorePartnerCard";
import { usePartners } from "../../hooks/usePartners";

// =========================
// BLOCO "COMECE UMA CONVERSA ESTA SEMANA" (Início)
// =========================
// As 3 pessoas que mais combinam, tiradas da mesma lista do Explorar
// (usePartners, com o cache de 5 min — nenhuma consulta nova). Ficam de
// fora quem já tem conexão, pedido pendente ou recusado comigo
// (relatedIds, de useHomeData) e quem não combina em nada (0%).
// Ordem: % de match; empate → quem tem foto → quem preencheu "procura agora".
const MAX_PEOPLE = 3;

const hasText = (value) => Boolean(value && String(value).trim());

const byBestMatch = (a, b) =>
  b.matchScore - a.matchScore ||
  Number(hasText(b.photo_url)) - Number(hasText(a.photo_url)) ||
  Number(hasText(b.looking_for)) - Number(hasText(a.looking_for));

const SuggestedPeople = ({ relatedIds, waiting, onOpen }) => {
  const navigate = useNavigate();
  const { t } = useTranslation("dashboard");
  const { partners, loading } = usePartners();

  const isLoading = loading || waiting;

  const people = isLoading
    ? []
    : partners
        .filter((p) => p.matchScore > 0 && !relatedIds.has(p.id))
        .sort(byBestMatch)
        .slice(0, MAX_PEOPLE);

  // Ninguém compatível (ou já conectou com todo mundo): o bloco some
  if (!isLoading && people.length === 0) return null;

  return (
    <section className="home-suggested">
      <div className="home-section-header">
        <div>
          <h3 className="home-section-title">{t("home.suggestions.title")}</h3>
          <p className="home-section-subtitle">{t("home.suggestions.subtitle")}</p>
        </div>
        <Link className="home-link" to="/partners?tab=explore">
          {t("home.suggestions.seeAll")}
        </Link>
      </div>

      <div className="home-suggested-row">
        <div className="home-suggested-cards">
          {isLoading
            ? [1, 2, 3].map((item) => (
                <div key={item} className="home-skeleton home-skeleton--card" />
              ))
            : people.map((partner) => (
                <ExplorePartnerCard
                  key={partner.id}
                  partner={partner}
                  onOpen={() => onOpen(partner)}
                  action={{
                    state: "invite",
                    onClick: () => onOpen(partner, { withRequestForm: true }),
                  }}
                />
              ))}
        </div>

        <aside className="home-tip">
          <p className="home-tip-title">
            <Lightbulb size={16} aria-hidden="true" />
            {t("home.tip.title")}
          </p>
          <p className="home-tip-text">{t("home.tip.text")}</p>
          <button
            type="button"
            className="btn btn-secondary home-tip-btn"
            onClick={() => navigate("/resources")}
          >
            {t("home.tip.button")}
          </button>
        </aside>
      </div>
    </section>
  );
};

export default SuggestedPeople;
