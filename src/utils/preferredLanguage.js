import { supabase } from "../services/supabaseClient";
import { SUPPORTED_LANGUAGES } from "../i18n";

// Salva o idioma em profiles.preferred_language (idioma dos e-mails e push)
// se houver alguém logado. O trigger do banco marca preferred_language_set_at
// (migration 20261204120000) — o front não manda a data. Também copia para
// o user_metadata do login (idioma dos e-mails do Supabase Auth).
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

    // Os e-mails do próprio Supabase Auth (confirmar cadastro, redefinir
    // senha) escolhem o idioma por user_metadata.preferred_language — ver
    // supabase/email-templates/. Falha aqui não muda o resultado.
    if (session.user.user_metadata?.preferred_language !== lang) {
      const { error: metadataError } = await supabase.auth.updateUser({
        data: { preferred_language: lang },
      });
      if (metadataError) {
        console.error("Erro ao salvar idioma nos metadados do login:", metadataError);
      }
    }
    return true;
  } catch (err) {
    console.error("Erro ao salvar idioma preferido:", err);
    return false;
  }
};
