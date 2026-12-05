import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Video, MessageCircle, FilePlus, CircleSlash } from "lucide-react";
import PersonAvatar from "../../components/common/PersonAvatar";
import { promptNotPracticed } from "../../components/common/notPracticedPrompt";
import { callSessionPrefill } from "../../hooks/useCallInvites";
import { formatCallDate } from "../../utils/calendar";

// =========================
// BLOCO "SUA PRÓXIMA CALL" (Início)
// =========================
// - pendingPractice: call que já passou e ainda espera o "Você praticou com
//   {nome}?" — tem prioridade e ocupa o lugar da próxima call.
// - nextCall: próxima call confirmada (até 1 h depois de começar).
// Os dois vêm de useHomeData. Datas sempre no fuso de quem vê.
// Layout: duas partes lado a lado (esquerda = título + pessoa; direita =
// data/hora, texto relativo e botões), empilhadas quando o card tem menos de
// ~460px (container query em dashboard.css).

// O texto relativo ("começa em 10 min") anda sozinho com a página aberta
const CLOCK_TICK_MS = 30_000;
const MINUTE_MS = 60_000;

const firstName = (fullName) => (fullName || "").trim().split(" ")[0];
const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// "19h" / "19h30" (pt), "7 PM" / "7:30 PM" (en), "19:00" (es)
const formatHour = (date, locale) => {
  const lang = (locale || "pt").slice(0, 2);
  const minutes = date.getMinutes();
  if (lang === "pt") {
    return `${date.getHours()}h${minutes ? String(minutes).padStart(2, "0") : ""}`;
  }
  if (lang === "en") {
    return new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: minutes ? "2-digit" : undefined,
    }).format(date);
  }
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
};

// "Qui, 11/12 · 19h"
const formatBigDate = (date, locale) => {
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short" })
    .format(date)
    .replace(/\.$/, "");
  const day = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit" }).format(date);
  return `${capitalize(weekday)}, ${day} · ${formatHour(date, locale)}`;
};

// Dias de calendário (no fuso local) entre hoje e a data
const calendarDaysFromToday = (date, now) => {
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((startOfDay(date) - startOfDay(new Date(now))) / (24 * 60 * MINUTE_MS));
};

const NextCallCard = ({ nextCall, pendingPractice, onRefresh }) => {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation("dashboard");
  const { t: tp } = useTranslation("partners");
  const { t: tc } = useTranslation("constants");
  const locale = i18n.language;
  const [clock, setClock] = useState(() => Date.now());
  const [savingOutcome, setSavingOutcome] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, []);

  const invite = pendingPractice || nextCall;
  if (!invite) return null;

  const person = invite.otherProfile;
  const languageNames = (invite.languages || "")
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean)
    .map((code) => tc(`languages.${code}`))
    .join(", ");
  const meta = [languageNames, tp("calls.minutes", { count: invite.duration_minutes })]
    .filter(Boolean)
    .join(" · ");

  // =========================
  // "VOCÊ PRATICOU COM {NOME}?"
  // =========================
  if (pendingPractice) {
    const handleLogSession = () =>
      navigate("/sessions", {
        state: {
          preselectedPartnerId: person?.id || null,
          prefill: callSessionPrefill(pendingPractice),
        },
      });

    return (
      <section className="home-next-call">
        <div className="home-next-call-body">
          <div className="home-next-call-main">
            <p className="home-kicker home-kicker--on-dark">{t("home.nextCall.title")}</p>
            <div className="home-next-call-person">
              <PersonAvatar
                photoUrl={person?.photo_url}
                seed={person?.id}
                name={person?.full_name}
                size={36}
              />
              <div>
                <strong className="home-next-call-question">
                  {tp("calls.didYouPractice", { name: firstName(person?.full_name) })}
                </strong>
                <span className="home-next-call-meta">
                  {`${formatCallDate(pendingPractice.chosen_time, locale)} · ${meta}`}
                </span>
              </div>
            </div>
          </div>
          <div className="home-next-call-side">
            <div className="home-next-call-actions">
              <button
                type="button"
                className="btn home-btn-orange"
                onClick={handleLogSession}
                disabled={savingOutcome}
              >
                <FilePlus size={16} aria-hidden="true" />
                {tp("calls.logSession")}
              </button>
              <button
                type="button"
                className="btn home-btn-outline-light"
                onClick={() =>
                  promptNotPracticed(pendingPractice, tp, {
                    onSaving: setSavingOutcome,
                    onRefresh,
                  })
                }
                disabled={savingOutcome}
              >
                <CircleSlash size={16} aria-hidden="true" />
                {tp("calls.notPracticed")}
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  // =========================
  // PRÓXIMA CALL CONFIRMADA
  // =========================
  const start = new Date(nextCall.chosen_time);
  const msToStart = start.getTime() - clock;
  const time = formatHour(start, locale);

  let relative;
  if (msToStart <= 0) {
    relative = t("home.nextCall.happeningNow");
  } else if (msToStart <= 60 * MINUTE_MS) {
    relative = t("home.nextCall.startsIn", { count: Math.ceil(msToStart / MINUTE_MS) });
  } else {
    const days = calendarDaysFromToday(start, clock);
    if (days <= 0) relative = t("home.nextCall.today", { time });
    else if (days === 1) relative = t("home.nextCall.tomorrow", { time });
    else relative = t("home.nextCall.inDays", { count: days });
  }

  return (
    <section className="home-next-call">
      <div className="home-next-call-body">
        <div className="home-next-call-main">
          <p className="home-kicker home-kicker--on-dark">{t("home.nextCall.title")}</p>
          <div className="home-next-call-person">
            <PersonAvatar
              photoUrl={person?.photo_url}
              seed={person?.id}
              name={person?.full_name}
              size={36}
            />
            <div>
              <strong className="home-next-call-name">{person?.full_name}</strong>
              <span className="home-next-call-meta">{meta}</span>
            </div>
          </div>
        </div>

        <div className="home-next-call-side">
          <div className="home-next-call-when">
            <span className="home-next-call-date">{formatBigDate(start, locale)}</span>
            <span
              className={`home-next-call-relative${msToStart <= 0 ? " home-next-call-relative--live" : ""}`}
            >
              {relative}
            </span>
          </div>

          <div className="home-next-call-actions">
            {nextCall.meeting_link ? (
              <a
                className="btn home-btn-orange"
                href={nextCall.meeting_link}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Video size={16} aria-hidden="true" />
                {t("home.nextCall.join")}
              </a>
            ) : (
              <button
                type="button"
                className="btn home-btn-orange"
                onClick={() => navigate("/sessions#calls")}
              >
                <Video size={16} aria-hidden="true" />
                {t("home.nextCall.join")}
              </button>
            )}
            <button
              type="button"
              className="btn home-btn-outline-light"
              onClick={() => navigate(`/messages/${person?.id}`)}
              disabled={!person?.id}
            >
              <MessageCircle size={16} aria-hidden="true" />
              {tp("card.actions.chat")}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};

export default NextCallCard;
