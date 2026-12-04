// Avisa o DashboardLayout (saudação "Olá, X!" e foto do cabeçalho) que o
// próprio perfil foi salvo — sem isso o topo só atualizava ao recarregar,
// porque cada página monta o layout e busca o perfil uma vez só.
export const PROFILE_UPDATED_EVENT = "le:profile-updated";

export const notifyProfileUpdated = ({ full_name, photo_url }) => {
  window.dispatchEvent(
    new CustomEvent(PROFILE_UPDATED_EVENT, { detail: { full_name, photo_url } }),
  );
};
