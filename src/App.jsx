import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import HomeRoute from './components/common/HomeRoute';
import Login from './pages/Login/Login';
import SignUp from './pages/Login/SignUp';
import PendingApproval from './pages/Login/PendingApproval';
import ResetPassword from './pages/Login/ResetPassword';
import EmailConfirmed from './pages/Login/EmailConfirmed';

import AdminDashboard from './pages/Admin/Admin';


import Dashboard from './pages/Dashboard/Dashboard';
import Partner from './pages/FindPartners/Parceiros';
import Sessoes from './pages/MySessions/Sessoes';
import Recursos from './pages/Resources/Recursos';
import Profile from './pages/Profile/EditProfile';
// Página "Parceiros" desativada (projeto parado); arquivos mantidos em src/pages/Partners/
// import ProjectPartners from './pages/Partners/ProjectsPartners';
import Help from './pages/Help/Help';
import Comunidade from './pages/Community/Comunidade';
import Messages from './pages/Messages/Messages';
import UpdatePrompt from './components/common/UpdatePrompt';
import NotFoundRedirect from './components/common/NotFoundRedirect';
import PushPromptHost from './components/common/PushPromptModal';
import InstallBannerHost from './components/common/InstallBanner';
import { InstallIosHost } from './components/common/InstallIosModal';
import './App.css';

import { Analytics } from "@vercel/analytics/react"

function App() {
  return (
    <Router>
      <Routes>
        {/* Rota principal: Landing (no app instalado e logado, vai pro Início) */}
        <Route path="/" element={<HomeRoute />} />
        
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<SignUp />} />
        <Route path="/pending-approval" element={<PendingApproval />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/email-confirmed" element={<EmailConfirmed />} />

        <Route path="/admin" element={<AdminDashboard />} />

        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/messages" element={<Messages />} />
        <Route path="/messages/:partnerId" element={<Messages />} />
        <Route path="/partners" element={<Partner />} />
        <Route path="/sessions" element={<Sessoes />} />
        <Route path="/comunidade" element={<Comunidade />} />
        <Route path="/resources" element={<Recursos />} />
        <Route path="/profile" element={<Profile />} />
        {/* Desativada (projeto parado; cai no redirecionamento do "*" abaixo): <Route path="/project-partners" element={<ProjectPartners />} /> */}
        <Route path="/help" element={<Help />} />

        {/* Qualquer outra rota: logado -> /dashboard, deslogado -> / */}
        <Route path="*" element={<NotFoundRedirect />} />
      </Routes>

       <Analytics />
       <UpdatePrompt />
       <PushPromptHost />
       <InstallBannerHost />
       <InstallIosHost />
    </Router>
  );
}

export default App;