import { Navigate } from "react-router-dom";
import Landing from "../../pages/Landing";
import { useSessionUserId } from "../../hooks/useSessionUserId";
import { isStandalone } from "../../utils/push";

// =========================
// ROTA "/" (Landing ou, no app instalado, o Início)
// =========================
// O app instalado (PWA) abre em "/" nas instalações antigas (o start_url do
// manifest era "/" e o celular só atualiza isso de tempos em tempos — no
// iPhone, só reinstalando). A Landing não confere sessão, então quem já
// estava logado via a página de divulgação, tocava em "Entrar" e achava que
// tinha sido deslogado. No app instalado: logado vai pro /dashboard.
// No navegador comum a Landing continua aparecendo pra todo mundo.
const StandaloneHome = () => {
  const userId = useSessionUserId();

  // Sessão ainda carregando (lida do localStorage, é rápido)
  if (userId === undefined) return null;

  return userId ? <Navigate to="/dashboard" replace /> : <Landing />;
};

const HomeRoute = () => (isStandalone() ? <StandaloneHome /> : <Landing />);

export default HomeRoute;
