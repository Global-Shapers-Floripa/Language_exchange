import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Bell,
  X,
  UserPlus,
  UserCheck,
  UserX,
  CalendarClock,
  CalendarCheck,
  CalendarX,
  AlarmClock,
  ClipboardCheck,
  MessageCircle,
  Globe2,
  EyeOff,
  PartyPopper,
  CalendarSync,
  UserRoundCheck,
} from "lucide-react";
import {
  useNotifications,
  openNotifications,
  ensureNotificationProfiles,
} from "../../hooks/useNotifications";
import "./NotificationBell.css";

// Sininho do cabeçalho (DashboardLayout): bolinha com os itens que surgiram
// depois do último "visto" (abrir o painel zera) e o painel com a lista (dropdown no computador, painel de
// baixo para cima no celular). A lista vem de useNotifications.js.

const TYPE_ICONS = {
  connectionRequest: UserPlus,
  connectionRequestReminder: UserPlus,
  connectionNotAvailable: UserX,
  callInvite: CalendarClock,
  unreadMessages: MessageCircle,
  sessionApproval: Globe2,
  didYouPractice: ClipboardCheck,
  callSoon: AlarmClock,
  connectionAccepted: UserCheck,
  sessionApproved: Globe2,
  sessionDeclined: EyeOff,
  callAccepted: CalendarCheck,
  callDeclined: CalendarX,
  eventNew: PartyPopper,
  eventCancelled: CalendarX,
  eventRescheduled: CalendarSync,
  eventSoon: AlarmClock,
  pendingSignups: UserRoundCheck,
};

// =========================
// TEXTOS
// =========================
const formatRelativeTime = (time, locale, t) => {
  const diffSeconds = Math.round((time - Date.now()) / 1000);
  if (Math.abs(diffSeconds) < 60) return t("notifications.justNow");

  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const units = [
    ["year", 365 * 24 * 3600],
    ["month", 30 * 24 * 3600],
    ["week", 7 * 24 * 3600],
    ["day", 24 * 3600],
    ["hour", 3600],
    ["minute", 60],
  ];
  const [unit, seconds] = units.find(([, s]) => Math.abs(diffSeconds) >= s);
  return rtf.format(Math.round(diffSeconds / seconds), unit);
};

const itemText = (item, t, locale) => {
  const name = item.person?.full_name || t("partnerFallbackName");

  if (item.type === "callSoon") {
    const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(
      new Date(item.extra.start),
    );
    return t(item.extra.isToday ? "notifications.items.callSoonToday" : "notifications.items.callSoonTomorrow", {
      name,
      time,
    });
  }
  // Eventos: não têm pessoa, o texto usa o título e a data/hora
  if (item.type.startsWith("event")) {
    const start = new Date(item.extra.start);
    const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(start);
    const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(start);
    const vars = { title: item.extra.title, time, date };
    if (item.type === "eventSoon") {
      let key = "eventSoonTomorrow";
      if (item.extra.started) key = "eventSoonNow";
      else if (item.extra.isToday) key = "eventSoonToday";
      return t(`notifications.items.${key}`, vars);
    }
    return t(`notifications.items.${item.type}`, vars);
  }
  if (item.type === "pendingSignups") {
    return t("notifications.items.pendingSignups", { count: item.extra.count });
  }
  if (item.type === "unreadMessages") {
    return t("notifications.items.unreadMessages", { name, count: item.extra.count });
  }
  return t(`notifications.items.${item.type}`, { name });
};

const NotificationBell = () => {
  const { t, i18n } = useTranslation("dashboard");
  const { loaded, seenAt, pending, news, badgeCount, missingChatProfiles } = useNotifications();
  const [open, setOpen] = useState(false);
  // "Visto" de ANTES de abrir: os itens que eram novos continuam destacados
  // enquanto o painel está aberto, mesmo depois de marcados como vistos
  const [highlightAfter, setHighlightAfter] = useState(0);
  const wrapperRef = useRef(null);
  const buttonRef = useRef(null);
  const panelRef = useRef(null);

  // Nome e foto de quem mandou mensagem (o resumo do chat traz só o id)
  const missingKey = missingChatProfiles.join(",");
  useEffect(() => {
    if (missingKey) ensureNotificationProfiles(missingKey.split(","));
  }, [missingKey]);

  // =========================
  // ABRIR / FECHAR
  // =========================
  const close = useCallback(({ returnFocus = true } = {}) => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  const toggle = () => {
    if (open) {
      close();
      return;
    }
    setHighlightAfter(seenAt ? new Date(seenAt).getTime() : 0);
    setOpen(true);
    openNotifications();
  };

  // Esc fecha; clique/toque fora fecha (no celular, o fundo escuro também)
  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (e) => {
      if (e.key === "Escape") close();
    };
    const handlePointerDown = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        close({ returnFocus: false });
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, [open, close]);

  // Foco vai para o painel ao abrir (leitor de tela anuncia o título)
  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  // Setas ↑/↓ andam entre os itens
  const handlePanelKeyDown = (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const links = [...(panelRef.current?.querySelectorAll(".notif-item") || [])];
    if (links.length === 0) return;
    e.preventDefault();
    const index = links.indexOf(document.activeElement);
    const next =
      e.key === "ArrowDown"
        ? links[(index + 1) % links.length]
        : links[(index - 1 + links.length) % links.length];
    next.focus();
  };

  // =========================
  // RENDER
  // =========================
  const badgeLabel = badgeCount > 9 ? "9+" : String(badgeCount);
  const empty = loaded && pending.length === 0 && news.length === 0;

  const renderItem = (item) => {
    const Icon = TYPE_ICONS[item.type] || Bell;
    const highlighted = item.arrivedAt > highlightAfter;
    return (
      <li key={item.key}>
        <Link
          to={item.to}
          className={`notif-item${highlighted ? " notif-item--new" : ""}`}
          onClick={() => close({ returnFocus: false })}
        >
          <span className={`notif-item-icon notif-item-icon--${item.isNews ? "news" : "pending"}`}>
            <Icon size={18} aria-hidden="true" />
          </span>
          <span className="notif-item-body">
            <span className="notif-item-text">{itemText(item, t, i18n.language)}</span>
            {/* Mensagem do pedido de conexão (texto puro, cortado no CSS) */}
            {item.extra?.message && <span className="notif-item-quote">{item.extra.message}</span>}
            <span className="notif-item-time">{formatRelativeTime(item.time, i18n.language, t)}</span>
          </span>
          {highlighted && (
            <span className="notif-item-dot">
              <span className="notif-sr-only">{t("notifications.newLabel")}</span>
            </span>
          )}
        </Link>
      </li>
    );
  };

  return (
    <div className="notif-bell" ref={wrapperRef}>
      <button
        ref={buttonRef}
        type="button"
        className="notif-bell-btn"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          badgeCount > 0
            ? t("notifications.openWithCount", { count: badgeCount })
            : t("notifications.open")
        }
      >
        <Bell size={26} aria-hidden="true" />
        {badgeCount > 0 && (
          <span className="notif-bell-badge" aria-hidden="true">
            {badgeLabel}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="notif-backdrop" onClick={() => close()} aria-hidden="true" />
          <div
            ref={panelRef}
            className="notif-panel"
            role="dialog"
            aria-labelledby="notif-panel-title"
            tabIndex={-1}
            onKeyDown={handlePanelKeyDown}
          >
            <div className="notif-panel-header">
              <h2 id="notif-panel-title" className="notif-panel-title">
                {t("notifications.title")}
              </h2>
              <button
                type="button"
                className="notif-panel-close"
                onClick={() => close()}
                aria-label={t("notifications.close")}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="notif-panel-body">
              {!loaded && pending.length === 0 && news.length === 0 && (
                <p className="notif-panel-message">{t("notifications.loading")}</p>
              )}

              {empty && <p className="notif-panel-message notif-panel-empty">{t("notifications.empty")}</p>}

              {pending.length > 0 && (
                <section aria-labelledby="notif-pending-title">
                  <h3 id="notif-pending-title" className="notif-group-title">
                    {t("notifications.pendingTitle")}
                  </h3>
                  <ul className="notif-list">{pending.map(renderItem)}</ul>
                </section>
              )}

              {news.length > 0 && (
                <section aria-labelledby="notif-news-title">
                  <h3 id="notif-news-title" className="notif-group-title">
                    {t("notifications.newsTitle")}
                  </h3>
                  <ul className="notif-list">{news.map(renderItem)}</ul>
                </section>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default NotificationBell;
