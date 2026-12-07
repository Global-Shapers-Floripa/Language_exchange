import React from "react";
import { useTranslation } from "react-i18next";
import { Search, X, ChevronDown } from "lucide-react";

// Barra de filtros da aba "Explorar a rede" (Parceiros.jsx). Só exibe e
// avisa mudanças: as opções, as contagens e o filtro em si são calculados
// em Parceiros.jsx, em cima da lista que usePartners já carregou.
// - "Fala" aceita vários idiomas (selectedSpeaks), vindos dos atalhos ou do
//   seletor "Adicionar idioma"; onSpeaksChange recebe a lista nova de codes.
// - onChange(chave, valor) — chave "country" ou "q" (mesmos nomes dos
//   parâmetros da URL); valor vazio remove o filtro.
const ExploreFilters = ({
  shortcuts,
  speaksOptions,
  countryOptions,
  selectedSpeaks,
  country,
  searchTerm,
  hasActiveFilters,
  onSpeaksChange,
  onChange,
  onClear,
}) => {
  const { t } = useTranslation("partners");

  const selectedKeys = selectedSpeaks.map((option) => option.value);
  const isSelected = (key) => selectedKeys.includes(key);

  const toggleSpeaks = (key) =>
    onSpeaksChange(
      isSelected(key) ? selectedKeys.filter((k) => k !== key) : [...selectedKeys, key],
    );

  // Idiomas escolhidos pelo seletor (os que vieram de atalho já aparecem
  // como atalho ativo — não repete como chip)
  const shortcutKeys = shortcuts.map((option) => option.value);
  const chips = selectedSpeaks.filter((option) => !shortcutKeys.includes(option.value));

  return (
    <div className="explore-filters">
      {shortcuts.length > 0 && <p className="explore-hint">{t("explore.shortcutsHint")}</p>}

      {/* Uma linha só no desktop: atalhos, busca, seletores e limpar. Se não
          couber, quebra nessa mesma ordem. */}
      <div className="explore-filters-row">
        {/* ATALHOS: IDIOMAS QUE EU APRENDO */}
        {shortcuts.length > 0 && (
          <div className="explore-shortcuts">
            {shortcuts.map((option) => {
              const isActive = isSelected(option.value);
              return (
                <button
                  key={option.value}
                  type="button"
                  className={`explore-shortcut ${isActive ? "explore-shortcut--active" : ""}`}
                  aria-pressed={isActive}
                  onClick={() => toggleSpeaks(option.value)}
                >
                  {t("explore.shortcut", { language: option.label })}
                </button>
              );
            })}
          </div>
        )}

        <div className="search-input-wrapper explore-search">
          <Search size={16} className="partners-search-icon" />
          <input
            className="input"
            type="text"
            placeholder={t("page.searchPlaceholder")}
            value={searchTerm}
            onChange={(e) => onChange("q", e.target.value)}
          />
        </div>

        {/* Seletor sempre volta pro "Adicionar idioma": cada escolha vira chip */}
        <div className="select-wrap explore-select-wrap">
        <select
          className="input explore-select"
          aria-label={t("explore.speaksLabel")}
          value=""
          onChange={(e) => e.target.value && toggleSpeaks(e.target.value)}
        >
          <option value="">{t("explore.addLanguage")}</option>
          {speaksOptions
            .filter((option) => !isSelected(option.value))
            .map((option) => (
              <option key={option.value} value={option.value}>
                {option.label} ({option.count})
              </option>
            ))}
        </select>
          <ChevronDown size={16} className="select-wrap__arrow" aria-hidden="true" />
        </div>

        <div className="select-wrap explore-select-wrap">
        <select
          className="input explore-select"
          aria-label={t("explore.countryLabel")}
          value={country}
          onChange={(e) => onChange("country", e.target.value)}
        >
          <option value="">{t("explore.anyCountry")}</option>
          {countryOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label} ({option.count})
            </option>
          ))}
        </select>
          <ChevronDown size={16} className="select-wrap__arrow" aria-hidden="true" />
        </div>

        {hasActiveFilters && (
          <button type="button" className="explore-clear-btn" onClick={onClear}>
            <X size={14} />
            {t("explore.clearFilters")}
          </button>
        )}
      </div>

      {/* Linha de baixo, só quando houver: chips + aviso "todos os idiomas" */}
      {(chips.length > 0 || selectedKeys.length >= 2) && (
        <div className="explore-filters-extra">
          {/* Idiomas adicionados pelo seletor, removíveis */}
          {chips.length > 0 && (
            <div className="explore-chips">
              {chips.map((option) => (
                <span key={option.value} className="explore-chip">
                  {t("explore.shortcut", { language: option.label })}
                  <button
                    type="button"
                    className="explore-chip-remove"
                    onClick={() => toggleSpeaks(option.value)}
                    aria-label={t("explore.removeLanguage", { language: option.label })}
                    title={t("explore.removeLanguage", { language: option.label })}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
        </div>
      )}

      {selectedKeys.length >= 2 && (
        <p className="explore-hint">{t("explore.allLanguagesNote")}</p>
      )}
        </div>
      )}
    </div>
  );
};

export default ExploreFilters;
