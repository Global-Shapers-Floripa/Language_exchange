import React, { useEffect, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Home,
  Users,
  User,
  Calendar,
  BookOpen,
  LogOut,
  UserStar,
  HelpCircle,
  ArrowUpRight,
  Globe2,
  MessageCircle,
} from "lucide-react";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { supabase } from "../../services/supabaseClient";
import { clearListCaches } from "../../hooks/useCache";
import { startChat, useChatSummary } from "../../hooks/useChatSummary";
import { startNotifications } from "../../hooks/useNotifications";
import PersonAvatar from "../common/PersonAvatar";
import LanguageSwitcher from "../common/LanguageSwitcher";
import NotificationBell from "../common/NotificationBell";
import InstallAppButton from "../common/InstallAppButton";
import { disablePushOnThisDevice } from "../../utils/push";
import { markLoggedAreaReady } from "../../utils/installInvite";
import { savePreferredLanguage } from "../../utils/preferredLanguage";
import { saveTimezoneIfMissing } from "../../utils/profileTimezone";
import { touchLastSeen } from "../../utils/lastSeen";
import { PROFILE_UPDATED_EVENT } from "../../utils/profileEvents";
import logoLE from "../../assets/logo-azul-claro.png";
import BannerSidebar from "../../assets/banner-sidebar.png";
import "./styles.css";

// Fora do componente: cada página monta o próprio DashboardLayout, então a
// trava precisa sobreviver à troca de página (ver "CARREGAR PERFIL" abaixo)
let languageSyncedFor = null;

// fillHeight: o conteúdo ocupa a altura toda do card branco e rola por
// dentro (página Mensagens), em vez de o card inteiro rolar.
// chatOpen: conversa aberta no celular — esconde a barra de menu de baixo e
// o cabeçalho (a conversa tem o próprio botão Voltar).
const DashboardLayout = ({ children, fillHeight = false, chatOpen = false }) => {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation("dashboard");
  const { totalUnread } = useChatSummary();

  const [userData, setUserData] = useState({
    id: null,
    name: "Carregando...",
    hub: "SHAPER",
    photo_url: "",
    is_admin: false,
  });

  // =========================
  // CARREGAR PERFIL
  // =========================
  useEffect(() => {
    const getUserProfile = async () => {
      try {
        const {
          data: { user },
          error: userError,
        } = await supabase.auth.getUser();

        // Falha de rede (celular acordando, sinal fraco ao abrir o app): a
        // sessão continua salva, então não manda pro login — só não carrega
        // o topo agora. Login de verdade só quando não há sessão válida.
        if (!user && isAuthRetryableFetchError(userError)) {
          console.error("Sem conexão ao conferir a sessão:", userError);
          return;
        }

        if (!user) {
          navigate("/login", { replace: true });
          return;
        }

        const { data, error } = await supabase
          .from("profiles")
          .select(
            "full_name, hub, photo_url, is_admin, is_approved, preferred_language_set_at, timezone",
          )
          .eq("id", user.id)
          .single();

        if (error) {
          console.error(error);
          return;
        }

        if (data && data.is_approved !== true) {
          navigate("/pending-approval", { replace: true });
          return;
        }

        if (data) {
          // Resumo do chat + Realtime (não faz nada se já está ligado)
          startChat(user.id);
          // Sininho (idem; reaproveita o canal do chat)
          startNotifications(user.id);
          // Último acesso (aba Funil do Admin): 1x por dia por aparelho
          touchLastSeen(user.id);
          // Libera a faixa "Instale o app" (InstallBanner, em App.jsx)
          markLoggedAreaReady();

          // Nunca escolheu idioma (conta antiga): salva o da tela, uma vez.
          // Depois disso o banco marca preferred_language_set_at e isto não
          // roda mais; a trava evita repetir enquanto várias páginas montam.
          if (!data.preferred_language_set_at && languageSyncedFor !== user.id) {
            languageSyncedFor = user.id;
            savePreferredLanguage(i18n.resolvedLanguage || i18n.language);
          }

          // Sem fuso no perfil: grava o do aparelho, uma vez (depois quem
          // manda é a escolha da pessoa em Editar perfil)
          if (!data.timezone) {
            saveTimezoneIfMissing(user.id);
          }

          setUserData({
            id: user.id,
            name: data.full_name || t("defaultUserName"),
            hub: data.hub || "SHAPER",
            photo_url: data.photo_url || "",
            is_admin: data.is_admin === true,
          });
        }
      } catch (err) {
        console.error("Erro ao carregar usuário:", err);
      }
    };

    getUserProfile();
  }, [navigate, t, i18n]);

  // =========================
  // PERFIL SALVO EM /profile (atualiza nome e foto do topo na hora)
  // =========================
  useEffect(() => {
    const handleProfileUpdated = (e) => {
      const { full_name, photo_url } = e.detail || {};
      setUserData((prev) => ({
        ...prev,
        name: full_name || t("defaultUserName"),
        photo_url: photo_url || "",
      }));
    };

    window.addEventListener(PROFILE_UPDATED_EVENT, handleProfileUpdated);
    return () =>
      window.removeEventListener(PROFILE_UPDATED_EVENT, handleProfileUpdated);
  }, [t]);

  // =========================
  // LOGOUT
  // =========================
  const handleLogout = async () => {
    clearListCaches();
    // Antes do signOut: a RLS só deixa apagar a própria inscrição logado.
    // Assim outra pessoa que entrar neste navegador não recebe avisos desta.
    await disablePushOnThisDevice();
    await supabase.auth.signOut();
    navigate("/");
  };

  // =========================
  // FOTO & NOME
  // =========================
  const firstName =
    userData.name !== "Carregando..."
      ? userData.name.split(" ")[0]
      : t("defaultUserName");

  return (
    <div className={`dashboard-root${chatOpen ? " dashboard-root--chat-open" : ""}`}>
      <div className="dashboard-container">
        {/* SIDEBAR */}
        <aside className="sidebar">
          <div className="sidebar-logo">
            <img src={logoLE} alt="Logo Language Exchange" />
            <p>
              <span className="text-cream">LANGUAGE</span>
              <br />
              EXCHANGE
            </p>
          </div>

          <nav className="sidebar-nav">
            <NavLink
              to="/dashboard"
              className={({ isActive }) =>
                isActive ? "nav-item active" : "nav-item"
              }
            >
              <div className="icon-wrapper">
                <Home size={18} />
              </div>
              {t("sidebar.home")}
            </NavLink>

            <NavLink
              to="/partners"
              className={({ isActive }) =>
                isActive ? "nav-item active" : "nav-item"
              }
            >
              <div className="icon-wrapper">
                <Users size={18} />
              </div>
              {t("sidebar.connections")}
            </NavLink>

            <NavLink
              to="/messages"
              className={({ isActive }) =>
                isActive ? "nav-item active" : "nav-item"
              }
            >
              <div className="icon-wrapper">
                <MessageCircle size={18} />
                {totalUnread > 0 && (
                  <span className="nav-badge">
                    {totalUnread > 99 ? "99+" : totalUnread}
                  </span>
                )}
              </div>
              {t("sidebar.messages")}
            </NavLink>

            <NavLink
              to="/sessions"
              className={({ isActive }) =>
                isActive ? "nav-item active" : "nav-item"
              }
            >
              <div className="icon-wrapper">
                <Calendar size={18} />
              </div>
              {t("sidebar.sessions")}
            </NavLink>

            <NavLink
              to="/comunidade"
              className={({ isActive }) =>
                isActive ? "nav-item active" : "nav-item"
              }
            >
              <div className="icon-wrapper">
                <Globe2 size={18} />
              </div>
              {t("sidebar.community")}
            </NavLink>

            <NavLink
              to="/resources"
              className={({ isActive }) =>
                isActive ? "nav-item active" : "nav-item"
              }
            >
              <div className="icon-wrapper">
                <BookOpen size={18} />
              </div>
              {t("sidebar.resources")}
            </NavLink>

            {/* Aba "Parceiros" (/project-partners) desativada: projeto parado.
                Os arquivos da página continuam em src/pages/Partners/.
            <NavLink
              to="/project-partners"
              className={({ isActive }) =>
                isActive ? "nav-item active" : "nav-item"
              }
            >
              <div className="icon-wrapper">
                <Handshake size={18} />
              </div>
              t("sidebar.projectPartners")
            </NavLink>
            */}

            <NavLink
              to="/profile"
              className={({ isActive }) =>
                isActive ? "nav-item active" : "nav-item"
              }
            >
              <div className="icon-wrapper">
                <User size={18} />
              </div>
              {t("sidebar.profile")}
            </NavLink>

            {userData.is_admin && (
              <NavLink
                to="/admin"
                className={({ isActive }) =>
                  isActive ? "nav-item active" : "nav-item"
                }
              >
                <div className="icon-wrapper">
                  <UserStar size={18} />
                </div>
                {t("sidebar.admin")}
              </NavLink>
            )}

            {/* Duplicam Instalar/Ajuda/Sair de .sidebar-bottom — só aparecem no
                mobile/tablet (ver .nav-item-mobile-extra em styles.css),
                já que ali o .sidebar-bottom fica escondido */}
            <InstallAppButton
              className="nav-item nav-item-mobile-extra"
              iconSize={20}
              wrapIcon
            />

            <NavLink
              to="/help"
              className={({ isActive }) =>
                isActive
                  ? "nav-item nav-item-mobile-extra active"
                  : "nav-item nav-item-mobile-extra"
              }
            >
              <div className="icon-wrapper">
                <HelpCircle size={20} />
              </div>
              {t("sidebar.help")}
            </NavLink>

            <button
              type="button"
              className="nav-item nav-item-mobile-extra"
              onClick={handleLogout}
            >
              <div className="icon-wrapper">
                <LogOut size={20} />
              </div>
              {t("sidebar.logout")}
            </button>
          </nav>

          {/* SIDEBAR BOTTOM (Banner + Links) */}
          <div className="sidebar-bottom">
            {/* Só aparece com o app não instalado (ver InstallAppButton) */}
            <InstallAppButton className="btn btn-ghost btn-footer sidebar-install-btn" />

            <a
              href="https://www.globalshapersflorianopolis.com.br/"
              target="_blank"
              rel="noopener noreferrer"
              className="sidebar-banner"
              style={{ "--banner-img": `url(${BannerSidebar})` }} // Passando a imagem para a variável CSS
            >
              <span className="btn btn-ghost--icon banner-btn">
                <ArrowUpRight size={18} />
              </span>
              <p>{t("sidebar.banner")}</p>
            </a>

            <div className="sidebar-footer-links">
              <button
                className="btn btn-ghost btn-footer"
                onClick={handleLogout}
              >
                <LogOut size={18} />
                {t("sidebar.logout")}
              </button>
              <NavLink to="/help" className="btn btn-ghost btn-footer">
                <HelpCircle size={18} />
                {t("sidebar.help")}
              </NavLink>
            </div>
          </div>
        </aside>

        {/* CONTEÚDO PRINCIPAL (Cartão Branco) */}
        <main className={`main-content${fillHeight ? " main-content--fill" : ""}`}>
          <header className="top-header">
            <h1 className="greeting-text">
              <span>{t("header.greetingPrefix")}</span> {firstName}!
            </h1>

            <div className="header-actions">
              <LanguageSwitcher />

              {/* Sininho: só depois de saber quem está logado (e aprovado) */}
              {userData.id && <NotificationBell />}

              <div
                className="user-profile clickable-profile"
                onClick={() => navigate("/profile")}
              >
                <div className="avatar-wrapper">
                  <PersonAvatar
                    photoUrl={userData.photo_url}
                    seed={userData.id}
                    name={userData.name}
                    className="avatar"
                    clickable={false}
                  />
                  <div className="avatar-edit-overlay">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={2}
                      stroke="currentColor"
                      className="edit-icon"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M16.862 4.487a2.25 2.25 0 113.182 3.182L7.5 20.213 3 21l.787-4.5 13.075-12.013z"
                      />
                    </svg>
                    <span>{t("header.editPhoto")}</span>
                  </div>
                </div>
              </div>
            </div>
          </header>

          <section className="page-body">{children}</section>
        </main>
      </div>
    </div>
  );
};

export default DashboardLayout;
