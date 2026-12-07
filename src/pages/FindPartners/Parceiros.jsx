import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import DashboardLayout from "../../components/layout/DashboardLayout";
import PartnerModal from "../../components/common/PartnerModal";
import ExplorePartnerCard from "../../components/common/ExplorePartnerCard";
import { ConnectionStatsPills } from "../../components/common/StatsPills";
import PersonAvatar from "../../components/common/PersonAvatar";
import ReportIssueModal from "../../components/common/ReportIssueModal";
import ReportBanner from "../../components/common/ReportBanner";
import ExploreFilters from "./ExploreFilters";
import { ChevronDown, Compass } from "lucide-react";

import { usePartners } from "../../hooks/usePartners";
import { supabase } from "../../services/supabaseClient";
import { onChatEvent } from "../../hooks/useChatSummary";
import { getFlagUrl } from "../../utils/countryFlag";
import { parseLanguageString } from "../../utils/languageLevel";
import { LANGUAGES, getLanguageCodeByName } from "../../constants/languages";
import { COUNTRIES } from "../../constants/countries";
import { confirmAction, notifyError } from "../../utils/alerts";

import "./parceiros.css";

const TABS = ["connections", "explore"];

// Status dos pedidos ENVIADOS. "Não aceito" vale para as duas recusas
// ("Agora não" e bloqueio) — a linha não diz qual foi.
const SENT_STATUS_LABELS = {
  pendente: "page.sentStatus.waiting",
  rejeitado: "page.sentStatus.notAccepted",
  expirado: "page.sentStatus.expired",
};

// speaks/learns guardam o NOME do idioma em português ("Francês:B1") — o
// filtro usa o code ("fr"), que é o que vai na URL e serve de chave pra
// tradução. Idioma fora da lista de LANGUAGES fica com o próprio nome.
const languageKey = (name) => getLanguageCodeByName(name) || name;
const isKnownLanguage = (key) => LANGUAGES.some((lang) => lang.code === key);
const isKnownCountry = (code) => COUNTRIES.some((c) => c.code === code);

const spokenLanguageKeys = (partner) =>
  (partner.speaksArray || parseLanguageString(partner.speaks)).map((lang) =>
    languageKey(lang.name),
  );

const FindPartners = () => {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation("partners");
  const { t: tc } = useTranslation("constants");

  // Aba e filtros moram na URL (?tab=explore&speaks=fr&country=ES&q=...),
  // pra sobreviverem a abrir/fechar modal, recarregar e ao botão Voltar.
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  // Vários idiomas em "Fala", separados por vírgula na URL (speaks=en,es)
  const speaksParam = searchParams.get("speaks") || "";
  const speaksList = useMemo(
    () => speaksParam.split(",").map((key) => key.trim()).filter(Boolean),
    [speaksParam],
  );
  const countryFilter = searchParams.get("country") || "";
  const searchTerm = searchParams.get("q") || "";

  // Acordeon de solicitações: fechado por padrão. ?requests=received (link
  // do quadro do Início e do e-mail de pedido de conexão) já abre "Recebidas".
  const [openRequests, setOpenRequests] = useState(() => ({
    received: searchParams.get("requests") === "received",
    sent: searchParams.get("requests") === "sent",
  }));
  // A aba inicial depende de a pessoa ter conexões — só dá pra decidir
  // depois que as solicitações carregarem.
  const [requestsLoaded, setRequestsLoaded] = useState(false);

  const [selectedPartner, setSelectedPartner] = useState(null);
  // "Praticar juntos": o modal abre já com o formulário do pedido.
  // modalOpenCount vira a `key` do modal (remonta a cada abertura).
  const [openWithRequestForm, setOpenWithRequestForm] = useState(false);
  const [modalOpenCount, setModalOpenCount] = useState(0);
  const [reviewingRequest, setReviewingRequest] = useState(null);
  const [showReportModal, setShowReportModal] = useState(false);

  // Novos estados para a lógica de conexões
  const [currentUser, setCurrentUser] = useState(null);
  // Nome + idiomas do usuário logado, usados na mensagem pronta do PartnerModal
  const [myProfile, setMyProfile] = useState(null);
  const [sentRequests, setSentRequests] = useState([]);
  const [receivedRequests, setReceivedRequests] = useState([]);
  const [connections, setConnections] = useState([]);

  // Controle de perfil incompleto
  const [isProfileIncomplete, setIsProfileIncomplete] = useState(false);

  const { partners, loading, error } = usePartners();
  const partnersById = useMemo(
    () => new Map((partners || []).map((p) => [p.id, p])),
    [partners],
  );

  // =========================
  // CARREGAR SOLICITAÇÕES
  // =========================
  // Usada na abertura da página e sempre que um pedido da pessoa muda em
  // outro lugar (Realtime, ver abaixo) — Recebidas, Enviadas e a grade de
  // conexões se atualizam sem F5.
  const loadRequests = useCallback(async (userId) => {
    // Nota: O Supabase entende as foreign keys, então pedimos os dados do 'receiver'.
    // Mesmo shape do join de "recebidas" — usado também para montar "Minhas Conexões".
    const [sentResult, receivedResult] = await Promise.all([
      supabase
        .from("connection_requests")
        .select('*, receiver:profiles!receiver_id(id, full_name, hub, country, speaks, learns, interests, description, photo_url, looking_for)')
        .eq("sender_id", userId),
      // Inclui os campos necessários para exibir o perfil no modal de revisão (Ver solicitação)
      supabase
        .from("connection_requests")
        .select('*, sender:profiles!sender_id(id, full_name, hub, country, speaks, learns, interests, description, photo_url, looking_for)')
        .eq("receiver_id", userId),
    ]);
    if (sentResult.error) throw sentResult.error;
    if (receivedResult.error) throw receivedResult.error;
    const sent = sentResult.data || [];
    const received = receivedResult.data || [];

    // Separar aceitas (viram "Minhas Conexões") das pendências —
    // conexão aceita não deve aparecer duplicada em Enviadas/Recebidas
    const acceptedFromSent = sent
      .filter((r) => r.status === "aceito")
      .map((r) => ({ ...r, otherProfile: r.receiver }));

    const acceptedFromReceived = received
      .filter((r) => r.status === "aceito")
      .map((r) => ({ ...r, otherProfile: r.sender }));

    setConnections([...acceptedFromSent, ...acceptedFromReceived]);
    // Enviadas: aguardando, não aceitas e expiradas (histórico de quem
    // pediu). Recebidas: só as que ainda esperam resposta.
    setSentRequests(sent.filter((r) => r.status !== "aceito"));
    const pendingReceived = received.filter((r) => r.status === "pendente");
    setReceivedRequests(pendingReceived);

    // Pedido aberto em "Ver solicitação" que deixou de esperar resposta
    // (quem pediu cancelou, ou foi respondido em outra aba): fecha o modal
    setReviewingRequest((current) =>
      current && !pendingReceived.some((r) => r.id === current.id) ? null : current,
    );
  }, [setConnections, setSentRequests, setReceivedRequests, setReviewingRequest]);

  // =========================
  // CARREGAR DADOS DO USUÁRIO
  // =========================
  useEffect(() => {
    const fetchUserDataAndRequests = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        setCurrentUser(user);

        // Checar se o perfil está completo
        const { data: profile } = await supabase
          .from("profiles")
          .select("full_name, speaks, learns")
          .eq("id", user.id)
          .single();

        if (profile) {
          setMyProfile(profile);
          setIsProfileIncomplete(!profile.speaks || !profile.learns);
        }

        await loadRequests(user.id);
      } catch (err) {
        console.error("Erro ao carregar dados:", err);
      } finally {
        setRequestsLoaded(true);
      }
    };

    fetchUserDataAndRequests();
  }, [loadRequests]);

  // =========================
  // ATUALIZAR SOZINHO (Realtime)
  // =========================
  // Mesmo canal do chat e do sininho (useChatSummary). INSERT/UPDATE só
  // chegam de pedidos em que sou sender ou receiver; DELETE chega de
  // qualquer pedido, só com o id — por isso só busca se o id estiver na tela.
  // Vários eventos seguidos (ex.: o match mútuo mexe em duas linhas) viram
  // uma busca só.
  const knownRequestIdsRef = useRef(new Set());
  useEffect(() => {
    knownRequestIdsRef.current = new Set(
      [...sentRequests, ...receivedRequests, ...connections].map((r) => r.id),
    );
  }, [sentRequests, receivedRequests, connections]);

  const currentUserId = currentUser?.id;

  // =========================
  // COM QUEM JÁ PRATIQUEI (pílula "Já praticou com")
  // =========================
  // Consulta leve: só os pares das sessões em que sou dona ou parceira (a
  // RLS deixa ler as duas). null = carregando.
  const [practicedPartnerIds, setPracticedPartnerIds] = useState(null);
  useEffect(() => {
    if (!currentUserId) return undefined;
    let active = true;
    supabase
      .from("sessions")
      .select("user_id, partner_id")
      .or(`user_id.eq.${currentUserId},partner_id.eq.${currentUserId}`)
      .then(({ data, error }) => {
        if (!active) return;
        if (error) console.error("Erro ao buscar sessões para os números:", error);
        setPracticedPartnerIds(
          new Set(
            (data || []).map((s) => (s.user_id === currentUserId ? s.partner_id : s.user_id)),
          ),
        );
      });
    return () => {
      active = false;
    };
  }, [currentUserId]);
  useEffect(() => {
    if (!currentUserId) return undefined;
    let timer = null;

    const unsubscribe = onChatEvent((event) => {
      if (event.type !== "connection" && event.type !== "resync") return;
      if (
        event.type === "connection" &&
        event.event === "DELETE" &&
        !knownRequestIdsRef.current.has(event.id)
      ) {
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        loadRequests(currentUserId).catch((err) =>
          console.error("Erro ao atualizar solicitações:", err),
        );
      }, 400);
    });

    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [currentUserId, loadRequests]);

  // =========================
  // ABAS
  // =========================
  const defaultTab = connections.length > 0 ? "connections" : "explore";
  const activeTab = TABS.includes(tabParam)
    ? tabParam
    : requestsLoaded
      ? defaultTab
      : null;

  // Sem ?tab na URL (ex.: link do menu): grava a aba escolhida com replace,
  // pra ela não mudar sozinha depois (ex.: ao aceitar a primeira conexão)
  // e sem criar uma entrada extra no histórico.
  useEffect(() => {
    if (!TABS.includes(tabParam) && requestsLoaded) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("tab", defaultTab);
          return next;
        },
        { replace: true },
      );
    }
  }, [tabParam, requestsLoaded, defaultTab, setSearchParams]);

  // Trocar de aba cria entrada no histórico (Voltar retorna à aba anterior,
  // com os filtros que ela tinha); os filtros não passam de uma aba pra outra.
  const switchTab = (tab) => {
    setSearchParams({ tab });
  };

  // Qualquer troca de aba (clique, card do fim da página, Voltar) volta pro
  // topo. Quem rola é o .main-content do DashboardLayout, não a janela —
  // por isso window.scrollTo sozinho não bastava.
  const lastTabRef = useRef(null);
  useEffect(() => {
    if (activeTab === null) return;
    if (lastTabRef.current !== null && lastTabRef.current !== activeTab) {
      document.querySelector(".main-content")?.scrollTo({ top: 0 });
      window.scrollTo({ top: 0 });
    }
    lastTabRef.current = activeTab;
  }, [activeTab]);

  // =========================
  // FILTROS (só no navegador, em cima da lista já carregada)
  // =========================
  // Filtro muda com replace: a URL acompanha, mas digitar na busca não
  // enche o histórico de entradas.
  const updateFilter = (key, value) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  };

  const clearFilters = () => {
    setSearchParams({ tab: "explore" }, { replace: true });
  };

  const setSpeaks = (list) => updateFilter("speaks", list.join(","));

  const hasActiveFilters = Boolean(speaksList.length || countryFilter || searchTerm);

  const languageLabel = useCallback(
    (key) => (isKnownLanguage(key) ? tc(`languages.${key}`) : key),
    [tc],
  );

  const countryLabel = useCallback(
    (code) => (isKnownCountry(code) ? tc(`countries.${code}`) : code),
    [tc],
  );

  // Ordem alfabética no idioma da interface
  const byLabel = useCallback(
    (a, b) => a.label.localeCompare(b.label, i18n.language),
    [i18n.language],
  );

  // Contagens sobre a lista inteira (não mudam conforme os outros filtros)
  const speaksOptions = useMemo(() => {
    const counts = new Map();
    partners.forEach((partner) => {
      new Set(spokenLanguageKeys(partner)).forEach((key) => {
        counts.set(key, (counts.get(key) || 0) + 1);
      });
    });

    return [...counts]
      .map(([value, count]) => ({ value, count, label: languageLabel(value) }))
      .sort(byLabel);
  }, [partners, languageLabel, byLabel]);

  // Rótulo traduzido de cada idioma escolhido (chips removíveis)
  const selectedSpeaks = useMemo(
    () => speaksList.map((value) => ({ value, label: languageLabel(value) })),
    [speaksList, languageLabel],
  );

  const countryOptions = useMemo(() => {
    const counts = new Map();
    partners.forEach((partner) => {
      if (partner.country) {
        counts.set(partner.country, (counts.get(partner.country) || 0) + 1);
      }
    });
    if (countryFilter && !counts.has(countryFilter)) counts.set(countryFilter, 0);

    return [...counts]
      .map(([value, count]) => ({ value, count, label: countryLabel(value) }))
      .sort(byLabel);
  }, [partners, countryFilter, countryLabel, byLabel]);

  // Atalhos: um por idioma que a pessoa logada APRENDE
  const learnShortcuts = useMemo(() => {
    const keys = [
      ...new Set(parseLanguageString(myProfile?.learns).map((lang) => languageKey(lang.name))),
    ];
    return keys.map((value) => ({ value, label: languageLabel(value) }));
  }, [myProfile, languageLabel]);

  // Todos os filtros se somam (E) — inclusive entre os idiomas de "Fala":
  // a pessoa precisa falar TODOS os escolhidos. A ordem por % de match vem
  // de usePartners.
  const filteredPartners = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();

    return partners.filter((partner) => {
      if (speaksList.length > 0) {
        const spoken = spokenLanguageKeys(partner);
        if (!speaksList.every((key) => spoken.includes(key))) return false;
      }
      if (countryFilter && partner.country !== countryFilter) return false;
      if (!term) return true;
      return (
        partner.full_name?.toLowerCase().includes(term) ||
        partner.hub?.toLowerCase().includes(term) ||
        partner.speaks?.toLowerCase().includes(term) ||
        partner.learns?.toLowerCase().includes(term)
      );
    });
  }, [partners, searchTerm, speaksList, countryFilter]);

  // =========================
  // SOLICITAÇÕES (contadores do acordeon)
  // =========================
  // O número é a quantidade de itens da lista. Recebidas só tem pendentes;
  // Enviadas mostra também as não aceitas e expiradas (mais recentes primeiro).
  const pendingReceivedCount = receivedRequests.length;
  const sortedSentRequests = useMemo(
    () => [...sentRequests].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)),
    [sentRequests],
  );

  const formatRequestDate = (iso) =>
    iso
      ? new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "short", year: "numeric" }).format(
          new Date(iso),
        )
      : "";

  const toggleRequests = (type) =>
    setOpenRequests((prev) => ({ ...prev, [type]: !prev[type] }));

  // =========================
  // FAVORITAR CONEXÃO
  // =========================
  // A coluna que guarda o favorito depende do lado do usuário logado na
  // linha de connection_requests (sender ou receiver).
  const isFavoritedByMe = useCallback(
    (conn) => {
      if (!currentUser) return false;
      return conn.sender_id === currentUser.id
        ? !!conn.favorited_by_sender
        : !!conn.favorited_by_receiver;
    },
    [currentUser],
  );

  const sortedConnections = useMemo(() => {
    return [...connections].sort(
      (a, b) => (isFavoritedByMe(b) ? 1 : 0) - (isFavoritedByMe(a) ? 1 : 0),
    );
  }, [connections, isFavoritedByMe]);

  const handleToggleFavorite = async (conn) => {
    if (!currentUser) return;

    const isSender = conn.sender_id === currentUser.id;
    const column = isSender ? "favorited_by_sender" : "favorited_by_receiver";
    const newValue = !isFavoritedByMe(conn);

    try {
      // Mesmo padrão das outras mutações de connection_requests: reconsulta
      // via .select() e só considera sucesso se a linha voltou (RLS pode
      // bloquear o update silenciosamente, sem gerar "error").
      const { data: updated, error } = await supabase
        .from("connection_requests")
        .update({ [column]: newValue })
        .eq("id", conn.id)
        .select();

      if (error) throw error;

      if (!updated || updated.length === 0) {
        throw new Error("Não foi possível favoritar (permissão negada).");
      }

      setConnections((prev) =>
        prev.map((c) => (c.id === conn.id ? { ...c, [column]: newValue } : c)),
      );
    } catch (err) {
      console.error("Erro ao favoritar conexão:", err);
      notifyError(t("modal.swal.errorTitle"), t("page.favoriteError"));
    }
  };

  // =========================
  // CANCELAR SOLICITAÇÃO ENVIADA
  // =========================
  const handleCancelSentRequest = async (requestId) => {
    try {
      // .select() devolve as linhas realmente apagadas — se vier vazio, o RLS
      // bloqueou o delete e não devemos tratar isso como sucesso.
      const { data: deleted, error } = await supabase
        .from("connection_requests")
        .delete()
        .eq("id", requestId)
        .select();

      if (error) throw error;

      if (!deleted || deleted.length === 0) {
        throw new Error("Não foi possível cancelar (permissão negada).");
      }

      setSentRequests((prev) => prev.filter((req) => req.id !== requestId));
    } catch (err) {
      console.error("Erro ao cancelar solicitação:", err);
      notifyError(t("modal.swal.errorTitle"), t("modal.swal.cancelErrorText"));
    }
  };

  // =========================
  // SINCRONIZAR MUDANÇAS VINDAS DO MODAL
  // =========================
  const handleConnectionChange = (row) => {
    if (!row || !currentUser) return;

    // Cancelamento ou rejeição: remove a linha de onde quer que ela esteja
    if (row._removed) {
      setSentRequests((prev) => prev.filter((r) => r.id !== row.id));
      setReceivedRequests((prev) => prev.filter((r) => r.id !== row.id));
      setConnections((prev) => prev.filter((c) => c.id !== row.id));
      return;
    }

    // Aceita (match mútuo ou revisão manual): sai das pendências e passa a
    // existir só em "Minhas Conexões" — não duplica a mesma conexão nas duas telas
    if (row.status === "aceito") {
      setSentRequests((prev) => prev.filter((r) => r.id !== row.id));
      setReceivedRequests((prev) => prev.filter((r) => r.id !== row.id));

      // Quem aceita é sempre o receiver_id da linha (aceite manual ou match
      // mútuo funcionam assim) — a outra pessoa é o sender, cujo perfil já
      // temos em memória vindo do modal que disparou essa mudança.
      const otherProfile =
        [selectedPartner, reviewingRequest?.sender].find(
          (p) => p && p.id === row.sender_id,
        ) || null;

      setConnections((prev) => {
        const exists = prev.some((c) => c.id === row.id);
        if (exists) {
          return prev.map((c) => (c.id === row.id ? { ...c, ...row } : c));
        }
        if (!otherProfile) return prev;
        return [...prev, { ...row, otherProfile }];
      });

      return;
    }

    // Nova solicitação pendente enviada por mim
    if (row.sender_id === currentUser.id) {
      setSentRequests((prev) => {
        const exists = prev.some((r) => r.id === row.id);
        if (exists) {
          return prev.map((r) => (r.id === row.id ? { ...r, ...row } : r));
        }
        return [
          ...prev,
          {
            ...row,
            receiver: selectedPartner
              ? {
                  id: selectedPartner.id,
                  full_name: selectedPartner.full_name,
                  hub: selectedPartner.hub,
                  country: selectedPartner.country,
                  speaks: selectedPartner.speaks,
                  learns: selectedPartner.learns,
                  interests: selectedPartner.interests,
                  description: selectedPartner.description,
                  photo_url: selectedPartner.photo_url,
                }
              : undefined,
          },
        ];
      });
    }

    // Pedido recebido por mim: recusado sai da lista; pendente entra/atualiza
    if (row.receiver_id === currentUser.id && row.status !== "pendente") {
      setReceivedRequests((prev) => prev.filter((r) => r.id !== row.id));
      return;
    }

    if (row.receiver_id === currentUser.id) {
      setReceivedRequests((prev) => {
        const exists = prev.some((r) => r.id === row.id);
        if (exists) {
          return prev.map((r) => (r.id === row.id ? { ...r, ...row } : r));
        }
        return [
          ...prev,
          {
            ...row,
            sender: selectedPartner
              ? {
                  id: selectedPartner.id,
                  full_name: selectedPartner.full_name,
                  hub: selectedPartner.hub,
                  country: selectedPartner.country,
                  speaks: selectedPartner.speaks,
                  learns: selectedPartner.learns,
                  interests: selectedPartner.interests,
                  description: selectedPartner.description,
                  photo_url: selectedPartner.photo_url,
                }
              : undefined,
          },
        ];
      });
    }
  };

  // =========================
  // CONECTAR (ABRIR MODAL)
  // =========================
  const handleConnectClick = (partner, { withRequestForm = false } = {}) => {
    if (isProfileIncomplete) {
      confirmAction({
        title: t("page.restrictedAccess.title"),
        text: t("page.restrictedAccess.text"),
        icon: "warning",
        confirmText: t("page.restrictedAccess.completeProfile"),
        cancelText: t("page.restrictedAccess.notNow"),
      }).then((result) => {
        if (result.isConfirmed) {
          navigate("/profile?edit=1");
        }
      });
    } else {
      // Pedido recebido esperando resposta: abre direto com Aceitar/recusar
      const received = receivedRequests.find((r) => r.sender_id === partner.id);
      if (received) {
        setReviewingRequest(received);
        return;
      }
      setOpenWithRequestForm(withRequestForm);
      setModalOpenCount((count) => count + 1);
      setSelectedPartner(partner);
    }
  };

  // Estado do botão do card do Explorar
  const getExploreAction = (partner) => {
    if (connections.some((c) => c.otherProfile?.id === partner.id)) {
      return { state: "connected", onClick: () => navigate(`/messages/${partner.id}`) };
    }
    const sent = sentRequests.find((r) => r.receiver_id === partner.id);
    if (sent?.status === "pendente") {
      return { state: "pending", onClick: () => handleConnectClick(partner) };
    }
    return {
      state: "invite",
      onClick: () => handleConnectClick(partner, { withRequestForm: true }),
    };
  };

  // =========================
  // LISTAS DE SOLICITAÇÕES (conteúdo do acordeon)
  // =========================
  const renderSentList = () =>
    sentRequests.length === 0 ? (
      <p className="empty-requests">{t("page.noSentRequests")}</p>
    ) : (
      <ul className="request-list">
        {sortedSentRequests.map((req) => {
          const flagUrl = getFlagUrl(req.receiver?.country);

          return (
            <li key={req.id} className="request-item request-item--stacked">
              <div className="request-info">
                <PersonAvatar
                  photoUrl={req.receiver?.photo_url}
                  seed={req.receiver?.id}
                  name={req.receiver?.full_name}
                  size={40}
                />
                <div className="request-name-block">
                  <div className="request-name-row">
                    {flagUrl && <img src={flagUrl} alt="" className="request-flag" />}
                    <strong title={req.receiver?.full_name || t("page.defaultUserName")}>
                      {req.receiver?.full_name || t("page.defaultUserName")}
                    </strong>
                  </div>
                  <span>
                    {t("page.sentOn", { date: formatRequestDate(req.created_at) })}
                  </span>
                </div>
              </div>
              {req.message && <p className="request-message">{req.message}</p>}
              <div className="request-actions">
                <span className={`partners-status-badge status-${req.status}`}>
                  {t(SENT_STATUS_LABELS[req.status] || "page.sentStatus.notAccepted")}
                </span>
                {req.status === "pendente" && (
                  <button
                    className="btn btn-danger"
                    onClick={() => handleCancelSentRequest(req.id)}
                  >
                    {t("page.cancel")}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    );

  const renderReceivedList = () =>
    receivedRequests.length === 0 ? (
      <p className="empty-requests">{t("page.noReceivedRequests")}</p>
    ) : (
      <ul className="request-list">
        {receivedRequests.map((req) => {
          const flagUrl = getFlagUrl(req.sender?.country);

          return (
            <li key={req.id} className="request-item request-item--stacked">
              <div className="request-info">
                <PersonAvatar
                  photoUrl={req.sender?.photo_url}
                  seed={req.sender?.id}
                  name={req.sender?.full_name}
                  size={40}
                />
                <div className="request-name-block">
                  <div className="request-name-row">
                    {flagUrl && <img src={flagUrl} alt="" className="request-flag" />}
                    <strong title={req.sender?.full_name || t("page.defaultUserName")}>
                      {req.sender?.full_name || t("page.defaultUserName")}
                    </strong>
                  </div>
                  <span>{req.sender?.hub || t("card.hub")}</span>
                </div>
              </div>
              {/* Pedidos antigos (antes da mensagem obrigatória) não têm */}
              {req.message && <p className="request-message">{req.message}</p>}
              <div className="request-actions">
                <button
                  className="btn btn-ghost"
                  onClick={() => setReviewingRequest(req)}
                >
                  {t("page.viewRequest")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    );

  const requestGroups = [
    {
      type: "received",
      label: t("page.receivedCount", { count: pendingReceivedCount }),
      highlight: pendingReceivedCount > 0,
      renderList: renderReceivedList,
    },
    {
      type: "sent",
      label: t("page.sentCount", { count: sentRequests.length }),
      highlight: false,
      renderList: renderSentList,
    },
  ];

  return (
    <DashboardLayout>
      {/* ========================= */}
      {/* ABAS */}
      {/* ========================= */}
      <div className="partners-tabs" role="tablist">
        {TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            className={`partners-tab ${activeTab === tab ? "partners-tab--active" : ""}`}
            onClick={() => activeTab !== tab && switchTab(tab)}
          >
            {tab === "connections" ? t("page.myConnections") : t("page.exploreNetwork")}
          </button>
        ))}
      </div>

      {activeTab === null && (
        <div className="state-message state-message--loading">
          <p>{t("page.loading")}</p>
        </div>
      )}

      {/* ========================= */}
      {/* ABA: MINHAS CONEXÕES */}
      {/* ========================= */}
      {activeTab === "connections" && (
        <div className="connections-panel">
          {/* NÚMEROS: conexões, com quantas já praticou, pedidos esperando */}
          <ConnectionStatsPills
            count={connections.length}
            practicedCount={
              connections.filter((c) => practicedPartnerIds?.has(c.otherProfile?.id)).length
            }
            waitingCount={receivedRequests.length}
            loading={!requestsLoaded || !practicedPartnerIds}
          />

          {/* SOLICITAÇÕES (acordeon, fechado por padrão) */}
          <section className="requests-accordion">
            <h3 className="partners-subsection-title">{t("page.requestsSection")}</h3>

            {/* Recebidas e Enviadas lado a lado no desktop; cada uma abre sozinha */}
            <div className="requests-accordion-columns">
              {requestGroups.map((group) => {
                const isOpen = openRequests[group.type];
                return (
                  <div key={group.type} className="requests-accordion-item">
                    <button
                      type="button"
                      className="requests-accordion-toggle"
                      aria-expanded={isOpen}
                      onClick={() => toggleRequests(group.type)}
                    >
                      <span
                        className={`requests-accordion-label ${group.highlight ? "requests-accordion-label--highlight" : ""}`}
                      >
                        {group.label}
                      </span>
                      <ChevronDown
                        size={18}
                        className={`requests-accordion-chevron ${isOpen ? "requests-accordion-chevron--open" : ""}`}
                      />
                    </button>
                    {isOpen && (
                      <div className="requests-accordion-panel">
                        {group.renderList()}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* GRADE DE CONEXÕES (mesmo card do Explorar) */}
          {connections.length === 0 ? (
            <div className="connections-empty">
              <p>{t("page.noConnections")}</p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => switchTab("explore")}
              >
                <Compass size={18} />
                {t("page.exploreNetwork")}
              </button>
            </div>
          ) : (
            <>
              <ul className="connections-grid">
                {sortedConnections.map((conn) => {
                  // A lista do Explorar (já carregada) traz o % de match e a
                  // ordem dos idiomas que combinam; sem ela, fica o perfil da
                  // conexão como veio do banco
                  const other = conn.otherProfile
                    ? { ...conn.otherProfile, ...partnersById.get(conn.otherProfile.id) }
                    : {};

                  return (
                    <li key={conn.id}>
                      <ExplorePartnerCard
                        partner={other}
                        onOpen={() => {
                          if (!other.id) return;
                          setOpenWithRequestForm(false);
                          setModalOpenCount((count) => count + 1);
                          setSelectedPartner(other);
                        }}
                        action={{
                          state: "connected",
                          onClick: () => other.id && navigate(`/messages/${other.id}`),
                        }}
                        onLogSession={() =>
                          navigate("/sessions", {
                            state: { preselectedPartnerId: other.id },
                          })
                        }
                        favorite={{
                          active: isFavoritedByMe(conn),
                          onToggle: () => handleToggleFavorite(conn),
                        }}
                      />
                    </li>
                  );
                })}
              </ul>

              {/* CONVITE PARA EXPLORAR A REDE — mesmo formato do ReportBanner
                  logo abaixo, com as cores invertidas */}
              <div className="explore-invite-banner">
                <Compass className="explore-invite-decor" />
                <div className="explore-invite-content">
                  <div className="explore-invite-text">
                    <h2>{t("page.exploreInviteTitle")}</h2>
                    <p>{t("page.exploreInviteText")}</p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-accent explore-invite-cta"
                    onClick={() => switchTab("explore")}
                  >
                    <Compass width={28} height={28} />
                    {t("page.exploreNetwork")}
                  </button>
                </div>
              </div>
            </>
          )}

          {/* BANNER: REPORTAR PROBLEMA (só nesta aba) */}
          <ReportBanner onReportClick={() => setShowReportModal(true)} />
        </div>
      )}

      {/* ========================= */}
      {/* ABA: EXPLORAR A REDE */}
      {/* ========================= */}
      {activeTab === "explore" && (
        <>
          <ExploreFilters
            shortcuts={learnShortcuts}
            speaksOptions={speaksOptions}
            countryOptions={countryOptions}
            selectedSpeaks={selectedSpeaks}
            country={countryFilter}
            searchTerm={searchTerm}
            hasActiveFilters={hasActiveFilters}
            onSpeaksChange={setSpeaks}
            onChange={updateFilter}
            onClear={clearFilters}
          />

          {!loading && !error && partners.length > 0 && (
            <p className="explore-results-count">
              {t("explore.results", { count: filteredPartners.length })}
            </p>
          )}

          <div className="partners-grid">
            {loading && (
              <div className="state-message state-message--loading">
                <p>{t("page.loading")}</p>
              </div>
            )}

            {error && (
              <div className="state-message state-message--error">
                <p>{t("page.loadError", { error })}</p>
              </div>
            )}

            {!loading && !error && filteredPartners.length === 0 && (
              <div className="state-message state-message--empty">
                <p>
                  {partners.length === 0
                    ? t("page.noResults")
                    : t("explore.noMatches")}
                </p>
              </div>
            )}

            {!loading &&
              !error &&
              filteredPartners.map((partner) => (
                <ExplorePartnerCard
                  key={partner.id}
                  partner={partner}
                  onOpen={() => handleConnectClick(partner)}
                  action={getExploreAction(partner)}
                />
              ))}
          </div>
        </>
      )}

      <PartnerModal
        key={modalOpenCount}
        partner={selectedPartner}
        currentUser={currentUser}
        myProfile={myProfile}
        openRequestForm={openWithRequestForm}
        onClose={() => setSelectedPartner(null)}
        onConnectionChange={handleConnectionChange}
      />

      <PartnerModal
        mode="review"
        partner={reviewingRequest?.sender}
        request={reviewingRequest}
        currentUser={currentUser}
        onClose={() => setReviewingRequest(null)}
        onConnectionChange={handleConnectionChange}
      />

      {showReportModal && (
        <ReportIssueModal onClose={() => setShowReportModal(false)} />
      )}
    </DashboardLayout>
  );
};

export default FindPartners;