import { parseLanguageString } from "../utils/languageLevel";

// =========================
// NORMALIZAR STRING
// =========================
// Só o nome do idioma entra na comparação de match — o nível (CEFR) nunca
// influencia a % de compatibilidade.
const normalizeList = (text) => {
  return parseLanguageString(text)
    .map(({ name }) => name.toLowerCase())
    .filter(Boolean);
};

// =========================
// CALCULAR MATCH
// =========================
export const calculateMatch = (
  currentUser,
  profile,
) => {
  const currentSpeaks = normalizeList(
    currentUser.speaks,
  );

  const currentLearns = normalizeList(
    currentUser.learns,
  );

  const profileSpeaks = normalizeList(
    profile.speaks,
  );

  const profileLearns = normalizeList(
    profile.learns,
  );

  const teachesWhatILearn =
    profileSpeaks.filter((lang) =>
      currentLearns.includes(lang),
    );

  const learnsWhatISpeak =
    profileLearns.filter((lang) =>
      currentSpeaks.includes(lang),
    );

  let percentage = 0;

  // fala idioma que quero aprender
  if (teachesWhatILearn.length > 0) {
    percentage += 50;
  }

  // quer aprender idioma que falo
  if (learnsWhatISpeak.length > 0) {
    percentage += 50;
  }

  // mesmo hub
  if (
    currentUser.hub &&
    profile.hub &&
    currentUser.hub.toLowerCase() ===
      profile.hub.toLowerCase()
  ) {
    percentage += 5;
  }

  percentage = Math.min(
    percentage,
    100,
  );

  let compatibility = "Baixa";

  if (percentage >= 95) {
    compatibility = "Match Perfeito";
  } else if (percentage >= 70) {
    compatibility = "Alta";
  } else if (percentage >= 40) {
    compatibility = "Média";
  }

  return {
    matchScore: percentage,
    compatibility,
    teachesWhatILearn,
    learnsWhatISpeak,
  };
};
