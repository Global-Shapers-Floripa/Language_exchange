import { supabase } from "../services/supabaseClient";

// =========================
// ÚLTIMO ACESSO (aba Funil do Admin)
// =========================
// Marca "esteve aqui hoje" em user_last_seen via RPC touch_last_seen()
// (só admin lê a tabela). No máximo 1x por dia por aparelho: a data local
// da última marcação fica no localStorage. O banco ainda ignora chamadas a
// menos de 12 h da anterior. Nunca lança erro nem atrapalha a tela.

const storageKey = (userId) => `lastSeenTouched:${userId}`;

// Trava por aba: várias páginas montam o DashboardLayout e, se a chamada
// falhar, não queremos tentar de novo a cada troca de página
let attemptedFor = null;

const todayKey = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const touchLastSeen = async (userId) => {
  if (!userId || attemptedFor === userId) return;
  attemptedFor = userId;

  try {
    if (localStorage.getItem(storageKey(userId)) === todayKey()) return;
  } catch {
    // localStorage indisponível (modo privado etc.): segue e chama mesmo assim
  }

  try {
    const { error } = await supabase.rpc("touch_last_seen");
    if (error) throw error;
    try {
      localStorage.setItem(storageKey(userId), todayKey());
    } catch {
      // sem localStorage: o limite de 12 h do banco segura
    }
  } catch (err) {
    console.error("Erro ao registrar último acesso:", err);
  }
};
