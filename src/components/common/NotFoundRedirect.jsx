import { Navigate } from "react-router-dom";
import { useSessionUserId } from "../../hooks/useSessionUserId";

// Rota desconhecida (inclusive /project-partners, desativada): em vez da
// página em branco, manda logado para /dashboard e deslogado para a Landing.
// Conta ainda não aprovada cai em /dashboard e o DashboardLayout já a manda
// para /pending-approval.
const NotFoundRedirect = () => {
  const userId = useSessionUserId();

  // Sessão ainda carregando
  if (userId === undefined) return null;

  return <Navigate to={userId ? "/dashboard" : "/"} replace />;
};

export default NotFoundRedirect;
