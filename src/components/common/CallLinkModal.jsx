import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ExternalLink, Shuffle, X } from "lucide-react";
import { notifySuccess } from "../../utils/alerts";
import { setCallMeetingLink } from "../../hooks/useCallInvites";
import { generateJitsiLink } from "../../utils/calendar";
import {
  GOOGLE_MEET_HOME_URL,
  MEETING_LINK_MAX_LENGTH,
  isValidMeetingLink,
  normalizeMeetingLink,
} from "../../utils/meetingLink";
import "./CallLinkModal.css";

// Erros de set_call_meeting_link (migrations 20261211120000_call_meeting_link.sql
// e 20261215120000_call_meeting_link_change.sql), reconhecidos pelo código —
// não pelo texto
const LINK_ERROR_KEYS = {
  CL422: "calls.linkInvalid",
  CL410: "callInvites.alreadyChanged",
  42501: "calls.linkNotConnected",
};

// =========================
// MODAL "LINK DA CALL" (criar ou editar)
// =========================
// Aberto pelo card de uma call confirmada (CallInviteCard): passos do Meet,
// atalho do Jitsi e o campo do link. Salvar usa a mesma RPC de antes
// (set_call_meeting_link) — serve tanto para o primeiro link quanto para
// trocar. Só é montado enquanto está aberto.
// - name: primeiro nome da outra pessoa (título)
// - onSaved: link gravado — o card recarrega
const CallLinkModal = ({ invite, name, onClose, onSaved }) => {
  const { t } = useTranslation("partners");
  const [draft, setDraft] = useState(invite.meeting_link || "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const isChange = Boolean(invite.meeting_link);

  // Esc fecha (menos com um Swal por cima)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key !== "Escape" || saving) return;
      if (document.querySelector(".swal2-container")) return;
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, saving]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const link = normalizeMeetingLink(draft);
    if (!isValidMeetingLink(link)) {
      setError(t("calls.linkInvalid"));
      return;
    }

    setError("");
    setSaving(true);
    try {
      await setCallMeetingLink(invite.id, link);
      onSaved?.();
      onClose();
      notifySuccess(undefined, t(isChange ? "calls.linkChanged" : "calls.linkSaved"));
    } catch (err) {
      console.error("Erro ao salvar link da call:", err);
      const key = LINK_ERROR_KEYS[err?.code];
      // Call mudou de estado (cancelada/terminou): recarrega o cartão
      if (err?.code === "CL410") onSaved?.();
      setError(t(key || "calls.errorGeneric"));
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      className="le-modal-overlay call-link-modal-overlay"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <form
        className="le-modal call-link-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="call-link-modal-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        noValidate
      >
        <div className="le-modal__header">
          <h2 id="call-link-modal-title" className="le-modal__title">
            {t("calls.linkModal.title", { name })}
          </h2>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-ghost--icon le-modal__close"
          onClick={onClose}
          disabled={saving}
          aria-label={t("calls.dismiss")}
        >
          <X size={20} />
        </button>

        <div className="le-modal__body">
          <ol className="call-link-modal-steps">
            <li>{t("calls.linkModal.step1")}</li>
            <li>{t("calls.linkModal.step2")}</li>
            <li>{t("calls.linkModal.step3")}</li>
          </ol>

          <div className="call-link-modal-shortcuts">
            <a
              className="btn btn-secondary"
              href={GOOGLE_MEET_HOME_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink size={15} aria-hidden="true" />
              {t("calls.linkModal.openMeet")}
            </a>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setDraft(generateJitsiLink());
                if (error) setError("");
              }}
              disabled={saving}
            >
              <Shuffle size={15} aria-hidden="true" />
              {t("calls.linkModal.useJitsi")}
            </button>
          </div>

          <label className="call-link-modal-field">
            <span>{t("calls.linkModal.label")}</span>
            <input
              className="input"
              type="url"
              inputMode="url"
              placeholder="https://meet.google.com/..."
              maxLength={MEETING_LINK_MAX_LENGTH}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (error) setError("");
              }}
              disabled={saving}
            />
          </label>
          {error && (
            <p className="call-link-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <div className="le-modal__footer">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            disabled={saving}
          >
            {t("calls.closeForm")}
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={saving || !draft.trim()}
          >
            {saving ? t("calls.savingLink") : t("calls.linkModal.save")}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
};

export default CallLinkModal;
