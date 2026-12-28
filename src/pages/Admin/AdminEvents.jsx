import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { notifySuccess, notifyError, notifyWarning } from "../../utils/alerts";
import { CalendarPlus, Pencil, Users, CircleSlash, ImagePlus, X } from "lucide-react";
import { supabase } from "../../services/supabaseClient";
import PersonAvatar from "../../components/common/PersonAvatar";
import ConfirmModal from "../../components/common/ConfirmModal";
import EventDetailsModal from "../../components/common/EventDetailsModal";
import { cardKeyHandler } from "../../components/common/eventCardKeys";
import { useSessionUserId } from "../../hooks/useSessionUserId";
import { useMediaQuery, ADMIN_MOBILE_QUERY } from "../../hooks/useMediaQuery";
import TagSelect from "../../components/common/TagSelect";
import { LANGUAGES, ALLOWED_PHOTO_TYPES, MAX_PHOTO_SIZE, MAX_UPLOAD_SANITY_SIZE } from "../../constants/languages";
import { compressImageFile } from "../../utils/imageResize";
import {
  EVENT_IMAGES_BUCKET,
  EVENT_IMAGE_JPEG_QUALITY,
  EVENT_IMAGE_MAX_DIMENSION,
  EVENT_MEET_URL_MAX_LENGTH,
  EVENT_RSVP_FIELDS,
  deleteEventRsvp,
  insertEventRsvp,
  brasiliaInputsToIso,
  buildEventImagePath,
  formatEventDuration,
  formatInBrasilia,
  getEventImageUrl,
  isEventPast,
  isValidEventMeetUrl,
  isoToBrasiliaInputs,
} from "../../utils/events";
import "./admin-events.css";

// =========================
// ABA "EVENTOS" DO ADMIN
// =========================
// Criar/editar/cancelar eventos e subir a foto dos passados. Evento pode
// ficar como RASCUNHO (published_at nulo: só admin vê, ninguém é avisado)
// até ser publicado — pelo formulário ou pelo botão "Publicar" da lista. Tabelas e
// regras: supabase/migrations/20261220120000_events.sql (só admin escreve;
// o banco também confere). Depois de salvar, chama a Edge Function
// notify-event (push): "published" ao publicar, "rescheduled" se a data/hora
// mudou, "cancelled" ao cancelar. O sininho não depende dela.

const TITLE_MAX = 120;
const DESCRIPTION_MAX = 1000;
const DURATION_MIN = 15;
const DURATION_MAX = 480;
const EVENT_FIELDS =
  "id, title, description, starts_at, duration_minutes, languages, meet_url, cover_path, photo_path, created_at, published_at, cancelled_at";

const emptyForm = {
  title: "",
  description: "",
  date: "",
  time: "",
  duration: 60,
  languages: [],
  meetUrl: "",
};

const todayInBrasilia = () => isoToBrasiliaInputs(new Date().toISOString()).date;

// Comprime e sobe uma imagem; devolve o caminho salvo no bucket
const uploadEventImage = async (file, kind) => {
  if (!ALLOWED_PHOTO_TYPES.includes(file.type) || file.size > MAX_UPLOAD_SANITY_SIZE) {
    throw new Error("IMAGE_INVALID");
  }
  const blob = await compressImageFile(file, {
    maxDimension: EVENT_IMAGE_MAX_DIMENSION,
    quality: EVENT_IMAGE_JPEG_QUALITY,
  });
  if (!blob || blob.size === 0 || blob.size > MAX_PHOTO_SIZE) throw new Error("IMAGE_INVALID");

  const path = buildEventImagePath(kind);
  const { error } = await supabase.storage
    .from(EVENT_IMAGES_BUCKET)
    .upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw error;
  return path;
};

// Best-effort: arquivo antigo que sobrar não quebra nada
const removeEventImage = async (path) => {
  if (!path) return;
  const { error } = await supabase.storage.from(EVENT_IMAGES_BUCKET).remove([path]);
  if (error) console.error("Erro ao remover imagem de evento:", error);
};

// Eventos (todos, inclusive cancelados) + quantas confirmações cada um tem
const fetchAdminEvents = async () => {
  const { data, error } = await supabase
    .from("events")
    .select(EVENT_FIELDS)
    .order("starts_at", { ascending: false });
  if (error) throw error;

  const counts = {};
  const ids = (data || []).map((e) => e.id);
  if (ids.length > 0) {
    const { data: rsvps, error: rsvpError } = await supabase
      .from("event_rsvps")
      .select("event_id")
      .in("event_id", ids);
    if (rsvpError) throw rsvpError;
    (rsvps || []).forEach((r) => {
      counts[r.event_id] = (counts[r.event_id] || 0) + 1;
    });
  }
  return { events: data || [], counts };
};

// Push via Edge Function; devolve true se deu certo
const notifyEvent = async (eventId, event) => {
  try {
    const { error } = await supabase.functions.invoke("notify-event", {
      body: { event_id: eventId, event },
    });
    if (error) throw error;
    return true;
  } catch (err) {
    console.error(`Erro ao avisar sobre o evento (${event}):`, err);
    return false;
  }
};

// =========================
// CAMPO DE IMAGEM (capa / foto do evento)
// =========================
// edit = { file, remove }: nada escolhido = mantém a imagem atual. "Trocar"
// guarda o arquivo novo (só sobe ao salvar); "Remover" marca para tirar.
// Sem nenhuma das duas, o salvar NÃO mexe em cover_path/photo_path.
const FORM_ID = "admin-events-form";
const EMPTY_IMAGE_EDIT = { file: null, remove: false };
const EMPTY_IMAGE_EDITS = { cover: EMPTY_IMAGE_EDIT, photo: EMPTY_IMAGE_EDIT };
const IMAGE_ACCEPT = ALLOWED_PHOTO_TYPES.filter((type) => type !== "image/gif").join(",");

const EventImageField = ({ label, hint, currentPath, edit, onChange, chooseLabel, changeLabel, removeLabel }) => {
  const inputRef = useRef(null);
  // Prévia do arquivo escolhido (a URL temporária é liberada ao trocar/sair)
  const filePreview = useMemo(() => (edit.file ? URL.createObjectURL(edit.file) : null), [edit.file]);
  useEffect(
    () => () => {
      if (filePreview) URL.revokeObjectURL(filePreview);
    },
    [filePreview],
  );

  const shownUrl = filePreview || (!edit.remove && currentPath ? getEventImageUrl(currentPath) : null);

  return (
    <div className="admin-events-cover-field">
      <span className="admin-events-label">{label}</span>
      <div className="admin-events-cover-preview">{shownUrl && <img src={shownUrl} alt="" />}</div>
      <div className="admin-events-cover-actions">
        <button type="button" className="btn btn-secondary" onClick={() => inputRef.current?.click()}>
          <ImagePlus size={16} aria-hidden="true" />
          {shownUrl ? changeLabel : chooseLabel}
        </button>
        {shownUrl && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              onChange({ file: null, remove: Boolean(currentPath) });
              if (inputRef.current) inputRef.current.value = "";
            }}
          >
            {removeLabel}
          </button>
        )}
      </div>
      {hint && <small className="admin-events-hint">{hint}</small>}
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_ACCEPT}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0] || null;
          if (file) onChange({ file, remove: false });
        }}
      />
    </div>
  );
};

const AdminEvents = () => {
  const { t, i18n } = useTranslation("dashboard");
  const { t: tc } = useTranslation("constants");
  const locale = i18n.language;
  const te = useCallback((key, vars) => t(`adminPage.events.${key}`, vars), [t]);

  const [events, setEvents] = useState([]);
  const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true);

  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState(null); // evento sendo editado
  const [imageEdits, setImageEdits] = useState(EMPTY_IMAGE_EDITS);
  // null | "draft" | "publish" (qual botão do formulário está salvando)
  const [saving, setSaving] = useState(null);

  const [cancelTarget, setCancelTarget] = useState(null);
  const [publishTarget, setPublishTarget] = useState(null);
  const [confirmedModal, setConfirmedModal] = useState(null); // { event, people, loading }
  const [photoBusyId, setPhotoBusyId] = useState(null);
  // Modal de detalhes: id do evento aberto + confirmações dele
  const [openEventId, setOpenEventId] = useState(null);
  const [detailRsvps, setDetailRsvps] = useState([]);
  const userId = useSessionUserId();
  // Celular: o formulário fica escondido atrás do botão "Criar evento" e
  // abre em tela cheia (também ao tocar em Editar). No computador ele
  // continua sempre aberto no topo da aba.
  const isMobile = useMediaQuery(ADMIN_MOBILE_QUERY);
  const [formOpen, setFormOpen] = useState(false);
  const showForm = !isMobile || formOpen;
  const formFullscreen = isMobile && formOpen;

  const photoInputRef = useRef(null);
  const photoTargetRef = useRef(null);

  const showError = useCallback(
    (key) => notifyError(te("errors.title"), te(`errors.${key}`)),
    [te],
  );

  const showSuccess = (titleKey, textKey) =>
    notifySuccess(te(titleKey), textKey ? te(textKey) : undefined);

  const showNotifyFailed = () => notifyWarning(te("notifyFailedTitle"), te("notifyFailed"));

  // =========================
  // BUSCAR
  // =========================
  // setState só dentro dos callbacks da promessa (regra do React para
  // buscas disparadas por efeito)
  const loadEvents = useCallback(
    () =>
      fetchAdminEvents()
        .then((result) => {
          setEvents(result.events);
          setCounts(result.counts);
        })
        .catch((err) => {
          console.error("Erro ao carregar eventos (admin):", err);
          showError("load");
        })
        .finally(() => setLoading(false)),
    [showError],
  );

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);


  const languageOptions = useMemo(
    () =>
      LANGUAGES.map((l) => l.code).sort((a, b) =>
        tc(`languages.${a}`).localeCompare(tc(`languages.${b}`), locale),
      ),
    [tc, locale],
  );

  // =========================
  // FORMULÁRIO
  // =========================
  const setField = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));

  const resetForm = () => {
    setForm(emptyForm);
    setEditing(null);
    setImageEdits(EMPTY_IMAGE_EDITS);
    setFormOpen(false);
  };

  // X do formulário em tela cheia: editando, cancela a edição; criando,
  // só fecha (o que já foi digitado fica guardado até salvar)
  const closeForm = () => {
    if (editing) resetForm();
    else setFormOpen(false);
  };

  const startEdit = (event) => {
    const { date, time } = isoToBrasiliaInputs(event.starts_at);
    setEditing(event);
    setForm({
      title: event.title,
      description: event.description || "",
      date,
      time,
      duration: event.duration_minutes,
      languages: event.languages || [],
      meetUrl: event.meet_url,
    });
    setImageEdits(EMPTY_IMAGE_EDITS);
    setFormOpen(true);
    // Pelo id (e não por ref): startEdit também é chamado pelos botões do modal
    document.getElementById(FORM_ID)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // Devolve a chave do erro, ou null se está tudo certo
  const validate = (startsAt) => {
    const title = form.title.trim();
    if (!title || title.length > TITLE_MAX) return "titleRequired";
    if (form.description.trim().length > DESCRIPTION_MAX) return "descriptionTooLong";
    if (!form.date || !form.time || Number.isNaN(new Date(startsAt).getTime())) return "dateRequired";
    const startChanged = !editing || new Date(editing.starts_at).getTime() !== new Date(startsAt).getTime();
    if (startChanged && new Date(startsAt).getTime() <= Date.now()) return "dateInPast";
    const duration = Number(form.duration);
    if (!Number.isInteger(duration) || duration < DURATION_MIN || duration > DURATION_MAX) return "duration";
    if (!isValidEventMeetUrl(form.meetUrl)) return "meetUrl";
    return null;
  };

  // publish = false: "Salvar rascunho" (evento novo ou rascunho) / "Salvar
  // alterações" (evento já publicado). publish = true: "Publicar evento".
  const saveEvent = async (publish) => {
    if (saving) return;

    let startsAt = null;
    try {
      startsAt = form.date && form.time ? brasiliaInputsToIso(form.date, form.time) : null;
    } catch {
      startsAt = null;
    }
    const invalid = validate(startsAt);
    if (invalid) {
      showError(invalid);
      return;
    }

    const payload = {
      title: form.title.trim(),
      description: form.description.trim(),
      starts_at: startsAt,
      duration_minutes: Number(form.duration),
      languages: form.languages,
      meet_url: form.meetUrl.trim(),
    };

    setSaving(publish ? "publish" : "draft");
    // Arquivos novos já enviados nesta tentativa (apagados se der erro)
    const uploaded = [];
    let newCoverPath = null;
    let newPhotoPath = null;
    try {
      try {
        if (imageEdits.cover.file) {
          newCoverPath = await uploadEventImage(imageEdits.cover.file, "cover");
          uploaded.push(newCoverPath);
        }
        if (editing && imageEdits.photo.file) {
          newPhotoPath = await uploadEventImage(imageEdits.photo.file, "photo");
          uploaded.push(newPhotoPath);
        }
      } catch (err) {
        console.error("Erro ao enviar a imagem:", err);
        await Promise.all(uploaded.map(removeEventImage));
        showError("image");
        return;
      }

      if (!editing) {
        // ----- Criar (rascunho ou já publicado) -----
        // published_at: o trigger troca pela hora do servidor
        const { data, error } = await supabase
          .from("events")
          .insert({
            ...payload,
            cover_path: newCoverPath,
            published_at: publish ? new Date().toISOString() : null,
          })
          .select("id");
        if (error) throw error;
        if (!data?.length) throw new Error("EVENT_WRITE_BLOCKED");

        const notified = publish ? await notifyEvent(data[0].id, "published") : true;
        resetForm();
        await loadEvents();
        if (!notified) showNotifyFailed();
        else if (publish) showSuccess("publishedTitle", "publishedText");
        else showSuccess("draftSavedTitle", "draftSavedText");
      } else {
        // ----- Editar (só o que mudou) -----
        const changes = {};
        Object.entries(payload).forEach(([key, value]) => {
          const before = editing[key];
          const same =
            key === "starts_at"
              ? new Date(before).getTime() === new Date(value).getTime()
              : JSON.stringify(before ?? null) === JSON.stringify(value);
          if (!same) changes[key] = value;
        });
        // Imagens: só entram no UPDATE se o admin trocou ou removeu. Mudar
        // data/horário ou outro campo nunca mexe nelas.
        const oldCover = editing.cover_path;
        const oldPhoto = editing.photo_path;
        if (newCoverPath) changes.cover_path = newCoverPath;
        else if (imageEdits.cover.remove && oldCover) changes.cover_path = null;
        if (newPhotoPath) changes.photo_path = newPhotoPath;
        else if (imageEdits.photo.remove && oldPhoto) changes.photo_path = null;
        const publishingNow = publish && !editing.published_at;
        if (publishingNow) changes.published_at = new Date().toISOString();

        if (Object.keys(changes).length > 0) {
          const { data, error } = await supabase
            .from("events")
            .update(changes)
            .eq("id", editing.id)
            .select("id");
          if (error) throw error;
          if (!data?.length) throw new Error("EVENT_WRITE_BLOCKED");
        }

        // Arquivo antigo sai do bucket depois que o UPDATE deu certo
        if ("cover_path" in changes && oldCover) await removeEventImage(oldCover);
        if ("photo_path" in changes && oldPhoto) await removeEventImage(oldPhoto);

        // Mudança de horário avisa só quem confirmou (também em rascunho);
        // "novo evento" só sai ao publicar
        const rescheduled = "starts_at" in changes;
        const rescheduleOk = rescheduled ? await notifyEvent(editing.id, "rescheduled") : true;
        const publishOk = publishingNow ? await notifyEvent(editing.id, "published") : true;
        resetForm();
        await loadEvents();
        if (!rescheduleOk || !publishOk) showNotifyFailed();
        else if (publishingNow) showSuccess("publishedTitle", "publishedText");
        else if (!editing.published_at) showSuccess("draftSavedTitle", "draftSavedText");
        else showSuccess("savedTitle", rescheduled ? "rescheduledText" : null);
      }
    } catch (err) {
      console.error("Erro ao salvar evento:", err);
      // Não deixa imagem nova órfã no bucket
      await Promise.all(uploaded.map(removeEventImage));
      showError("save");
    } finally {
      setSaving(null);
    }
  };

  // =========================
  // PUBLICAR UM RASCUNHO (lista)
  // =========================
  const handlePublishDraft = async () => {
    const target = publishTarget;
    try {
      const { data, error } = await supabase
        .from("events")
        .update({ published_at: new Date().toISOString() })
        .eq("id", target.id)
        .select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("EVENT_WRITE_BLOCKED");

      if (editing?.id === target.id) resetForm();
      const notified = await notifyEvent(target.id, "published");
      await loadEvents();
      if (notified) showSuccess("publishedTitle", "publishedText");
      else showNotifyFailed();
    } catch (err) {
      console.error("Erro ao publicar evento:", err);
      showError("publish");
    }
  };

  // =========================
  // CANCELAR
  // =========================
  const handleCancelEvent = async () => {
    const target = cancelTarget;
    try {
      const { data, error } = await supabase
        .from("events")
        .update({ cancelled_at: new Date().toISOString() })
        .eq("id", target.id)
        .select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("EVENT_WRITE_BLOCKED");

      if (editing?.id === target.id) resetForm();
      const notified = await notifyEvent(target.id, "cancelled");
      await loadEvents();
      if (notified) showSuccess("cancelledTitle", "cancelledText");
      else showNotifyFailed();
    } catch (err) {
      console.error("Erro ao cancelar evento:", err);
      showError("cancel");
    }
  };

  // =========================
  // VER CONFIRMADOS
  // =========================
  const openConfirmed = async (event) => {
    setConfirmedModal({ event, people: [], loading: true });
    try {
      const { data, error } = await supabase
        .from("event_rsvps")
        .select("user_id, created_at, profile:profiles(id, full_name, photo_url)")
        .eq("event_id", event.id)
        .order("created_at", { ascending: true });
      if (error) throw error;
      setConfirmedModal({ event, people: data || [], loading: false });
    } catch (err) {
      console.error("Erro ao carregar confirmados:", err);
      setConfirmedModal(null);
      showError("confirmedLoad");
    }
  };

  // =========================
  // FOTO DO EVENTO PASSADO
  // =========================
  const pickPhoto = (event) => {
    photoTargetRef.current = event;
    photoInputRef.current?.click();
  };

  const handlePhotoChange = async (e) => {
    const file = e.target.files?.[0];
    const event = photoTargetRef.current;
    e.target.value = "";
    if (!file || !event) return;

    setPhotoBusyId(event.id);
    let newPath = null;
    try {
      newPath = await uploadEventImage(file, "photo");
      const { data, error } = await supabase
        .from("events")
        .update({ photo_path: newPath })
        .eq("id", event.id)
        .select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("EVENT_WRITE_BLOCKED");

      await removeEventImage(event.photo_path);
      await loadEvents();
      showSuccess("photoSaved");
    } catch (err) {
      console.error("Erro ao salvar a foto do evento:", err);
      if (newPath) await removeEventImage(newPath);
      showError(err?.message === "IMAGE_INVALID" ? "image" : "photo");
    } finally {
      setPhotoBusyId(null);
    }
  };

  // =========================
  // RENDER
  // =========================
  const statusOf = (event) => {
    if (event.cancelled_at) return "cancelled";
    if (!event.published_at) return "draft";
    return isEventPast(event) ? "past" : "upcoming";
  };

  // =========================
  // MODAL DE DETALHES
  // =========================
  const openDetails = async (event) => {
    setOpenEventId(event.id);
    setDetailRsvps([]);
    try {
      const { data, error } = await supabase
        .from("event_rsvps")
        .select(EVENT_RSVP_FIELDS)
        .eq("event_id", event.id)
        .order("created_at", { ascending: true });
      if (error) throw error;
      setDetailRsvps(data || []);
    } catch (err) {
      console.error("Erro ao carregar confirmados:", err);
      showError("confirmedLoad");
    }
  };

  const detailConfirm = async (eventId) => {
    const row = await insertEventRsvp(eventId, userId);
    if (row) setDetailRsvps((prev) => [...prev.filter((r) => r.user_id !== userId), row]);
    setCounts((prev) => ({ ...prev, [eventId]: (prev[eventId] || 0) + (row ? 1 : 0) }));
  };

  const detailUndo = async (eventId) => {
    await deleteEventRsvp(eventId, userId);
    setDetailRsvps((prev) => prev.filter((r) => r.user_id !== userId));
    setCounts((prev) => ({ ...prev, [eventId]: Math.max(0, (prev[eventId] || 0) - 1) }));
  };

  // Botões de admin conforme o status (lista e modal)
  const renderAdminActions = (event, { inModal = false } = {}) => {
    const status = statusOf(event);
    const past = isEventPast(event);
    const closeModal = () => inModal && setOpenEventId(null);
    return (
      <>
        {status !== "cancelled" && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              closeModal();
              startEdit(event);
            }}
          >
            <Pencil size={15} aria-hidden="true" />
            {te("actions.edit")}
          </button>
        )}
        {!inModal && (
          <button type="button" className="btn btn-secondary" onClick={() => openConfirmed(event)}>
            <Users size={15} aria-hidden="true" />
            {te("actions.viewConfirmed")}
          </button>
        )}
        {/* Todo evento passado não cancelado, publicado ou rascunho */}
        {status !== "cancelled" && past && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => pickPhoto(event)}
            disabled={photoBusyId === event.id}
          >
            <ImagePlus size={15} aria-hidden="true" />
            {photoBusyId === event.id
              ? te("actions.photoSending")
              : event.photo_path
                ? te("actions.changePhoto")
                : te("actions.photo")}
          </button>
        )}
        {status === "draft" && !past && (
          <button
            type="button"
            className="btn btn-primary admin-events-publish"
            onClick={() => setPublishTarget(event)}
          >
            <CalendarPlus size={15} aria-hidden="true" />
            {te("actions.publish")}
          </button>
        )}
        {(status === "upcoming" || (status === "draft" && !past)) && (
          <button type="button" className="btn btn-danger" onClick={() => setCancelTarget(event)}>
            <CircleSlash size={15} aria-hidden="true" />
            {te("actions.cancel")}
          </button>
        )}
      </>
    );
  };

  const openEvent = events.find((e) => e.id === openEventId) || null;

  return (
    <div className="admin-events">
      {/* ========================= */}
      {/* FORMULÁRIO */}
      {/* ========================= */}
      {isMobile && !formOpen && (
        <button
          type="button"
          className="btn btn-primary admin-events-open-form"
          onClick={() => setFormOpen(true)}
        >
          <CalendarPlus size={18} aria-hidden="true" />
          {te("createTitle")}
        </button>
      )}

      {showForm && (
      <form
        id={FORM_ID}
        className={`card admin-events-form${formFullscreen ? " admin-events-form--fullscreen" : ""}`}
        // Enter num campo não publica nada: só os botões salvam
        onSubmit={(e) => e.preventDefault()}
        noValidate
        {...(formFullscreen
          ? { role: "dialog", "aria-modal": "true", "aria-labelledby": "admin-events-form-title" }
          : {})}
      >
        <div className="admin-events-form-header">
          <h3 id="admin-events-form-title" className="admin-events-heading">
            {editing ? te("editTitle") : te("createTitle")}
          </h3>
          {formFullscreen && (
            <button
              type="button"
              className="btn btn-ghost btn-ghost--icon"
              onClick={closeForm}
              disabled={Boolean(saving)}
              aria-label={te("close")}
            >
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>

        <EventImageField
          label={te("cover")}
          hint={te("coverHint")}
          currentPath={editing?.cover_path}
          edit={imageEdits.cover}
          onChange={(edit) => setImageEdits((prev) => ({ ...prev, cover: edit }))}
          chooseLabel={te("chooseCover")}
          changeLabel={te("changeImage")}
          removeLabel={te("removeImage")}
        />

        {/* Foto do evento (print): só ao editar um evento passado ou que já tem foto */}
        {editing && (editing.photo_path || isEventPast(editing)) && (
          <EventImageField
            label={te("photoLabel")}
            hint={te("photoHint")}
            currentPath={editing.photo_path}
            edit={imageEdits.photo}
            onChange={(edit) => setImageEdits((prev) => ({ ...prev, photo: edit }))}
            chooseLabel={te("choosePhoto")}
            changeLabel={te("changeImage")}
            removeLabel={te("removeImage")}
          />
        )}

        <label className="admin-events-field">
          <span className="admin-events-label">{te("titleLabel")}</span>
          <input
            className="input"
            type="text"
            value={form.title}
            maxLength={TITLE_MAX}
            onChange={(e) => setField("title", e.target.value)}
            required
          />
        </label>

        <label className="admin-events-field">
          <span className="admin-events-label">{te("description")}</span>
          <textarea
            className="input admin-events-textarea"
            value={form.description}
            maxLength={DESCRIPTION_MAX}
            rows={4}
            onChange={(e) => setField("description", e.target.value)}
          />
          <small className="admin-events-hint">
            {form.description.length}/{DESCRIPTION_MAX}
          </small>
        </label>

        <div className="admin-events-row">
          <label className="admin-events-field">
            <span className="admin-events-label">{te("date")}</span>
            <input
              className="input"
              type="date"
              value={form.date}
              min={editing ? undefined : todayInBrasilia()}
              onChange={(e) => setField("date", e.target.value)}
              required
            />
          </label>
          <label className="admin-events-field">
            <span className="admin-events-label">{te("time")}</span>
            <input
              className="input"
              type="time"
              value={form.time}
              onChange={(e) => setField("time", e.target.value)}
              required
            />
          </label>
          <label className="admin-events-field">
            <span className="admin-events-label">{te("duration")}</span>
            <input
              className="input"
              type="number"
              min={DURATION_MIN}
              max={DURATION_MAX}
              step={5}
              value={form.duration}
              onChange={(e) => setField("duration", e.target.value === "" ? "" : Number(e.target.value))}
              required
            />
          </label>
        </div>

        <div className="admin-events-field">
          <span className="admin-events-label">{te("languages")}</span>
          <TagSelect
            options={languageOptions}
            selectedItems={form.languages}
            onSelect={(code) => setField("languages", [...form.languages, code])}
            onRemove={(code) => setField("languages", form.languages.filter((c) => c !== code))}
            renderLabel={(code) => tc(`languages.${code}`)}
            placeholder={te("languagesPlaceholder")}
          />
        </div>

        <label className="admin-events-field">
          <span className="admin-events-label">{te("meetUrl")}</span>
          <input
            className="input"
            type="url"
            value={form.meetUrl}
            maxLength={EVENT_MEET_URL_MAX_LENGTH}
            placeholder="https://meet.google.com/abc-defg-hij"
            onChange={(e) => setField("meetUrl", e.target.value)}
            required
          />
        </label>

        <div className="admin-events-submit">
          {editing?.published_at ? (
            <button
              type="button"
              className="btn btn-primary admin-events-publish"
              onClick={() => saveEvent(false)}
              disabled={Boolean(saving)}
            >
              <CalendarPlus size={18} aria-hidden="true" />
              {saving ? te("saving") : te("save")}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => saveEvent(false)}
                disabled={Boolean(saving)}
              >
                {saving === "draft" ? te("saving") : te("saveDraft")}
              </button>
              <button
                type="button"
                className="btn btn-primary admin-events-publish"
                onClick={() => saveEvent(true)}
                disabled={Boolean(saving)}
              >
                <CalendarPlus size={18} aria-hidden="true" />
                {saving === "publish" ? te("publishing") : te("publish")}
              </button>
            </>
          )}
          {/* Tela cheia (celular): o X do topo já cancela a edição */}
          {editing && !formFullscreen && (
            <button type="button" className="btn btn-ghost" onClick={resetForm} disabled={Boolean(saving)}>
              {te("cancelEdit")}
            </button>
          )}
          <small className="admin-events-hint">
            {editing?.published_at ? te("rescheduleHint") : te("publishHint")}
          </small>
        </div>
      </form>
      )}

      {/* ========================= */}
      {/* LISTA */}
      {/* ========================= */}
      <section className="card admin-events-list">
        <h3 className="admin-events-heading">{te("listTitle")}</h3>

        {loading ? (
          <p className="admin-events-hint">{te("loading")}</p>
        ) : events.length === 0 ? (
          <p className="admin-events-hint">{te("listEmpty")}</p>
        ) : (
          <ul className="admin-events-items">
            {events.map((event) => {
              const status = statusOf(event);
              const count = counts[event.id] || 0;
              return (
                <li
                  key={event.id}
                  className={`admin-events-item admin-events-item--${status}`}
                  role="button"
                  tabIndex={0}
                  aria-label={te("openDetails", { title: event.title })}
                  onClick={() => openDetails(event)}
                  onKeyDown={cardKeyHandler(() => openDetails(event))}
                >
                  <div className="admin-events-item-thumb">
                    {(event.photo_path || event.cover_path) && (
                      <img src={getEventImageUrl(event.photo_path || event.cover_path)} alt="" loading="lazy" />
                    )}
                  </div>
                  <div className="admin-events-item-info">
                    <div className="admin-events-item-top">
                      <span className={`admin-events-status admin-events-status--${status}`}>
                        {te(`status.${status}`)}
                      </span>
                      <strong className="admin-events-item-title">{event.title}</strong>
                    </div>
                    <span className="admin-events-item-meta">
                      {te("brasiliaShown", { date: formatInBrasilia(event.starts_at, locale) })} ·{" "}
                      {formatEventDuration(event.duration_minutes)} · {te("confirmedCount", { count })}
                    </span>
                  </div>
                  {/* Os botões não abrem o modal de detalhes */}
                  <div className="admin-events-item-actions" onClick={(e) => e.stopPropagation()}>
                    {renderAdminActions(event)}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <input
          ref={photoInputRef}
          type="file"
          accept={ALLOWED_PHOTO_TYPES.filter((type) => type !== "image/gif").join(",")}
          hidden
          onChange={handlePhotoChange}
        />
      </section>

      {/* ========================= */}
      {/* MODAIS */}
      {/* ========================= */}
      {openEvent && (
        <EventDetailsModal
          event={openEvent}
          rsvps={detailRsvps}
          userId={userId}
          onConfirm={userId ? detailConfirm : undefined}
          onUndo={userId ? detailUndo : undefined}
          adminActions={renderAdminActions(openEvent, { inModal: true })}
          onClose={() => setOpenEventId(null)}
        />
      )}

      {publishTarget && (
        <ConfirmModal
          title={te("publishConfirmTitle")}
          message={te("publishConfirmMessage")}
          confirmText={te("actions.publish")}
          cancelText={te("keep")}
          danger={false}
          onConfirm={handlePublishDraft}
          onClose={() => setPublishTarget(null)}
        />
      )}

      {cancelTarget && (
        <ConfirmModal
          title={te("cancelConfirmTitle")}
          message={te("cancelConfirmMessage", { title: cancelTarget.title })}
          confirmText={te("actions.cancel")}
          cancelText={te("keep")}
          onConfirm={handleCancelEvent}
          onClose={() => setCancelTarget(null)}
        />
      )}

      {confirmedModal && (
        <div className="le-modal-overlay admin-modal-overlay" onClick={() => setConfirmedModal(null)}>
          <div
            className="le-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-events-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="le-modal__header">
              <h2 id="admin-events-modal-title" className="le-modal__title">
                {te("confirmedModalTitle", { title: confirmedModal.event.title })}
              </h2>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-ghost--icon le-modal__close"
              onClick={() => setConfirmedModal(null)}
              aria-label={te("close")}
            >
              <X size={18} aria-hidden="true" />
            </button>
            {confirmedModal.loading ? (
              <p className="admin-events-hint">{te("loading")}</p>
            ) : confirmedModal.people.length === 0 ? (
              <p className="admin-events-hint">{te("confirmedEmpty")}</p>
            ) : (
              <ul className="admin-events-people">
                {confirmedModal.people.map((person) => (
                  <li key={person.user_id}>
                    <PersonAvatar
                      photoUrl={person.profile?.photo_url}
                      seed={person.user_id}
                      name={person.profile?.full_name}
                      size={36}
                      clickable={false}
                    />
                    <span>{person.profile?.full_name || t("partnerFallbackName")}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminEvents;
