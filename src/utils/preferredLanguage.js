import { supabase } from "../services/supabaseClient";
import { SUPPORTED_LANGUAGES } from "../i18n";

// Salva o idioma em profiles.preferred_language (idioma dos e-mails e push)
// se houver alguém logado. O trigger do banco marca preferred_language_set_at
// (migration 20261204120000) — o front não manda a data.
// Best-effort: nunca lança erro; devolve true só se a linha foi gravada.
export const savePreferredLanguage = async (lang) => {
  if (!SUPPORTED_LANGUAGES.includes(lang)) return false;

  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const userId = session?.user?.id;
    if (!userId) return false;

    const { data, error } = await supabase
      .from("profiles")
      .update({ preferred_language: lang })
      .eq("id", userId)
      .select("id");

    if (error) throw error;
    // RLS bloqueando em silêncio devolve lista vazia, sem erro
    if (!data || data.length === 0) {
      console.error("Idioma preferido não foi salvo (nenhuma linha atualizada).");
      return false;
    }
    return true;
  } catch (err) {
    console.error("Erro ao salvar idioma preferido:", err);
    return false;
  }
};
