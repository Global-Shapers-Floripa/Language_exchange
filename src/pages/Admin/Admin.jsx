import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { confirmAction, notifySuccess, notifyError, notifyInfo, notifyWarning } from "../../utils/alerts";
import { supabase } from "../../services/supabaseClient";
import DashboardLayout from "../../components/layout/DashboardLayout";
import PersonAvatar from "../../components/common/PersonAvatar";
import ConfirmModal from "../../components/common/ConfirmModal";
import { cardKeyHandler } from "../../components/common/eventCardKeys";
import AdminFunnel from "./AdminFunnel";
import AdminEvents from "./AdminEvents";
import { COUNTRIES } from "../../constants/countries";
import { LANGUAGES, getLanguageCodeByName } from "../../constants/languages";
import { parseLanguageString, formatLanguageLabel } from "../../utils/languageLevel";
import { getFlagUrl } from "../../utils/countryFlag";
import { formatSessionDate, sessionDay } from "../../utils/sessionDate";
import { isValidWeforumLink } from "../../utils/weforumLink";
import { MapPin, Languages, GraduationCap, Trash2, Check, Eye, Globe2, Download, Users, Bell, CircleSlash, MessageSquareText, X, ChevronDown, ChevronRight, ExternalLink, SlidersHorizontal } from "lucide-react";
import { useMediaQuery, ADMIN_MOBILE_QUERY } from "../../hooks/useMediaQuery";
import "./admin.css";

// Abas do painel — a escolhida mora na URL (?tab=usuarios), sem ?tab (ou
// valor desconhecido) cai em "dados". Mesmo padrão de Parceiros.jsx.
const ADMIN_TABS = ["dados", "usuarios", "sessoes", "funil", "eventos"];
const ADMIN_TAB_LABEL_KEYS = {
  dados: "adminPage.tabs.data",
  usuarios: "adminPage.tabs.users",
  sessoes: "adminPage.tabs.sessions",
  funil: "adminPage.tabs.funnel",
  eventos: "adminPage.tabs.events",
};

// Usuários e sessões já vêm inteiros do banco (filtro/busca/exportar valem
// pra lista toda); a paginação é só de exibição: 25 linhas por vez.
const PAGE_SIZE = 25;

// Motivos do "Não pratiquei" (call_outcomes.reason), na ordem do pop-up —
// os rótulos vêm de partners.json (calls.notPracticedReasons)
const NOT_PRACTICED_REASONS = [
  "outro_nao_apareceu",
  "eu_nao_pude",
  "remarcamos",
  "problema_tecnico",
  "outro",
];

// Função para buscar nome e bandeira do país — recebe `t` (useTranslation
// "constants") porque é uma function de módulo, fora do componente.
const getCountryInfo = (code, t) => {
  if (!code) return { name: "Não informado", flag: "" };
  const upperCode = code.toUpperCase().trim();
  const countryObj = COUNTRIES.find((c) => c.code === upperCode);

  return {
    name: countryObj ? t(`countries.${countryObj.code}`) : code,
    flag: `https://flagcdn.com/w20/${upperCode.toLowerCase()}.png`,
  };
};

// sessions.languages guarda CODE (não nome, diferente de profiles.speaks/
// learns) — ver useSessions.js.
const formatLanguages = (languages, t) => {
  if (!languages) return "";

  return languages
    .split(",")
    .map((code) => {
      const language = LANGUAGES.find((lang) => lang.code === code.trim());

      return language ? t(`languages.${language.code}`) : code;
    })
    .join(", ");
};

// =========================
// ESTATÍSTICAS DA ABA SESSÕES
// =========================
// Status de sessions: "publica", "pendente_aprovacao" ou "privada" (default
// da coluna) — qualquer valor fora dos dois primeiros conta como privada.
const SESSION_STATUS_FILTERS = ["all", "publica", "privada", "pendente_aprovacao"];

const sessionVisibility = (session) =>
  session.status === "publica" || session.status === "pendente_aprovacao"
    ? session.status
    : "privada";

// Top 5 pessoas: conta toda sessão em que a pessoa aparece (quem registrou
// ou parceiro). Ordena por tempo total, desempate por nº de sessões. Só
// entra quem ainda tem perfil carregado (contas excluídas ficam de fora).
const getTopPracticePeople = (sessionsList, profiles) => {
  const profilesById = new Map(profiles.map((p) => [p.id, p]));
  const totals = new Map();

  sessionsList.forEach((session) => {
    new Set([session.user_id, session.partner_id]).forEach((id) => {
      if (!profilesById.has(id)) return;
      const entry = totals.get(id) || { profile: profilesById.get(id), sessions: 0, minutes: 0 };
      entry.sessions += 1;
      entry.minutes += session.duration || 0;
      totals.set(id, entry);
    });
  });

  return [...totals.values()]
    .sort((a, b) => b.minutes - a.minutes || b.sessions - a.sessions)
    .slice(0, 5);
};

// Top 5 idiomas: sessions.languages guarda CODES separados por vírgula —
// sessão com 2 idiomas conta pros dois (e soma o tempo inteiro pros dois).
const getTopPracticeLanguages = (sessionsList) => {
  const totals = new Map();

  sessionsList.forEach((session) => {
    const codes = new Set(
      (session.languages || "").split(",").map((code) => code.trim()).filter(Boolean),
    );
    codes.forEach((code) => {
      const entry = totals.get(code) || { code, sessions: 0, minutes: 0 };
      entry.sessions += 1;
      entry.minutes += session.duration || 0;
      totals.set(code, entry);
    });
  });

  return [...totals.values()]
    .sort((a, b) => b.sessions - a.sessions || b.minutes - a.minutes)
    .slice(0, 5);
};

// Lembrete de aprovação (notify-session-public): quais sessões pendentes já
// foram lembradas hoje. O site não lê push_dedup (sem policies), então
// pergunta à função — que confere is_admin no servidor. Teto de 200 ids por
// chamada (mesmo da função).
const fetchRemindedToday = async (sessionIds) => {
  const { data, error } = await supabase.functions.invoke("notify-session-public", {
    body: { event: "approval_reminder_status", session_ids: sessionIds.slice(0, 200) },
  });
  if (error) throw error;
  return data?.reminded_today || [];
};

// profiles.speaks/learns armazenam o NOME em português (não o code) — ver
// CLAUDE.md. Acha o code a partir do nome já salvo, pra traduzir só a
// exibição sem tocar no valor armazenado.
const translateLanguageName = (name, t) => {
  const code = getLanguageCodeByName(name);
  return code ? t(`languages.${code}`) : name;
};

const translatedLanguageLabel = (item, t) =>
  formatLanguageLabel({ ...item, name: translateLanguageName(item.name, t) });

// Busca de usuários (Admin.jsx:428-438) precisa ser insensível a acentos além
// de maiúsculas/minúsculas — remove diacríticos via decomposição Unicode NFD
// antes do .toLowerCase(), sem precisar de biblioteca externa.
const normalizeForSearch = (str) =>
  (str || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

// Ordenação por profiles.created_at — "random" mantém a ordem já existente
// (alfabética por nome, ver sortedProfiles em checkAccessAndFetchData) sem
// aplicar nenhum sort extra, então não é aleatório de fato, só "sem critério
// de data" (nome do usuário pro select, ver mockup validado no chat).
const sortUsersByEnrollment = (list, order) => {
  if (order === "oldest") {
    return [...list].sort(
      (a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0),
    );
  }
  if (order === "newest") {
    return [...list].sort(
      (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0),
    );
  }
  return list;
};

// Nome de arquivo legível pro download do comprovante (em vez do hash
// aleatório gerado no upload, ver uploadSessionPhoto em useAddSession.js).
const slugify = (text) =>
  (text || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();

const getSessionPhotoFilename = (session) => {
  const dateStr = sessionDay(session.date);
  const names = slugify(`${session.host_name}-${session.partner_name}`) || "sessao";
  const extMatch = session.session_photo_url.match(/\.(\w+)(?:\?|$)/);
  const ext = extMatch ? extMatch[1] : "jpg";

  return `comprovante-${names}-${dateStr}.${ext}`;
};

// =========================
// EXPORTAÇÃO CSV
// =========================
// Escapa um valor pra CSV: envolve em aspas quando o campo contém vírgula,
// aspas ou quebra de linha; aspas internas viram aspas duplas ("").
const escapeCSVField = (value) => {
  const str = String(value ?? "");
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

// speaks/learns guardam múltiplos idiomas separados por vírgula (ver
// parseLanguageString) — junta com "; " pra não conflitar com o separador
// de coluna do CSV.
const formatUserLanguagesForCSV = (langString, t) =>
  langString
    ? parseLanguageString(langString)
        .map((item) => translatedLanguageLabel(item, t))
        .join("; ")
    : "";

// includeContact controla se email/telefone (vindos de profile_contacts,
// já mesclados em `users`) entram no CSV — decisão de privacidade do
// admin no momento da exportação, não só uma coluna escondida via CSS.
const buildUsersCSV = (usersList, { includeContact, t }) => {
  const headers = [
    "Nome",
    "Hub",
    "País",
    "Idiomas que fala",
    "Idiomas que aprende",
    "Status",
  ];
  if (includeContact) headers.push("Email", "Telefone");

  const rows = usersList.map((u) => {
    const row = [
      u.full_name || "",
      u.hub || "",
      getCountryInfo(u.country, t).name,
      formatUserLanguagesForCSV(u.speaks, t),
      formatUserLanguagesForCSV(u.learns, t),
      u.is_approved ? "Aprovado" : "Pendente",
    ];
    if (includeContact) row.push(u.email || "", u.phone || "");

    return row;
  });

  return [headers, ...rows]
    .map((row) => row.map(escapeCSVField).join(","))
    .join("\r\n");
};

// BOM (U+FEFF) força o Excel a detectar UTF-8 — sem isso, nomes/países
// acentuados abrem com encoding errado.
const downloadCSV = (csvContent, filename) => {
  const blob = new Blob([`\uFEFF${csvContent}`], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

const Admin = () => {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation("constants");
  const { t: td } = useTranslation("dashboard");
  const { t: tp } = useTranslation("partners");
  const { t: tcm } = useTranslation();
  // Celular (até 768px): cards em vez da tabela, filtro de sessões em gaveta
  // e "Excluir conta" dentro dos detalhes. No computador nada muda.
  const isMobile = useMediaQuery(ADMIN_MOBILE_QUERY);

  const [users, setUsers] = useState([]);
  const [sessions, setSessions] = useState([]);
  // Respostas "Não pratiquei" (call_outcomes), sem contas de teste
  const [callOutcomes, setCallOutcomes] = useState([]);
  const [otherReasonsCount, setOtherReasonsCount] = useState(PAGE_SIZE);
  const [selectedImage, setSelectedImage] = useState(null);
  const [stats, setStats] = useState({
    total: 0,
    approved: 0,
    pending: 0,
    totalConnections: 0,
    topHubs: [],
    topSpeaks: [],
    topLearns: [],
    maxHub: 0,
    maxSpeak: 0,
    maxLearn: 0,
    originCountries: [],
  });
  const [loading, setLoading] = useState(true);

  const [userSearch, setUserSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [countryInputValue, setCountryInputValue] = useState("");
  const [hubInputValue, setHubInputValue] = useState("");
  const [sortOrder, setSortOrder] = useState("random");
  const [includeContactInExport, setIncludeContactInExport] = useState(false);

  const [selectedUser, setSelectedUser] = useState(null);
  const [userPendingDelete, setUserPendingDelete] = useState(null);
  const [selectedOriginCountry, setSelectedOriginCountry] = useState(null);

  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const activeTab = ADMIN_TABS.includes(tabParam) ? tabParam : "dados";

  // Trocar de aba cria entrada no histórico (voltar volta pra aba anterior)
  const switchTab = (tab) => {
    if (tab !== activeTab) setSearchParams({ tab });
  };

  // "Ver mais" de usuários: guarda junto a combinação de filtros em que foi
  // clicado — mudou filtro/busca/ordem, volta sozinho pras 25 primeiras
  // (sem useEffect resetando estado).
  const [userPage, setUserPage] = useState({ filterKey: "", count: PAGE_SIZE });
  // Mesmo esquema pras sessões, com o filtro Todas/Públicas/Privadas/Aguardando
  const [sessionStatusFilter, setSessionStatusFilter] = useState("all");
  const [sessionPage, setSessionPage] = useState({ filterKey: "all", count: PAGE_SIZE });

  // Lembrete de aprovação: ids lembrados hoje + o que está sendo enviado
  // agora ("all" ou o id de uma sessão)
  const [remindedToday, setRemindedToday] = useState(() => new Set());
  const [reminderSending, setReminderSending] = useState(null);

  // Gaveta de filtro das sessões (só celular): null = fechada; senão, a
  // escolha ainda não aplicada
  const [sessionSheetDraft, setSessionSheetDraft] = useState(null);
  // A lista de "e-mail não confirmado" veio do banco? Se falhar, o selo de
  // e-mail não aparece nos cards (em vez de dizer "confirmado" sem saber)
  const [emailStatusKnown, setEmailStatusKnown] = useState(false);

  useEffect(() => {
    const checkAccessAndFetchData = async () => {
      try {
        setLoading(true);

        const { data: auth } = await supabase.auth.getUser();
        if (!auth?.user) {
          navigate("/login", { replace: true });
          return;
        }

        const { data: currentUser } = await supabase
          .from("profiles")
          .select("is_admin")
          .eq("id", auth.user.id)
          .single();

        if (!currentUser?.is_admin) {
          navigate("/", { replace: true });
          return;
        }

        // Contas de teste E2E (hub "E2E-TEST") ficam ocultas do painel de
        // Admin para qualquer admin exceto o dono do projeto (identificado
        // pelo user_id, não pelo e-mail, que fica exposto no código-fonte) —
        // que continua vendo/gerenciando essas contas normalmente.
        const isTestDataVisible = auth.user.id === "0840d38b-a796-4ef3-b88d-c757747f9d5c";

        const { data: allProfilesData, error: profilesError } = await supabase
          .from("profiles")
          .select("*");

        if (profilesError) throw profilesError;

        // IDs de contas de teste E2E — calculado sobre a lista completa
        // (não a já filtrada abaixo) para servir de critério confiável na
        // hora de esconder sessões dessas contas, mesmo do e-mail dono do
        // projeto (ver filtro de visibleSessionsData mais abaixo).
        const testHubProfileIds = new Set(
          allProfilesData
            .filter((p) => p.hub === "E2E-TEST")
            .map((p) => p.id),
        );

        const profilesData = isTestDataVisible
          ? allProfilesData
          : allProfilesData.filter((p) => p.hub !== "E2E-TEST");

        // Email/telefone vivem em profile_contacts (RLS restrita) — a policy
        // de admin libera ver o contato de todo mundo aqui
        const { data: contactsData, error: contactsError } = await supabase
          .from("profile_contacts")
          .select("user_id, email, phone, weforum_link");

        if (contactsError) throw contactsError;

        const contactsByUserId = new Map(
          (contactsData || []).map((c) => [c.user_id, c]),
        );

        // Pendentes que ainda não clicaram no link de confirmação do
        // cadastro. O site não enxerga auth.users; a função só responde para
        // admin. Best-effort: se falhar, só não aparece o aviso.
        const { data: unconfirmedData, error: unconfirmedError } =
          await supabase.rpc("admin_unconfirmed_email_ids");

        if (unconfirmedError) {
          console.error("Erro ao buscar e-mails não confirmados:", unconfirmedError);
        }
        setEmailStatusKnown(!unconfirmedError);

        const unconfirmedIds = new Set(
          (unconfirmedData || []).map((row) =>
            typeof row === "string" ? row : Object.values(row)[0],
          ),
        );

        const profilesWithContact = profilesData.map((p) => ({
          ...p,
          email_unconfirmed: unconfirmedIds.has(p.id),
          email: contactsByUserId.get(p.id)?.email,
          phone: contactsByUserId.get(p.id)?.phone,
          weforum_link: contactsByUserId.get(p.id)?.weforum_link,
        }));

        const sortedProfiles = profilesWithContact.sort((a, b) =>
          (a.full_name || "").localeCompare(b.full_name || ""),
        );

        const { data: sessionsData, error: sessionsError } = await supabase
          .from("sessions")
          .select("*")
          .order("date", { ascending: false });

        if (sessionsError) throw sessionsError;

        // Sessões envolvendo contas de teste E2E nunca aparecem na lista/
        // contagem de sessões do Admin — diferente da tabela de Usuários,
        // aqui não existe exceção para o e-mail dono do projeto, pois essas
        // sessões são apenas ruído de automação, sem valor de gestão.
        const visibleProfileIds = new Set(profilesData.map((p) => p.id));
        const visibleSessionsData = sessionsData.filter(
          (s) =>
            !testHubProfileIds.has(s.user_id) &&
            !testHubProfileIds.has(s.partner_id),
        );

        const totalSessions = visibleSessionsData.length;

        // Conexões mútuas confirmadas: 1 linha em connection_requests com
        // status "aceito" por conexão (ver Parceiros.jsx/handleConnectionChange)
        const { data: connectionsData, error: connectionsError } =
          await supabase
            .from("connection_requests")
            .select("sender_id, receiver_id")
            .eq("status", "aceito");

        if (connectionsError) throw connectionsError;

        const visibleConnectionsData = isTestDataVisible
          ? connectionsData
          : connectionsData.filter(
              (c) =>
                visibleProfileIds.has(c.sender_id) &&
                visibleProfileIds.has(c.receiver_id),
            );

        const totalConnections = visibleConnectionsData.length;

        const totalMinutes = visibleSessionsData.reduce(
          (acc, s) => acc + (s.duration || 0),
          0,
        );

        const averageDuration =
          totalSessions > 0 ? Math.round(totalMinutes / totalSessions) : 0;

        const total = sortedProfiles.length;
        const approved = sortedProfiles.filter((u) => u.is_approved).length;
        const pending = total - approved;

        const hubCount = {};
        const speaksCount = {};
        const learnsCount = {};
        const countryData = {};

        // speaks/learns guardam múltiplos idiomas numa única string separada
        // por vírgula, cada um com nível CEFR opcional (ex:
        // "Português, Espanhol:B1, Inglês:C1") — a contagem de idiomas mais
        // falados/aprendidos é só por nome, o nível não entra na estatística.
        sortedProfiles.forEach((u) => {
          if (u.hub) hubCount[u.hub] = (hubCount[u.hub] || 0) + 1;

          parseLanguageString(u.speaks).forEach(({ name }) => {
            speaksCount[name] = (speaksCount[name] || 0) + 1;
          });

          parseLanguageString(u.learns).forEach(({ name }) => {
            learnsCount[name] = (learnsCount[name] || 0) + 1;
          });

          // Perfis sem country preenchido (ex: cadastro ainda não editado)
          // são ignorados aqui — não entram no Mapa de Bandeiras do Admin.
          if (u.country) {
            const code = u.country.toUpperCase().trim();
            if (!countryData[code]) {
              countryData[code] = { code, count: 0, people: [] };
            }
            countryData[code].count += 1;
            countryData[code].people.push({
              name: u.full_name || "Sem nome",
              hub: u.hub || "",
            });
          }
        });

        const topHubs = Object.entries(hubCount)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10);
        const topSpeaks = Object.entries(speaksCount)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10);
        const topLearns = Object.entries(learnsCount)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10);

        // Países de origem dos usuários (profiles.country), ordenados por
        // contagem — não confundir com useCountryProgress.js, que é por
        // sessão/parceiro e usado no Dashboard/Perfil pessoal.
        const originCountries = Object.values(countryData).sort(
          (a, b) => b.count - a.count,
        );

        // Pega o valor máximo para as barras de progresso
        const maxHub = topHubs.length ? topHubs[0][1] : 1;
        const maxSpeak = topSpeaks.length ? topSpeaks[0][1] : 1;
        const maxLearn = topLearns.length ? topLearns[0][1] : 1;

        setStats({
          total,
          approved,
          pending,
          totalConnections,

          totalSessions,
          totalMinutes,
          averageDuration,

          topHubs,
          topSpeaks,
          topLearns,
          maxHub,
          maxSpeak,
          maxLearn,
          originCountries,
        });
        setUsers(sortedProfiles);

        const mappedSessions = visibleSessionsData.map((session) => {
          const host = sortedProfiles.find((p) => p.id === session.user_id);
          const partner = sortedProfiles.find(
            (p) => p.id === session.partner_id,
          );
          return {
            ...session,
            host_name: host ? host.full_name : "Usuário Desconhecido",
            partner_name: partner ? partner.full_name : "Parceiro Desconhecido",
          };
        });

        setSessions(mappedSessions);

        // "Não pratiquei" — a policy de admin libera ler todas. Best-effort:
        // se falhar, o bloco só fica vazio. Contas de teste (hub E2E-TEST)
        // ficam de fora, como nas sessões.
        const { data: outcomesData, error: outcomesError } = await supabase
          .from("call_outcomes")
          .select("call_id, user_id, reason, reason_text, created_at")
          .order("created_at", { ascending: false });

        if (outcomesError) {
          console.error("Erro ao buscar respostas \"Não pratiquei\":", outcomesError);
        } else {
          setCallOutcomes(
            outcomesData
              .filter((o) => !testHubProfileIds.has(o.user_id))
              .map((o) => ({
                ...o,
                user_name: allProfilesData.find((p) => p.id === o.user_id)?.full_name || "",
              })),
          );
        }
      } catch (error) {
        console.error("Erro ao carregar dados:", error);
      } finally {
        setLoading(false);
      }
    };

    checkAccessAndFetchData();
  }, [navigate]);

  // Conteúdo do modal "Aprovar {nome}?": texto + link do WeForum (se for
  // válido). Montado como elemento DOM (textContent/href), e não como string
  // HTML, para nenhum dado de cadastro virar marcação dentro do Swal.
  const buildApproveConfirmContent = (person) => {
    const wrapper = document.createElement("div");
    const text = document.createElement("p");
    text.textContent = td("adminPage.approveConfirm.text");
    wrapper.appendChild(text);

    if (person.weforum_link && isValidWeforumLink(person.weforum_link)) {
      const link = document.createElement("a");
      link.href = person.weforum_link;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.className = "admin-approve-weforum-link";
      link.textContent = td("adminPage.approveConfirm.weforumLink");
      wrapper.appendChild(link);
    }
    return wrapper;
  };

  const approveUser = async (userToApprove, e) => {
    e.stopPropagation(); // Evita abrir o modal ao clicar em aprovar

    // Confirmação antes de aprovar (Cancelar não faz nada). Nome vai no
    // título como texto puro (fireAlert usa titleText).
    const confirmation = await confirmAction({
      title: td("adminPage.approveConfirm.title", {
        name: userToApprove.full_name || td("adminPage.approveConfirm.fallbackName"),
      }),
      html: buildApproveConfirmContent(userToApprove),
      confirmText: td("adminPage.approveConfirm.confirm"),
      cancelText: td("adminPage.approveConfirm.cancel"),
    });
    if (!confirmation.isConfirmed) return;

    try {
      const { error } = await supabase.rpc("approve_profile", {
        target_id: userToApprove.id,
      });

      if (error) throw error;

      // A Edge Function confere que sou admin e que a pessoa já está
      // aprovada, e tira e-mail, nome, idioma e link do banco.
      const { error: emailError } = await supabase.functions.invoke(
        "notify-user-approved",
        { body: { user_id: userToApprove.id } },
      );

      if (emailError) {
        console.error("Erro ao enviar e-mail de aprovação:", emailError);
      }

      const updatedUsers = users.map((u) =>
        u.id === userToApprove.id ? { ...u, is_approved: true } : u,
      );
      setUsers(updatedUsers);

      const approvedCount = updatedUsers.filter((u) => u.is_approved).length;
      setStats((prev) => ({
        ...prev,
        approved: approvedCount,
        pending: updatedUsers.length - approvedCount,
      }));
    } catch (err) {
      console.error("Erro ao aprovar usuário:", err.message);
      // EMNC1 = conta ainda não confirmou o e-mail (approve_profile)
      // text: (nunca html:) — a mensagem pode vir do banco
      notifyWarning(
        td("adminPage.approveErrorTitle"),
        err?.code === "EMNC1"
          ? td("adminPage.approveEmailNotConfirmed")
          : err?.message || td("adminPage.approveErrorGeneric"),
      );
    }
  };

  // supabase.functions.invoke() não expõe o corpo JSON do erro em
  // `error.message` quando a function retorna status >= 400 — o texto que a
  // gente mandou (ex: "Apenas admins podem excluir usuários") fica em
  // `error.context`, que é a Response crua.
  const extractFunctionErrorMessage = async (error) => {
    if (error?.context && typeof error.context.json === "function") {
      try {
        const body = await error.context.json();
        if (body?.error) return body.error;
      } catch {
        // corpo não era JSON, cai no fallback abaixo
      }
    }
    return error?.message || td("adminPage.deleteErrorGeneric");
  };

  const requestDeleteUser = (userToDelete, e) => {
    e.stopPropagation(); // Evita abrir o modal de detalhes ao clicar em excluir
    setUserPendingDelete(userToDelete);
  };

  const confirmDeleteUser = async () => {
    const userToDelete = userPendingDelete;
    if (!userToDelete) return;

    try {
      const { data, error } = await supabase.functions.invoke(
        "admin-delete-user",
        { body: { target_id: userToDelete.id } },
      );

      if (error) throw new Error(await extractFunctionErrorMessage(error));
      if (data?.error) throw new Error(data.error);

      const updatedUsers = users.filter((u) => u.id !== userToDelete.id);
      setUsers(updatedUsers);

      const approvedCount = updatedUsers.filter((u) => u.is_approved).length;
      setStats((prev) => ({
        ...prev,
        total: updatedUsers.length,
        approved: approvedCount,
        pending: updatedUsers.length - approvedCount,
      }));

      if (selectedUser?.id === userToDelete.id) {
        setSelectedUser(null);
      }
    } catch (err) {
      console.error("Erro ao excluir usuário:", err.message);
      // Caso o perfil tenha sido removido mas a conta de auth não (erro do
      // passo 2 na Edge Function), a mensagem já vem explicando isso — o
      // admin precisa ver esse texto específico, não um genérico.
      notifyError(td("adminPage.deleteErrorTitle"), err?.message || td("adminPage.deleteErrorGeneric"));
    }
  };

  // País/Hub: opções geradas a partir dos valores distintos já presentes em
  // `users` (não uma lista fixa) — assim o select nunca oferece um país/hub
  // que ninguém tem, e cresce/encolhe sozinho conforme a base de usuários.
  const countryOptions = [
    ...new Set(
      users.map((u) => (u.country || "").toUpperCase().trim()).filter(Boolean),
    ),
  ]
    .map((code) => ({ code, name: getCountryInfo(code, t).name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const hubOptions = [...new Set(users.map((u) => u.hub).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b),
  );

  // Os inputs de país/hub usam <datalist> (texto livre, sem dependência
  // nova) — só viram filtro de fato quando o texto digitado bate
  // exatamente (ignorando acento/maiúscula) com uma opção válida. Texto
  // que não corresponde a nada não quebra nada, só equivale a "sem filtro"
  // até o usuário completar/corrigir a digitação.
  const matchedCountryOption = countryOptions.find(
    (country) => normalizeForSearch(country.name) === normalizeForSearch(countryInputValue),
  );
  const countryFilter = matchedCountryOption ? matchedCountryOption.code : "all";

  const hubFilter =
    hubOptions.find(
      (hub) => normalizeForSearch(hub) === normalizeForSearch(hubInputValue),
    ) || "all";

  const filteredUsers = sortUsersByEnrollment(
    users.filter((u) => {
      if (statusFilter === "approved" && !u.is_approved) return false;
      if (statusFilter === "pending" && u.is_approved) return false;
      if (
        countryFilter !== "all" &&
        (u.country || "").toUpperCase().trim() !== countryFilter
      )
        return false;
      if (hubFilter !== "all" && u.hub !== hubFilter) return false;

      const searchStr = normalizeForSearch(userSearch);
      return (
        normalizeForSearch(u.full_name).includes(searchStr) ||
        normalizeForSearch(u.email).includes(searchStr) ||
        normalizeForSearch(u.hub).includes(searchStr) ||
        normalizeForSearch(u.country).includes(searchStr) ||
        normalizeForSearch(getCountryInfo(u.country, t).name).includes(searchStr) ||
        normalizeForSearch(u.speaks).includes(searchStr) ||
        normalizeForSearch(u.learns).includes(searchStr)
      );
    }),
    sortOrder,
  );

  // Botão único de exportação sempre exporta filteredUsers (sem filtro
  // nenhum ativo, filteredUsers === users) — o nome do arquivo já indica
  // "filtrado" vs "todos", então o label do botão em si não precisa repetir
  // os filtros ativos.
  const hasActiveFilters =
    statusFilter !== "all" ||
    countryFilter !== "all" ||
    hubFilter !== "all" ||
    userSearch.trim() !== "";

  const handleExportUsers = () => {
    const csv = buildUsersCSV(filteredUsers, {
      includeContact: includeContactInExport,
      t,
    });
    const today = new Date().toISOString().slice(0, 10);
    const filename = `admin-usuarios-${hasActiveFilters ? "filtrado" : "todos"}-${today}.csv`;

    downloadCSV(csv, filename);
  };

  // Paginação de exibição — só corta o que aparece na tabela; contagem de
  // resultados e exportação continuam usando filteredUsers inteiro.
  const userFilterKey = [statusFilter, countryFilter, hubFilter, userSearch, sortOrder].join("|");
  const visibleUsersCount =
    userPage.filterKey === userFilterKey ? userPage.count : PAGE_SIZE;
  const visibleUsers = filteredUsers.slice(0, visibleUsersCount);
  // Celular: pendentes primeiro (mantendo a ordem escolhida dentro de cada
  // grupo), antes de cortar nas 25 — quem precisa de aprovação vem no topo
  const visibleMobileUsers = [
    ...filteredUsers.filter((u) => !u.is_approved),
    ...filteredUsers.filter((u) => u.is_approved),
  ].slice(0, visibleUsersCount);

  const loadMoreUsers = () =>
    setUserPage({ filterKey: userFilterKey, count: visibleUsersCount + PAGE_SIZE });

  // Aba Sessões — tudo calculado sobre `sessions`, que já vem sem as
  // sessões de contas de teste (hub E2E-TEST, ver checkAccessAndFetchData)
  const filteredSessions =
    sessionStatusFilter === "all"
      ? sessions
      : sessions.filter((s) => sessionVisibility(s) === sessionStatusFilter);
  const visibleSessionsCount =
    sessionPage.filterKey === sessionStatusFilter ? sessionPage.count : PAGE_SIZE;
  const visibleSessions = filteredSessions.slice(0, visibleSessionsCount);

  const loadMoreSessions = () =>
    setSessionPage({ filterKey: sessionStatusFilter, count: visibleSessionsCount + PAGE_SIZE });

  const sessionCountsByStatus = { publica: 0, privada: 0, pendente_aprovacao: 0 };
  sessions.forEach((s) => {
    sessionCountsByStatus[sessionVisibility(s)] += 1;
  });

  // Cada sessão conta uma vez só (duração registrada, não por pessoa)
  const totalPracticeMinutes = sessions.reduce((acc, s) => acc + (s.duration || 0), 0);

  const formatPracticeTime = (minutes) =>
    td("adminPage.sessionsTab.hoursMinutes", {
      hours: Math.floor(minutes / 60),
      minutes: minutes % 60,
    });

  const topPracticePeople = getTopPracticePeople(sessions, users);
  const topPracticeLanguages = getTopPracticeLanguages(sessions);
  const maxPeopleMinutes = topPracticePeople.length ? topPracticePeople[0].minutes || 1 : 1;
  const maxLanguageSessions = topPracticeLanguages.length ? topPracticeLanguages[0].sessions : 1;

  // "Calls sem prática": contagem por motivo (todos, mesmo com 0) e os
  // textos de "Outro", mais recentes primeiro (já vêm ordenados)
  const notPracticedByReason = NOT_PRACTICED_REASONS.map((reason) => ({
    reason,
    count: callOutcomes.filter((o) => o.reason === reason).length,
  }));
  const maxNotPracticed = Math.max(1, ...notPracticedByReason.map((r) => r.count));
  const otherReasonTexts = callOutcomes.filter((o) => o.reason === "outro" && o.reason_text);
  const visibleOtherReasonTexts = otherReasonTexts.slice(0, otherReasonsCount);

  // =========================
  // LEMBRETE DE APROVAÇÃO
  // =========================
  // Quem aprova é o PARCEIRO (partner_id), na página Sessões dele. A função
  // agrupa por pessoa e limita a 1 lembrete por sessão por dia (UTC).
  const pendingSessions = sessions.filter(
    (s) => sessionVisibility(s) === "pendente_aprovacao",
  );
  const pendingIdsKey = pendingSessions.map((s) => s.id).join(",");
  const sessionsToRemind = pendingSessions.filter((s) => !remindedToday.has(s.id));
  const peopleToRemind = new Set(sessionsToRemind.map((s) => s.partner_id)).size;

  // Só pergunta "quem já foi lembrado hoje" quando o filtro Aguardando
  // aprovação está aberto — não a cada carga do Admin
  useEffect(() => {
    if (activeTab !== "sessoes" || sessionStatusFilter !== "pendente_aprovacao") return;
    if (!pendingIdsKey) return;

    let cancelled = false;
    fetchRemindedToday(pendingIdsKey.split(","))
      .then((ids) => {
        if (!cancelled) setRemindedToday(new Set(ids));
      })
      .catch((err) => console.error("Erro ao buscar lembretes de hoje:", err));

    return () => {
      cancelled = true;
    };
  }, [activeTab, sessionStatusFilter, pendingIdsKey]);

  // Esc fecha a gaveta de filtro (sem aplicar)
  const sessionSheetOpen = sessionSheetDraft !== null;
  useEffect(() => {
    if (!sessionSheetOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") setSessionSheetDraft(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sessionSheetOpen]);

  const sendApprovalReminder = async (sessionIds, sendingKey) => {
    setReminderSending(sendingKey);
    try {
      const { data, error } = await supabase.functions.invoke("notify-session-public", {
        body: { event: "approval_reminder", session_ids: sessionIds },
      });
      if (error) throw error;

      const remindedPeople = data?.reminded_people || 0;

      if (remindedPeople === 0) {
        // Já lembradas hoje (ex.: outra aba/admin) ou não estão mais
        // pendentes — atualiza o estado dos botões com o que o servidor diz
        const ids = await fetchRemindedToday(pendingSessions.map((s) => s.id));
        setRemindedToday(new Set(ids));
        notifyInfo(undefined, td("adminPage.sessionsTab.reminderNothingSent"));
        return;
      }

      setRemindedToday(
        (prev) => new Set([...prev, ...(data?.reminded_sessions || [])]),
      );
      notifySuccess(
        td("adminPage.sessionsTab.reminderSentTitle"),
        td("adminPage.sessionsTab.reminderSent", { count: remindedPeople }),
      );
    } catch (err) {
      console.error("Erro ao enviar lembrete de aprovação:", err);
      notifyError(
        td("adminPage.sessionsTab.reminderErrorTitle"),
        td("adminPage.sessionsTab.reminderErrorGeneric"),
      );
    } finally {
      setReminderSending(null);
    }
  };

  const confirmRemindAll = async () => {
    if (sessionsToRemind.length === 0) return;

    // titleText/text (nunca html) — mesmo cuidado dos outros Swal do Admin
    const result = await confirmAction({
      title: td("adminPage.sessionsTab.remindAllConfirm", { count: peopleToRemind }),
      text: td("adminPage.sessionsTab.remindAllConfirmText"),
      confirmText: td("adminPage.sessionsTab.remindConfirmButton"),
      cancelText: td("adminPage.sessionsTab.remindCancelButton"),
    });

    if (result.isConfirmed) {
      await sendApprovalReminder(sessionsToRemind.map((s) => s.id), "all");
    }
  };

  const renderReminderButton = (session) => {
    const alreadyReminded = remindedToday.has(session.id);
    const sending = reminderSending === session.id;

    return (
      <button
        type="button"
        className="btn btn-secondary admin-reminder-btn"
        disabled={alreadyReminded || reminderSending !== null}
        onClick={() => sendApprovalReminder([session.id], session.id)}
      >
        {alreadyReminded ? <Check size={14} /> : <Bell size={14} />}
        {alreadyReminded
          ? td("adminPage.sessionsTab.remindedToday")
          : sending
            ? td("adminPage.sessionsTab.sending")
            : td("adminPage.sessionsTab.remindPartner")}
      </button>
    );
  };

  // =========================
  // CARD DE USUÁRIO (CELULAR)
  // =========================
  // Foto, nome, hub, idiomas e status. Pendente: selo de e-mail, link do
  // WeForum e "Aprovar" grande (desabilitado se o e-mail não foi confirmado
  // — approve_profile recusaria). O selo de e-mail só existe pros pendentes:
  // admin_unconfirmed_email_ids só olha quem ainda não foi aprovado.
  const renderUserCard = (user) => {
    const countryInfo = getCountryInfo(user.country, t);
    const pending = !user.is_approved;
    const validWeforum = user.weforum_link && isValidWeforumLink(user.weforum_link);
    const openDetails = () => setSelectedUser(user);

    return (
      <li
        key={user.id}
        className={`admin-user-card${pending ? " admin-user-card--pending" : ""}`}
        role="button"
        tabIndex={0}
        aria-label={`${td("adminPage.viewDetails")}: ${user.full_name || "Sem nome"}`}
        onClick={openDetails}
        onKeyDown={cardKeyHandler(openDetails)}
      >
        <div className="admin-user-card__top">
          <PersonAvatar
            photoUrl={user.photo_url}
            seed={user.id}
            name={user.full_name}
            className="admin-user-card__avatar"
            clickable={false}
          />
          <div className="admin-user-card__identity">
            <p className="admin-user-card__name">{user.full_name || "Sem nome"}</p>
            <p className="admin-user-card__place">
              {countryInfo.flag && (
                <img src={countryInfo.flag} alt="" className="flag-icon" />
              )}
              <span>{[user.hub, user.country ? countryInfo.name : null].filter(Boolean).join(" · ") || "N/A"}</span>
            </p>
          </div>
          <span className={`admin-status-badge ${pending ? "pending" : "approved"}`}>
            <span className="dot"></span>
            {pending ? td("adminPage.statusPending") : td("adminPage.statusApproved")}
          </span>
        </div>

        {(user.speaks || user.learns) && (
          <div className="admin-user-card__langs">
            {parseLanguageString(user.speaks).map((lang) => (
              <span key={`s-${lang.name}`} className="chip outline">
                {translatedLanguageLabel(lang, t)}
              </span>
            ))}
            {parseLanguageString(user.learns).map((lang) => (
              <span key={`l-${lang.name}`} className="chip orange">
                {translatedLanguageLabel(lang, t)}
              </span>
            ))}
          </div>
        )}

        {pending && (
          <div className="admin-user-card__pending">
            {emailStatusKnown && (
              <span
                className={`admin-email-badge${user.email_unconfirmed ? " admin-email-badge--no" : ""}`}
              >
                {user.email_unconfirmed
                  ? td("adminPage.emailNotConfirmed")
                  : td("adminPage.emailConfirmed")}
              </span>
            )}

            {validWeforum && (
              <a
                href={user.weforum_link}
                target="_blank"
                rel="noopener noreferrer"
                className="admin-user-card__weforum"
                onClick={(e) => e.stopPropagation()}
              >
                <ExternalLink size={16} aria-hidden="true" />
                {td("adminPage.approveConfirm.weforumLink")}
              </a>
            )}

            <button
              type="button"
              className="btn btn-primary admin-user-card__approve"
              disabled={user.email_unconfirmed}
              onClick={(e) => approveUser(user, e)}
            >
              <Check size={18} aria-hidden="true" />
              {td("adminPage.approveConfirm.confirm")}
            </button>
            {user.email_unconfirmed && (
              <p className="admin-user-card__hint">{td("adminPage.approveEmailNotConfirmed")}</p>
            )}
          </div>
        )}

        <span className="admin-user-card__more" aria-hidden="true">
          {td("adminPage.viewDetails")}
          <ChevronRight size={16} />
        </span>
      </li>
    );
  };

  // Sessões públicas — usa o array `sessions` que a Admin já busca inteiro
  // via .select("*") (ver checkAccessAndFetchData). Não usa
  // usePublicSessions de propósito: esse hook compartilha o cache de 5min
  // de useCache.js com a Comunidade, e aqui não precisamos disso — o dado
  // já está carregado.
  const publicSessionsCount = sessions.filter((s) => s.status === "publica").length;

  // Mapa de Bandeiras (países de origem) — universo completo vem de
  // COUNTRIES (mesma lista do seletor de país no perfil), já ordenado
  // alfabeticamente. Desbloqueados (com usuários) primeiro, ordenados por
  // contagem; bloqueados (sem nenhum usuário) depois, em cinza.
  const originCountryMap = new Map(
    stats.originCountries.map((country) => [country.code, country]),
  );
  const lockedOriginCountries = COUNTRIES.filter(
    (country) => !originCountryMap.has(country.code),
  );

  return (
    <DashboardLayout>
      {/* Raiz do painel: no celular as abas ficam presas no topo e os modais
          do Admin viram tela cheia (ver admin.css) */}
      <div className="admin-page">
      {/* ABAS: Dados / Usuários (com nº de pendentes) / Sessões / Funil / Eventos */}
      <div className="admin-tabs" role="tablist" aria-label={td("adminPage.tabs.label")}>
        {ADMIN_TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            className={`admin-tab ${activeTab === tab ? "admin-tab--active" : ""}`}
            onClick={() => switchTab(tab)}
          >
            {td(ADMIN_TAB_LABEL_KEYS[tab])}
            {tab === "usuarios" && !loading && stats.pending > 0 && (
              // Computador: " · 3" ao lado do nome; celular: bolinha com o número
              <span className="admin-tab-count">
                <span className="admin-tab-count-sep"> · </span>
                {stats.pending}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="admin-container">
        {loading ? (
          <div className="state-message state-message--loading">
            <p>Carregando painel...</p>
          </div>
        ) : (
          <>
            {activeTab === "dados" && (
              /* GRID 4 COLUNAS - CARDS DE STATUS */
              <div className="stats-grid">
                {/* Card 1: Total */}
                <div className="card card--stat total-card">
                  <div className="admin-stats-row">
                    <div className="stat-column">
                      <span className="stat-label">Total de usuários</span>

                      <div className="stat-number">{stats.total}</div>
                    </div>

                    <div className="stat-column">
                      <span className="stat-label">Aprovados</span>

                      <div className="stat-number approved">{stats.approved}</div>
                    </div>

                    <div className="stat-column">
                      <span className="stat-label">Pendentes</span>

                      <div className="stat-number pending">{stats.pending}</div>
                    </div>

                    <div className="stat-column">
                      <span className="stat-label">Conexões</span>

                      <div className="stat-number connections">
                        {stats.totalConnections}
                      </div>
                    </div>

                    <div className="stat-column">
                      <span className="stat-label">Total Sessões</span>

                      <div className="stat-number sessions">
                        {sessions.length}
                      </div>
                    </div>

                    {/* Sessões públicas — dado vem de `publicSessionsCount`
                        (calculado sobre o array `sessions` já carregado, ver
                        acima), sem tocar em usePublicSessions/useCache.js. */}
                    <div className="stat-column">
                      <span className="stat-label">Sessões públicas</span>

                      <div className="stat-number">{publicSessionsCount}</div>
                    </div>
                  </div>
                </div>

                {/* Card 2: Hubs */}
                <div className="card card--stat stat-card list-card">
                  <div className="card-top">
                    <h3>TOP HUBS</h3>
                    <MapPin size={20} className="admin-card-icon" aria-hidden="true" />
                  </div>
                  <ul>
                    {stats.topHubs.map(([hub, count], index) => (
                      <li key={hub}>
                        <div className="list-item-content">
                          <span className="item-rank">
                            {String(index + 1).padStart(2, "0")}
                          </span>
                          <span className="item-name">{hub}</span>
                          <span className="item-count">{count}</span>
                        </div>
                        <div className="list-bar">
                          <div
                            className="list-bar-fill dark"
                            style={{ width: `${(count / stats.maxHub) * 100}%` }}
                          ></div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Card 3: Idiomas Falados */}
                <div className="card card--stat stat-card list-card">
                  <div className="card-top">
                    <h3>IDIOMAS FALADOS</h3>
                    <Languages size={20} className="admin-card-icon" aria-hidden="true" />
                  </div>
                  <ul>
                    {stats.topSpeaks.map(([lang, count]) => (
                      <li key={lang}>
                        <div className="list-item-content">
                          <span className="item-name">
                            {translateLanguageName(lang, t)}
                          </span>
                          <span className="item-count">{count} pessoas</span>
                        </div>
                        <div className="list-bar">
                          <div
                            className="list-bar-fill orange"
                            style={{
                              width: `${(count / stats.maxSpeak) * 100}%`,
                            }}
                          ></div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Card 4: Idiomas a Aprender */}
                <div className="card card--stat stat-card list-card">
                  <div className="card-top">
                    <h3>IDIOMAS A APRENDER</h3>
                    <GraduationCap size={20} className="admin-card-icon" aria-hidden="true" />
                  </div>
                  <ul>
                    {stats.topLearns.map(([lang, count]) => (
                      <li key={lang}>
                        <div className="list-item-content">
                          <span className="item-name">
                            {translateLanguageName(lang, t)}
                          </span>
                          <span className="item-count">{count} interessados</span>
                        </div>
                        <div className="list-bar">
                          <div
                            className="list-bar-fill yellow"
                            style={{
                              width: `${(count / stats.maxLearn) * 100}%`,
                            }}
                          ></div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Card 5: Mapa de Bandeiras (países de origem dos usuários) —
                    agregação independente de useCountryProgress.js, que é por
                    sessão/parceiro (Dashboard/Perfil), não por profiles.country. */}
                <div className="card card--stat stat-card admin-country-map-card">
                  <div className="card-top">
                    <h3>PAÍSES DE ORIGEM</h3>
                    <Globe2 size={20} className="admin-card-icon" aria-hidden="true" />
                  </div>
                  <p className="admin-country-map-total">
                    {stats.originCountries.length} países
                  </p>
                  <div className="admin-country-flags-grid">
                    {stats.originCountries.map((country) => {
                      const flagUrl = getFlagUrl(country.code);
                      if (!flagUrl) return null;

                      const countryName = t(`countries.${country.code}`);

                      return (
                        <button
                          type="button"
                          key={country.code}
                          className="admin-country-flag-item unlocked"
                          onClick={() => setSelectedOriginCountry(country)}
                          title={countryName}
                          aria-label={`${countryName}: ${country.count} usuário(s)`}
                        >
                          <img
                            src={flagUrl}
                            alt={countryName}
                            className="admin-country-flag-img"
                          />
                          <span className="admin-country-flag-badge">
                            {country.count}
                          </span>
                        </button>
                      );
                    })}

                    {lockedOriginCountries.map((country) => {
                      const flagUrl = getFlagUrl(country.code);
                      if (!flagUrl) return null;

                      const countryName = t(`countries.${country.code}`);

                      return (
                        <button
                          type="button"
                          key={country.code}
                          className="admin-country-flag-item locked"
                          disabled
                          title={countryName}
                          aria-label={`${countryName}: nenhum usuário`}
                        >
                          <img
                            src={flagUrl}
                            alt={countryName}
                            className="admin-country-flag-img"
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* HEADER DA TABELA */}
            {activeTab === "usuarios" && (
              <div className="admin-section">
                {/* Linha 1: título + contador (inalterado) */}
                <div className="management-header">
                  <h2 className="main-heading">Usuários da plataforma</h2>
                  <p className="results-count">
                    {filteredUsers.length} • RESULTADOS
                  </p>
                </div>

                {/* Linha 2: status (esquerda) + busca (direita) */}
                <div className="admin-toolbar-row">
                  <div
                    className="admin-status-filter"
                    role="group"
                    aria-label={td("adminPage.statusFilter.label")}
                  >
                    <button
                      type="button"
                      className={`admin-status-filter-btn${statusFilter === "all" ? " active" : ""}`}
                      onClick={() => setStatusFilter("all")}
                    >
                      {td("adminPage.statusFilter.all")}
                    </button>
                    <button
                      type="button"
                      className={`admin-status-filter-btn approved${statusFilter === "approved" ? " active" : ""}`}
                      onClick={() => setStatusFilter("approved")}
                    >
                      {td("adminPage.statusFilter.approved")}
                    </button>
                    <button
                      type="button"
                      className={`admin-status-filter-btn pending${statusFilter === "pending" ? " active" : ""}`}
                      onClick={() => setStatusFilter("pending")}
                    >
                      {td("adminPage.statusFilter.pending")}
                    </button>
                  </div>

                  <div className="search-wrapper">
                    <svg
                      className="search-icon"
                      aria-hidden="true"
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="11" cy="11" r="8" />
                      <path d="m21 21-4.3-4.3" />
                    </svg>
                    <input
                      type="text"
                      className="input search-input"
                      placeholder="Buscar por nome, e-mail, local ou idioma..."
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                    />
                  </div>
                </div>

                {/* Linha 3: país/hub/ordenação (esquerda) + exportação (direita) —
                    align-items:flex-start pra os dois grupos começarem na
                    mesma altura, mesmo o bloco de exportar sendo mais alto
                    (botão + checkbox embaixo). */}
                <div className="admin-toolbar-row admin-toolbar-row--top">
                  <div className="admin-secondary-filters">
                    {/* input+datalist (nativo, sem lib nova) em vez de <select>
                        — dá pra digitar pra filtrar as opções. Texto que não
                        bate com nenhuma opção do datalist não quebra o
                        filtro: countryFilter/hubFilter só saem de "all"
                        quando há correspondência exata (ver acima). */}
                    <input
                      type="text"
                      list="admin-country-options"
                      className="input admin-select-sm admin-filter-input"
                      placeholder="País"
                      value={countryInputValue}
                      onChange={(e) => setCountryInputValue(e.target.value)}
                      aria-label="Filtrar por país"
                    />
                    <datalist id="admin-country-options">
                      {countryOptions.map((country) => (
                        <option key={country.code} value={country.name} />
                      ))}
                    </datalist>

                    <input
                      type="text"
                      list="admin-hub-options"
                      className="input admin-select-sm admin-filter-input"
                      placeholder="Hub"
                      value={hubInputValue}
                      onChange={(e) => setHubInputValue(e.target.value)}
                      aria-label="Filtrar por hub"
                    />
                    <datalist id="admin-hub-options">
                      {hubOptions.map((hub) => (
                        <option key={hub} value={hub} />
                      ))}
                    </datalist>

                    <div className="select-wrap select-wrap--sm">
                      <select
                        className="input admin-select-sm"
                        value={sortOrder}
                        onChange={(e) => setSortOrder(e.target.value)}
                        aria-label="Ordenar por data de inscrição"
                      >
                        <option value="random">Data de inscrição</option>
                        <option value="oldest">Mais antigos primeiro</option>
                        <option value="newest">Mais recentes primeiro</option>
                      </select>
                      <ChevronDown size={14} className="select-wrap__arrow" aria-hidden="true" />
                    </div>
                  </div>

                  {/* EXPORTAÇÃO CSV — client-side, sem Edge Function (mesmo
                      princípio do botão "Baixar imagem" do modal de
                      comprovante). Botão único: sempre exporta filteredUsers,
                      que já reflete todos os filtros acima (sem filtro
                      nenhum ativo, filteredUsers === users). Checkbox abaixo
                      do botão, discreta — a decisão de incluir contato não
                      precisa do mesmo destaque do botão em si. */}
                  <div className="admin-export-band">
                    <button
                      type="button"
                      className="btn btn-secondary admin-export-btn"
                      onClick={handleExportUsers}
                    >
                      <Download size={14} />
                      Exportar
                    </button>

                    <label className="admin-export-checkbox">
                      <input
                        type="checkbox"
                        checked={includeContactInExport}
                        onChange={(e) => setIncludeContactInExport(e.target.checked)}
                      />
                      Incluir contato (email/telefone)
                    </label>
                  </div>
                </div>

                {/* CELULAR: lista de cards (tocar abre os detalhes em tela
                    cheia; "Excluir conta" só lá dentro, nunca no card) */}
                {isMobile ? (
                  filteredUsers.length === 0 ? (
                    <p className="state-message">Nenhum usuário encontrado.</p>
                  ) : (
                    <ul className="admin-user-cards">
                      {visibleMobileUsers.map((user) => renderUserCard(user))}
                    </ul>
                  )
                ) : (
                /* TABELA */
                <div className="table-container">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>USUÁRIO</th>
                        <th>LOCALIZAÇÃO</th>
                        <th>IDIOMAS</th>
                        <th>STATUS</th>
                        <th>AÇÕES</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleUsers.map((user) => {
                        const countryInfo = getCountryInfo(user.country, t);
                        return (
                          <tr key={user.id}>
                            <td>
                              <div className="user-cell">
                                <PersonAvatar
                                  photoUrl={user.photo_url}
                                  seed={user.id}
                                  name={user.full_name}
                                  className="user-avatar"
                                />
                                <div>
                                  <p className="user-name">
                                    {user.full_name || "Sem nome"}
                                  </p>
                                  <p className="user-email">{user.email}</p>
                                </div>
                              </div>
                            </td>
                            <td>
                              <div className="location-cell">
                                <div className="location-cell-top">
                                  {countryInfo.flag ? (
                                    <img
                                      src={countryInfo.flag}
                                      alt="Flag"
                                      className="flag-icon"
                                    />
                                  ) : (
                                    <span className="flag-placeholder">FLAG</span>
                                  )}
                                  <p className="table-text-small">
                                    {countryInfo.name}
                                  </p>
                                </div>
                                <p className="table-text fw-medium">
                                  {user.hub || "N/A"}
                                </p>
                              </div>
                            </td>
                            <td>
                              <div className="admin-languages-cell">
                                {user.speaks && (
                                  <div className="lang-group">
                                    <span className="lang-label">DOMINA</span>
                                    <div className="lang-chips">
                                      {parseLanguageString(user.speaks).map((lang) => (
                                        <span key={lang.name} className="chip outline">
                                          {translatedLanguageLabel(lang, t)}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}
                                {user.learns && (
                                  <div className="lang-group">
                                    <span className="lang-label">APRENDE</span>
                                    <div className="lang-chips">
                                      {parseLanguageString(user.learns).map((lang) => (
                                        <span key={lang.name} className="chip orange">
                                          {translatedLanguageLabel(lang, t)}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </td>
                            <td>
                              {user.is_approved ? (
                                <span className="admin-status-badge approved">
                                  <span className="dot"></span> APROVADO
                                </span>
                              ) : (
                                <span className="admin-status-badge pending">
                                  <span className="dot"></span> PENDENTE
                                </span>
                              )}
                              {!user.is_approved && user.email_unconfirmed && (
                                <span className="admin-email-unconfirmed">
                                  {td("adminPage.emailNotConfirmed")}
                                </span>
                              )}
                            </td>
                            <td>
                              <div className="actions-cell">
                                {!user.is_approved && (
                                  <button
                                    className="btn btn-ghost btn-approve-text"
                                    onClick={(e) => approveUser(user, e)}
                                    aria-label={`Aprovar ${user.full_name || "usuário"}`}
                                  >
                                    <Check size={14} />
                                    Aprovar
                                  </button>
                                )}
                                <button
                                  className="btn btn-icon btn-details"
                                  onClick={() => setSelectedUser(user)}
                                  aria-label={`Visualizar ${user.full_name || "usuário"}`}
                                >
                                  <Eye size={14} />
                                </button>
                                <button
                                  className="btn btn-danger btn-delete-user"
                                  onClick={(e) => requestDeleteUser(user, e)}
                                  aria-label={`Excluir ${user.full_name || "usuário"}`}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {filteredUsers.length === 0 && (
                        <tr>
                          <td
                            colSpan="5"
                            className="text-center py-4 empty-state"
                          >
                            Nenhum usuário encontrado.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                )}

                {visibleUsers.length < filteredUsers.length && (
                  <div className="admin-load-more">
                    <button type="button" className="btn btn-secondary" onClick={loadMoreUsers}>
                      {td("adminPage.loadMore")}
                    </button>
                  </div>
                )}
              </div>
            )}

            {activeTab === "sessoes" && (
              <>
              {/* NÚMEROS DAS SESSÕES — mesmo visual da linha de totais da aba Dados */}
              <div className="stats-grid admin-sessions-stats">
                <div className="card card--stat total-card">
                  <div className="admin-stats-row admin-stats-row--sessions">
                    <div className="stat-column">
                      <span className="stat-label">{td("adminPage.sessionsTab.total")}</span>
                      <div className="stat-number sessions">{sessions.length}</div>
                    </div>

                    <div className="stat-column">
                      <span className="stat-label">{td("adminPage.sessionsTab.public")}</span>
                      <div className="stat-number">{sessionCountsByStatus.publica}</div>
                    </div>

                    <div className="stat-column">
                      <span className="stat-label">{td("adminPage.sessionsTab.private")}</span>
                      <div className="stat-number">{sessionCountsByStatus.privada}</div>
                    </div>

                    <div className="stat-column">
                      <span className="stat-label">{td("adminPage.sessionsTab.awaiting")}</span>
                      <div className="stat-number pending">
                        {sessionCountsByStatus.pendente_aprovacao}
                      </div>
                    </div>

                    <div className="stat-column">
                      <span className="stat-label">{td("adminPage.sessionsTab.totalTime")}</span>
                      <div className="stat-number">
                        {formatPracticeTime(totalPracticeMinutes)}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Top 5 pessoas que mais praticam */}
                <div className="card card--stat stat-card list-card">
                  <div className="card-top">
                    <h3>{td("adminPage.sessionsTab.topPeople")}</h3>
                    <Users size={20} className="admin-card-icon" aria-hidden="true" />
                  </div>
                  {topPracticePeople.length === 0 ? (
                    <p className="empty-sessions">{td("adminPage.sessionsTab.noData")}</p>
                  ) : (
                    <ul>
                      {topPracticePeople.map(({ profile, sessions: count, minutes }) => (
                        <li key={profile.id}>
                          <div className="list-item-content">
                            <PersonAvatar
                              photoUrl={profile.photo_url}
                              seed={profile.id}
                              name={profile.full_name}
                              className="admin-top-avatar"
                            />
                            <span className="item-name">{profile.full_name || "Sem nome"}</span>
                            <span className="item-count">
                              {td("adminPage.sessionsTab.sessionsCount", { count })} ·{" "}
                              {formatPracticeTime(minutes)}
                            </span>
                          </div>
                          <div className="list-bar">
                            <div
                              className="list-bar-fill dark"
                              style={{ width: `${(minutes / maxPeopleMinutes) * 100}%` }}
                            ></div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Top 5 idiomas mais praticados */}
                <div className="card card--stat stat-card list-card">
                  <div className="card-top">
                    <h3>{td("adminPage.sessionsTab.topLanguages")}</h3>
                    <Languages size={20} className="admin-card-icon" aria-hidden="true" />
                  </div>
                  {topPracticeLanguages.length === 0 ? (
                    <p className="empty-sessions">{td("adminPage.sessionsTab.noData")}</p>
                  ) : (
                    <ul>
                      {topPracticeLanguages.map(({ code, sessions: count, minutes }) => (
                        <li key={code}>
                          <div className="list-item-content">
                            <span className="item-name">{formatLanguages(code, t)}</span>
                            <span className="item-count">
                              {td("adminPage.sessionsTab.sessionsCount", { count })} ·{" "}
                              {formatPracticeTime(minutes)}
                            </span>
                          </div>
                          <div className="list-bar">
                            <div
                              className="list-bar-fill orange"
                              style={{ width: `${(count / maxLanguageSessions) * 100}%` }}
                            ></div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Calls sem prática — respostas "Não pratiquei" por motivo */}
                <div className="card card--stat stat-card list-card">
                  <div className="card-top">
                    <h3>
                      {td("adminPage.sessionsTab.notPracticedTitle")}{" "}
                      <span className="admin-not-practiced-total">
                        · {td("adminPage.sessionsTab.notPracticedTotal", { count: callOutcomes.length })}
                      </span>
                    </h3>
                    <CircleSlash size={20} className="admin-card-icon" aria-hidden="true" />
                  </div>
                  {callOutcomes.length === 0 ? (
                    <p className="empty-sessions">{td("adminPage.sessionsTab.noData")}</p>
                  ) : (
                    <ul>
                      {notPracticedByReason.map(({ reason, count }) => (
                        <li key={reason}>
                          <div className="list-item-content">
                            <span className="item-name">{tp(`calls.notPracticedReasons.${reason}`)}</span>
                            <span className="item-count">{count}</span>
                          </div>
                          <div className="list-bar">
                            <div
                              className="list-bar-fill dark"
                              style={{ width: `${(count / maxNotPracticed) * 100}%` }}
                            ></div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Textos de "Outro" (texto puro — o React escapa) */}
                <div className="card card--stat stat-card list-card">
                  <div className="card-top">
                    <h3>{td("adminPage.sessionsTab.notPracticedOtherTitle")}</h3>
                    <MessageSquareText size={20} className="admin-card-icon" aria-hidden="true" />
                  </div>
                  {otherReasonTexts.length === 0 ? (
                    <p className="empty-sessions">{td("adminPage.sessionsTab.notPracticedOtherEmpty")}</p>
                  ) : (
                    <>
                      <ul className="admin-other-reasons">
                        {visibleOtherReasonTexts.map((o) => (
                          <li key={`${o.call_id}-${o.user_id}`}>
                            <p className="admin-other-reason-text">{o.reason_text}</p>
                            <span className="item-count">
                              {[o.user_name, formatSessionDate(o.created_at, i18n.resolvedLanguage)]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </li>
                        ))}
                      </ul>
                      {visibleOtherReasonTexts.length < otherReasonTexts.length && (
                        <div className="admin-load-more">
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => setOtherReasonsCount((n) => n + PAGE_SIZE)}
                          >
                            {td("adminPage.loadMore")}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              <div className="sessions-section">
                <div className="card-top">
                  <h3>ÚLTIMAS SESSÕES</h3>
                </div>

                {/* Filtro por visibilidade — reaproveita o visual do filtro
                    de status da aba Usuários */}
                <div className="admin-sessions-toolbar">
                  {/* Celular: o filtro abre numa gaveta que sobe de baixo */}
                  {isMobile ? (
                    <button
                      type="button"
                      className="btn btn-secondary admin-filter-trigger"
                      onClick={() => setSessionSheetDraft(sessionStatusFilter)}
                    >
                      <SlidersHorizontal size={18} aria-hidden="true" />
                      {td("adminPage.filters")}
                      <span className="admin-filter-trigger__value">
                        {td(`adminPage.sessionsTab.filter.${sessionStatusFilter}`)}
                      </span>
                    </button>
                  ) : (
                  <div
                    className="admin-status-filter"
                    role="group"
                    aria-label={td("adminPage.sessionsTab.filterLabel")}
                  >
                    {SESSION_STATUS_FILTERS.map((status) => (
                      <button
                        key={status}
                        type="button"
                        className={`admin-status-filter-btn${status === "pendente_aprovacao" ? " pending" : ""}${sessionStatusFilter === status ? " active" : ""}`}
                        onClick={() => setSessionStatusFilter(status)}
                      >
                        {td(`adminPage.sessionsTab.filter.${status}`)}
                      </button>
                    ))}
                  </div>
                  )}

                  {sessionStatusFilter === "pendente_aprovacao" && pendingSessions.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-primary admin-reminder-btn"
                      disabled={sessionsToRemind.length === 0 || reminderSending !== null}
                      onClick={confirmRemindAll}
                    >
                      <Bell size={14} />
                      {reminderSending === "all"
                        ? td("adminPage.sessionsTab.sending")
                        : td("adminPage.sessionsTab.remindAll")}
                    </button>
                  )}
                </div>

                <div className="sessions-list">
                  {sessions.length === 0 ? (
                    <p className="empty-sessions">Nenhuma sessão registrada.</p>
                  ) : filteredSessions.length === 0 ? (
                    <p className="empty-sessions">{td("adminPage.sessionsTab.noneInFilter")}</p>
                  ) : (
                    visibleSessions.map((session) => (
                      <div key={session.id} className="session-item dotted-texture">
                        <div className="session-info">
                          <h4>
                            {session.host_name} ↔ {session.partner_name}
                          </h4>

                          <p>📅 {formatSessionDate(session.date, i18n.resolvedLanguage)}</p>

                          <p>⏱️ {session.duration} minutos</p>

                          {session.languages && (
                            <p>🌎 {formatLanguages(session.languages, t)}</p>
                          )}

                          {session.notes && <p>📝 {session.notes}</p>}

                          {sessionVisibility(session) === "pendente_aprovacao" &&
                            sessionStatusFilter === "pendente_aprovacao" &&
                            renderReminderButton(session)}
                        </div>

                        {session.session_photo_url && (
                          <img
                            src={session.session_photo_url}
                            alt="Comprovante"
                            className="session-proof"
                            onClick={() => setSelectedImage(session)}
                            loading="lazy"
                          />
                        )}
                      </div>
                    ))
                  )}
                </div>

                {visibleSessions.length < filteredSessions.length && (
                  <div className="admin-load-more">
                    <button type="button" className="btn btn-secondary" onClick={loadMoreSessions}>
                      {td("adminPage.loadMore")}
                    </button>
                  </div>
                )}
              </div>
              </>
            )}

            {activeTab === "funil" && (
              <AdminFunnel users={users} onOpenUser={setSelectedUser} />
            )}

            {activeTab === "eventos" && <AdminEvents />}
          </>
        )}
      </div>
      </div>

      {/* MODAL MANTIDO COMO ESTAVA, APENAS ESTILOS ATUALIZADOS VIA CSS */}
      {selectedUser && (
        <div className="le-modal-overlay admin-modal-overlay" onClick={() => setSelectedUser(null)}>
          <div
            className="le-modal"
            role="dialog"
            aria-modal="true"
            aria-label={selectedUser.full_name || "Usuário"}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="btn btn-ghost btn-ghost--icon le-modal__close"
              onClick={() => setSelectedUser(null)}
              aria-label="Fechar"
            >
              <X size={18} aria-hidden="true" />
            </button>
            <div className="le-modal__header admin-modal-header">
              <PersonAvatar
                photoUrl={selectedUser.photo_url}
                seed={selectedUser.id}
                name={selectedUser.full_name}
                className="modal-photo"
              />
              <div>
                <h2 className="le-modal__title modal-title">
                  {selectedUser.full_name}
                  {getCountryInfo(selectedUser.country, t).flag && (
                    <img
                      src={getCountryInfo(selectedUser.country, t).flag}
                      alt="Bandeira"
                      className="flag-icon"
                    />
                  )}
                </h2>
                <p>{selectedUser.email}</p>
                {!selectedUser.is_approved && selectedUser.email_unconfirmed && (
                  <span className="admin-email-unconfirmed">
                    {td("adminPage.emailNotConfirmed")}
                  </span>
                )}
              </div>
            </div>
            <div className="le-modal__body">
              <div className="admin-info-group">
                <label>Hub & País</label>
                <p>
                  {selectedUser.hub || "N/A"} -{" "}
                  {getCountryInfo(selectedUser.country, t).name}
                </p>
              </div>
              <div className="admin-info-group">
                <label>Membro desde</label>
                <p>
                  {selectedUser.created_at
                    ? new Date(selectedUser.created_at).toLocaleDateString("pt-BR")
                    : "N/A"}
                </p>
              </div>
              <div className="admin-info-group">
                <label>Link do WeForum</label>
                {/* Só vira link clicável se for https em weforum.org; dado
                    antigo fora da regra aparece como texto, sem link */}
                {selectedUser.weforum_link && !isValidWeforumLink(selectedUser.weforum_link) ? (
                  <p>{selectedUser.weforum_link}</p>
                ) : selectedUser.weforum_link ? (
                  <p>
                    <a
                      href={selectedUser.weforum_link}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {selectedUser.weforum_link}
                    </a>
                  </p>
                ) : (
                  <p>Não informado</p>
                )}
              </div>
              <div className="admin-info-group">
                <label>Idiomas que fala</label>
                {selectedUser.speaks ? (
                  <div className="lang-chips">
                    {parseLanguageString(selectedUser.speaks).map((lang) => (
                      <span key={lang.name} className="chip outline">
                        {translatedLanguageLabel(lang, t)}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p>Nenhum idioma informado.</p>
                )}
              </div>
              <div className="admin-info-group">
                <label>Idiomas que aprende</label>
                {selectedUser.learns ? (
                  <div className="lang-chips">
                    {parseLanguageString(selectedUser.learns).map((lang) => (
                      <span key={lang.name} className="chip orange">
                        {translatedLanguageLabel(lang, t)}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p>Nenhum idioma informado.</p>
                )}
              </div>
              <div className="admin-info-group">
                <label>Descrição</label>
                <p className="description-text">{selectedUser.description || "Sem descrição."}</p>
              </div>
              <div className="admin-info-group">
                <label>Interesses</label>
                <p>{selectedUser.interests || "Sem interesses."}</p>
              </div>
            </div>

            {/* Celular: excluir só aqui dentro (no computador continua o
                botão da tabela). Mesma confirmação de sempre (ConfirmModal). */}
            {isMobile && (
              <div className="le-modal__footer admin-user-details-footer">
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={(e) => requestDeleteUser(selectedUser, e)}
                >
                  <Trash2 size={16} aria-hidden="true" />
                  {td("adminPage.deleteAccount")}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {selectedImage && (
        <div
          className="le-modal-overlay admin-modal-overlay"
          onClick={() => setSelectedImage(null)}
        >
          <div
            className="le-modal admin-image-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-image-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="le-modal__header">
              <h2 id="admin-image-modal-title" className="le-modal__title">Comprovante</h2>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-ghost--icon le-modal__close"
              onClick={() => setSelectedImage(null)}
              aria-label="Fechar"
            >
              <X size={18} aria-hidden="true" />
            </button>

            <img
              src={selectedImage.session_photo_url}
              alt="Comprovante"
              className="modal-session-image"
              loading="lazy"
            />

            {/* O atributo `download` do <a> é ignorado pelo navegador em
                links cross-origin (URL do Supabase Storage é outro domínio)
                — por isso o download real depende do parâmetro `?download`,
                que faz o Storage responder com Content-Disposition: attachment. */}
            <div className="le-modal__footer">
              <a
                href={`${selectedImage.session_photo_url}?download=${encodeURIComponent(getSessionPhotoFilename(selectedImage))}`}
                download={getSessionPhotoFilename(selectedImage)}
                className="btn btn-primary"
              >
                <Download size={16} aria-hidden="true" />
                Baixar imagem
              </a>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: USUÁRIOS DE UM PAÍS DE ORIGEM (Mapa de Bandeiras do Admin) —
          padrão visual do modal de país do EditProfile.jsx, adaptado pra
          listar várias pessoas em vez de uma prévia de 1 parceiro */}
      {selectedOriginCountry && (
        <div
          className="le-modal-overlay admin-modal-overlay"
          onClick={() => setSelectedOriginCountry(null)}
        >
          <div
            className="le-modal admin-country-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-country-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="btn btn-ghost btn-ghost--icon le-modal__close"
              onClick={() => setSelectedOriginCountry(null)}
              aria-label="Fechar"
            >
              <X size={18} aria-hidden="true" />
            </button>
            <div className="le-modal__header admin-country-modal-header">
              <img
                src={getFlagUrl(selectedOriginCountry.code)}
                alt={t(`countries.${selectedOriginCountry.code}`)}
                className="admin-country-modal-flag"
              />
              <h2 id="admin-country-modal-title" className="le-modal__title">
                {t(`countries.${selectedOriginCountry.code}`)}
              </h2>
            </div>

            <ul className="admin-country-modal-people-list">
              {selectedOriginCountry.people.map((person, index) => (
                <li key={index}>
                  <span className="admin-country-modal-person-name">
                    {person.name}
                  </span>
                  {person.hub && (
                    <span className="admin-country-modal-person-hub">
                      {person.hub}
                    </span>
                  )}
                </li>
              ))}
            </ul>

            <div className="le-modal__footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setSelectedOriginCountry(null)}
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GAVETA DE FILTRO DAS SESSÕES (só celular): escolhe, depois Aplicar */}
      {isMobile && sessionSheetDraft !== null && (
        <div className="admin-sheet-overlay" onClick={() => setSessionSheetDraft(null)}>
          <div
            className="admin-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-sheet-title"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="admin-sheet__handle" aria-hidden="true" />
            <div className="admin-sheet__header">
              <h2 id="admin-sheet-title" className="admin-sheet__title">
                {td("adminPage.filters")}
              </h2>
              <button
                type="button"
                className="btn btn-ghost btn-ghost--icon"
                onClick={() => setSessionSheetDraft(null)}
                aria-label={tcm("close")}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div
              className="admin-sheet__options"
              role="radiogroup"
              aria-label={td("adminPage.sessionsTab.filterLabel")}
            >
              {SESSION_STATUS_FILTERS.map((status) => (
                <label
                  key={status}
                  className={`admin-sheet__option${sessionSheetDraft === status ? " admin-sheet__option--active" : ""}`}
                >
                  <input
                    type="radio"
                    name="admin-session-filter"
                    value={status}
                    checked={sessionSheetDraft === status}
                    onChange={() => setSessionSheetDraft(status)}
                  />
                  <span className="admin-sheet__option-label">
                    {td(`adminPage.sessionsTab.filter.${status}`)}
                  </span>
                  <span className="admin-sheet__option-count">
                    {status === "all" ? sessions.length : sessionCountsByStatus[status]}
                  </span>
                </label>
              ))}
            </div>

            <div className="admin-sheet__footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSessionStatusFilter("all");
                  setSessionSheetDraft(null);
                }}
              >
                {td("adminPage.clear")}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setSessionStatusFilter(sessionSheetDraft);
                  setSessionSheetDraft(null);
                }}
              >
                {td("adminPage.apply")}
              </button>
            </div>
          </div>
        </div>
      )}

      {userPendingDelete && (
        <ConfirmModal
          title="Excluir usuário?"
          message={`Essa ação não pode ser desfeita. ${userPendingDelete.full_name || "Este usuário"} perderá acesso à plataforma permanentemente.`}
          confirmText="Excluir"
          cancelText="Cancelar"
          onConfirm={confirmDeleteUser}
          onClose={() => setUserPendingDelete(null)}
        />
      )}
    </DashboardLayout>
  );
};

export default Admin;
