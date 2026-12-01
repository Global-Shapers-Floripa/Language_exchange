import React from "react";
import { useTranslation } from "react-i18next";
import { Search, X } from "lucide-react";

// Barra de filtros da aba "Explorar a rede" (Parceiros.jsx). Só exibe e
// avisa mudanças: as opções, as contagens e o filtro em si são calculados
// em Parceiros.jsx, em cima da lista que usePartners já carregou.
// onChange(chave, valor) — chave é "speaks", "country" ou "q" (mesmos nomes
// dos parâmetros da URL); valor vazio remove o filtro.
const ExploreFilters = ({
  shortcuts,
  speaksOptions,
  countryOptions,
  speaks,
  country,
  searchTerm,
  hasActiveFilters,
  onChange,
  onClear,
}) => {
  const { t } = useTranslation("partners");

  return (
    <div className="explore-filters">
      {/* ========================= */}
      {/* ATALHOS: IDIOMAS QUE EU APRENDO */}
      {/* ========================= */}
      {shortcuts.length > 0 && (
        <div className="explore-shortcuts">
          {shortcuts.map((option) => {
            const isActive = speaks === option.value;
            return (
              <button
                key={option.value}
                type="button"
                className={`explore-shortcut ${isActive ? "explore-shortcut--active" : ""}`}
                aria-pressed={isActive}
                onClick={() => onChange("speaks", isActive ? "" : option.value)}
              >
                {t("explore.shortcut", { language: option.label })}
              </button>
            );
          })}
        </div>
      )}

      <div className="explore-filters-row">
        <div className="search-input-wrapper explore-search">
          <Search size={18} className="partners-search-icon" />
          <input
            className="input"
            type="text"
            placeholder={t("page.searchPlaceholder")}
            value={searchTerm}
            onChange={(e) => onChange("q", e.target.value)}
          />
        </div>

        <label className="explore-select">
          <span>{t("explore.speaksLabel")}</span>
          <select value={speaks} onChange={(e) => onChange("speaks", e.target.value)}>
            <option value="">{t("explore.anyLanguage")}</option>
            {speaksOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label} ({option.count})
              </option>
            ))}
          </select>
        </label>

        <label className="explore-select">
          <span>{t("explore.countryLabel")}</span>
          <select value={country} onChange={(e) => onChange("country", e.target.value)}>
            <option value="">{t("explore.anyCountry")}</option>
            {countryOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label} ({option.count})
              </option>
            ))}
          </select>
        </label>

        {hasActiveFilters && (
          <button type="button" className="explore-clear-btn" onClick={onClear}>
            <X size={16} />
            {t("explore.clearFilters")}
          </button>
        )}
      </div>
    </div>
  );
};

export default ExploreFilters;
