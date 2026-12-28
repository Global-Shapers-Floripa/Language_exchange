import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { supabase } from "../../services/supabaseClient";
import { Send, Video, Activity, TrendingDown, X } from "lucide-react";

// =========================
// ABA "FUNIL" DO ADMIN
// =========================
// Números vêm prontos do banco (RPC admin_funnel_stats, só admin) — ver
// supabase/migrations/20261218120000_admin_funnel.sql. Contas E2E-TEST já
// ficam de fora lá. "Ver quem parou aqui" chama admin_funnel_people.

// Ordem das etapas = ordem das chaves em steps (mesmos nomes do SQL)
const FUNNEL_STEPS = [
  "signed_up",
  "confirmed",
  "approved",
  "profile_complete",
  "sent_request",
  "has_connection",
  "call_scheduled",
  "first_session",
  "repeat_session",
];

// Filtro de período pela data de cadastro (days null = desde sempre)
const PERIODS = [
  { key: "last7", days: 7 },
  { key: "last30", days: 30 },
  { key: "last90", days: 90 },
  { key: "all", days: null },
];

const PEOPLE_LIMIT = 200;

const sinceFor = (periodKey) => {
  const days = PERIODS.find((p) => p.key === periodKey)?.days;
  return days ? new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString() : null;
};

// Etapa com a maior queda RELATIVA em relação à anterior (só quedas reais)
const findBiggestDrop = (steps) => {
  let biggest = null;
  let biggestRatio = 0;
  FUNNEL_STEPS.forEach((step, index) => {
    if (index === 0) return;
    const prev = steps[FUNNEL_STEPS[index - 1]] || 0;
    const current = steps[step] || 0;
    if (prev <= 0 || current >= prev) return;
    const ratio = (prev - current) / prev;
    if (ratio > biggestRatio) {
      biggestRatio = ratio;
      biggest = step;
    }
  });
  return biggest;
};

const AdminFunnel = ({ users, onOpenUser }) => {
  const { t, i18n } = useTranslation("dashboard");
  const { t: tp } = useTranslation("partners");
  const lang = i18n.resolvedLanguage || i18n.language;

  const [period, setPeriod] = useState("all");
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  // Lista "Ver quem parou aqui"
  const [peopleStep, setPeopleStep] = useState(null);
  const [people, setPeople] = useState([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [peopleError, setPeopleError] = useState(false);

  // =========================
  // CARREGAR NÚMEROS
  // =========================
  useEffect(() => {
    let cancelled = false;

    const loadStats = async () => {
      try {
        setLoading(true);
        setError(false);
        const { data, error: rpcError } = await supabase.rpc("admin_funnel_stats", {
          p_since: sinceFor(period),
        });
        if (rpcError) throw rpcError;
        if (!cancelled) setStats(data);
      } catch (err) {
        console.error("Erro ao carregar o funil:", err);
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadStats();
    return () => {
      cancelled = true;
    };
  }, [period, reloadKey]);

  // =========================
  // LISTA DE QUEM PAROU
  // =========================
  const openPeople = async (step) => {
    setPeopleStep(step);
    setPeople([]);
    setPeopleError(false);
    try {
      setPeopleLoading(true);
      const { data, error: rpcError } = await supabase.rpc("admin_funnel_people", {
        p_step: step,
        p_since: sinceFor(period),
      });
      if (rpcError) throw rpcError;
      setPeople(data || []);
    } catch (err) {
      console.error("Erro ao carregar quem parou na etapa:", err);
      setPeopleError(true);
    } finally {
      setPeopleLoading(false);
    }
  };

  const closePeople = () => setPeopleStep(null);

  useEffect(() => {
    if (!peopleStep) return;
    const onKey = (e) => {
      if (e.key === "Escape") setPeopleStep(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [peopleStep]);

  // =========================
  // FORMATAÇÃO
  // =========================
  const formatNumber = (value, digits = 0) =>
    new Intl.NumberFormat(lang, { maximumFractionDigits: digits }).format(value);

  const formatPercent = (value) =>
    value === null || value === undefined ? "—" : `${formatNumber(value, 1)}%`;

  const formatDate = (value) =>
    value ? new Date(value).toLocaleDateString(lang) : "—";

  // Abre o perfil no modal do Admin, se a pessoa estiver na lista carregada
  const usersById = new Map((users || []).map((u) => [u.id, u]));

  // =========================
  // RENDER
  // =========================
  const periodFilter = (
    <div className="admin-funnel-toolbar">
      <h3 className="admin-funnel-title">{t("adminPage.funnel.title")}</h3>
      <div className="admin-status-filter" role="group" aria-label={t("adminPage.funnel.filterLabel")}>
        {PERIODS.map(({ key }) => (
          <button
            key={key}
            type="button"
            className={`admin-status-filter-btn ${period === key ? "active" : ""}`}
            aria-pressed={period === key}
            onClick={() => setPeriod(key)}
          >
            {t(`adminPage.funnel.filter.${key}`)}
          </button>
        ))}
      </div>
    </div>
  );

  if (loading && !stats) {
    return (
      <div className="admin-funnel">
        <div className="admin-funnel-card">
          {periodFilter}
          <div className="state-message state-message--loading">
            <p>{t("adminPage.funnel.loading")}</p>
          </div>
        </div>
      </div>
    );
  }

  if (error || !stats) {
    return (
      <div className="admin-funnel">
        <div className="admin-funnel-card">
          {periodFilter}
        </div>
        <div className="admin-funnel-error">
          <p>{t("adminPage.funnel.error")}</p>
          <button type="button" className="btn btn-secondary" onClick={() => setReloadKey((k) => k + 1)}>
            {t("adminPage.funnel.retry")}
          </button>
        </div>
      </div>
    );
  }

  const steps = stats.steps || {};
  const total = steps.signed_up || 0;
  const biggestDrop = findBiggestDrop(steps);
  const requests = stats.requests || {};
  const calls = stats.calls || {};
  const reasons = calls.not_practiced_reasons || [];
  const maxReason = Math.max(1, ...reasons.map((r) => r.count));
  const activity = stats.activity || {};

  return (
    <div className={`admin-funnel ${loading ? "admin-funnel--refreshing" : ""}`}>
      {/* FUNIL — uma linha por etapa, em grid (ver .admin-funnel-step no CSS) */}
      <div className="admin-funnel-card">
        {periodFilter}

        <ol className="admin-funnel-steps">
          {FUNNEL_STEPS.map((step, index) => {
            const count = steps[step] || 0;
            const prev = index > 0 ? steps[FUNNEL_STEPS[index - 1]] || 0 : null;
            const pctTotal = total > 0 ? (count / total) * 100 : 0;
            // Acima de 100% da anterior (ex.: quem só recebe pedido não
            // "envia") mostra só a % do total
            const showPrev = index > 0 && prev > 0 && count <= prev;
            const pctPrev = showPrev ? (count / prev) * 100 : null;
            const isBiggest = step === biggestDrop;

            return (
              <li
                key={step}
                className={`admin-funnel-step ${isBiggest ? "admin-funnel-step--biggest" : ""}`}
              >
                <span className="admin-funnel-rank">{String(index + 1).padStart(2, "0")}</span>
                <span className="admin-funnel-name">
                  <span className="admin-funnel-name-text">{t(`adminPage.funnel.steps.${step}`)}</span>
                  {isBiggest && (
                    <span className="admin-funnel-badge">
                      <TrendingDown size={11} />
                      {t("adminPage.funnel.biggestDrop")}
                    </span>
                  )}
                </span>
                <span className="admin-funnel-bar">
                  <span
                    className="admin-funnel-bar-fill"
                    style={{ width: `${Math.min(100, pctTotal)}%` }}
                  ></span>
                </span>
                <span className="admin-funnel-count">{formatNumber(count)}</span>
                {/* Etapa 1: colunas vazias, só para manter o alinhamento */}
                <span className="admin-funnel-pct">
                  {index > 0 && (
                    <>
                      {formatPercent(pctTotal)} {t("adminPage.funnel.ofTotal")}
                      {showPrev && (
                        <>
                          {" · "}
                          {formatPercent(pctPrev)} {t("adminPage.funnel.ofPrevious")}
                        </>
                      )}
                    </>
                  )}
                </span>
                <span className="admin-funnel-who">
                  {index > 0 && (
                    <button
                      type="button"
                      className="admin-funnel-who-btn"
                      onClick={() => openPeople(step)}
                    >
                      {t("adminPage.funnel.seeWhoStopped")}
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      </div>

      <p className="admin-funnel-note">{t("adminPage.funnel.periodNote")}</p>

      {/* CARTÕES: Pedidos / Calls / Atividade */}
      <div className="stats-grid admin-funnel-cards">
        <div className="card card--stat stat-card list-card">
          <div className="card-top">
            <h3>{t("adminPage.funnel.requests.title")}</h3>
            <Send size={20} className="admin-card-icon" aria-hidden="true" />
          </div>
          <ul>
            {[
              ["sent", requests.sent],
              ["accepted", requests.accepted],
              ["notNow", requests.not_now],
              ["blocks", requests.blocks],
              ["expired", requests.expired],
              ["waiting", requests.waiting],
            ].map(([key, value]) => (
              <li key={key}>
                <div className="list-item-content">
                  <span className="item-name">{t(`adminPage.funnel.requests.${key}`)}</span>
                  <span className="item-count">{formatNumber(value || 0)}</span>
                </div>
              </li>
            ))}
            <li className="admin-funnel-highlight">
              <div className="list-item-content">
                <span className="item-name">{t("adminPage.funnel.requests.acceptanceRate")}</span>
                <span className="item-count">{formatPercent(requests.acceptance_rate)}</span>
              </div>
            </li>
          </ul>
        </div>

        <div className="card card--stat stat-card list-card">
          <div className="card-top">
            <h3>{t("adminPage.funnel.calls.title")}</h3>
            <Video size={20} className="admin-card-icon" aria-hidden="true" />
          </div>
          <ul>
            {[
              ["proposed", calls.proposed],
              ["scheduled", calls.scheduled],
              ["becameSession", calls.became_session],
            ].map(([key, value]) => (
              <li key={key}>
                <div className="list-item-content">
                  <span className="item-name">{t(`adminPage.funnel.calls.${key}`)}</span>
                  <span className="item-count">{formatNumber(value || 0)}</span>
                </div>
              </li>
            ))}
          </ul>
          <h4 className="admin-funnel-subtitle">{t("adminPage.funnel.calls.whyNotPracticed")}</h4>
          {reasons.length === 0 ? (
            <p className="admin-funnel-empty">{t("adminPage.funnel.calls.noReasons")}</p>
          ) : (
            <ul>
              {reasons.map(({ reason, count }) => (
                <li key={reason}>
                  <div className="list-item-content">
                    <span className="item-name">{tp(`calls.notPracticedReasons.${reason}`)}</span>
                    <span className="item-count">{formatNumber(count)}</span>
                  </div>
                  <div className="list-bar">
                    <div
                      className="list-bar-fill dark"
                      style={{ width: `${(count / maxReason) * 100}%` }}
                    ></div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card card--stat stat-card list-card">
          <div className="card-top">
            <h3>{t("adminPage.funnel.activity.title")}</h3>
            <Activity size={20} className="admin-card-icon" aria-hidden="true" />
          </div>
          <ul>
            <li>
              <div className="list-item-content">
                <span className="item-name">{t("adminPage.funnel.activity.active7")}</span>
                <span className="item-count">{formatNumber(activity.active_7d || 0)}</span>
              </div>
            </li>
            <li>
              <div className="list-item-content">
                <span className="item-name">{t("adminPage.funnel.activity.active30")}</span>
                <span className="item-count">{formatNumber(activity.active_30d || 0)}</span>
              </div>
            </li>
            <li>
              <div className="list-item-content">
                <span className="item-name">{t("adminPage.funnel.activity.retention30")}</span>
                <span className="item-count">{formatPercent(activity.retention_30d)}</span>
              </div>
            </li>
            <li>
              <div className="list-item-content">
                <span className="item-name">{t("adminPage.funnel.activity.sessionsPerPracticer")}</span>
                <span className="item-count">
                  {stats.avg_sessions_per_practicer === null || stats.avg_sessions_per_practicer === undefined
                    ? "—"
                    : formatNumber(stats.avg_sessions_per_practicer, 1)}
                </span>
              </div>
            </li>
          </ul>
          <p className="admin-funnel-empty">
            {activity.tracking_since
              ? t("adminPage.funnel.activity.since", { date: formatDate(activity.tracking_since) })
              : t("adminPage.funnel.activity.noData")}
          </p>
        </div>
      </div>

      {/* MODAL: quem parou nesta etapa */}
      {peopleStep && (
        <div className="le-modal-overlay admin-modal-overlay" onClick={closePeople}>
          <div
            className="le-modal admin-funnel-people-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-funnel-people-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="btn btn-ghost btn-ghost--icon le-modal__close"
              onClick={closePeople}
              aria-label={t("adminPage.funnel.close")}
            >
              <X size={18} aria-hidden="true" />
            </button>
            <div className="le-modal__header">
              <h2 id="admin-funnel-people-title" className="le-modal__title">
                {t(`adminPage.funnel.steps.${peopleStep}`)}
              </h2>
            </div>
            <div className="le-modal__body">
              {peopleLoading ? (
                <p className="admin-funnel-empty">{t("adminPage.funnel.loading")}</p>
              ) : peopleError ? (
                <p className="admin-funnel-empty">{t("adminPage.funnel.error")}</p>
              ) : people.length === 0 ? (
                <p className="admin-funnel-empty">{t("adminPage.funnel.nobodyStopped")}</p>
              ) : (
                <>
                  {/* Rola pro lado dentro do bloco se não couber (celular) */}
                  <div className="admin-table-scroll">
                  <table className="admin-funnel-people-table">
                    <thead>
                      <tr>
                        <th>{t("adminPage.funnel.columns.name")}</th>
                        <th>{t("adminPage.funnel.columns.hub")}</th>
                        <th>{t("adminPage.funnel.columns.signedUp")}</th>
                        <th>{t("adminPage.funnel.columns.lastSeen")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {people.map((person) => {
                        const fullUser = usersById.get(person.id);
                        const name = person.full_name || "—";
                        return (
                          <tr key={person.id}>
                            <td>
                              {fullUser ? (
                                <button
                                  type="button"
                                  className="admin-funnel-person-link"
                                  onClick={() => {
                                    setPeopleStep(null);
                                    onOpenUser(fullUser);
                                  }}
                                >
                                  {name}
                                </button>
                              ) : (
                                name
                              )}
                            </td>
                            <td>{person.hub || "—"}</td>
                            <td>{formatDate(person.signed_up_at)}</td>
                            <td>{formatDate(person.last_seen_at)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  </div>
                  {people.length >= PEOPLE_LIMIT && (
                    <p className="admin-funnel-empty">{t("adminPage.funnel.peopleLimit")}</p>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminFunnel;
