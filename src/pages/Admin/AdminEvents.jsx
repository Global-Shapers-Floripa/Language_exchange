import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Swal from "sweetalert2";
import { CalendarPlus, Pencil, Users, CircleSlash, ImagePlus, X } from "lucide-react";
import { supabase } from "../../services/supabaseClient";
import PersonAvatar from "../../components/common/PersonAvatar";
import ConfirmModal from "../../components/common/ConfirmModal";
import TagSelect from "../../components/common/TagSelect";
import { LANGUAGES, ALLOWED_PHOTO_TYPES, MAX_PHOTO_SIZE, MAX_UPLOAD_SANITY_SIZE } from "../../constants/languages";
import { compressImageFile } from "../../utils/imageResize";
import {
  EVENT_IMAGES_BUCKET,
  EVENT_IMAGE_JPEG_QUALITY,
  EVENT_IMAGE_MAX_DIMENSION,
  EVENT_MEET_URL_MAX_LENGTH,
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
  const [coverFile, setCoverFile] = useState(null);
  const [removeCover, setRemoveCover] = useState(false);
  // null | "draft" | "publish" (qual botão do formulário está salvando)
  const [saving, setSaving] = useState(null);

  const [cancelTarget, setCancelTarget] = useState(null);
  const [publishTarget, setPublishTarget] = useState(null);
  const [confirmedModal, setConfirmedModal] = useState(null); // { event, people, loading }
  const [photoBusyId, setPhotoBusyId] = useState(null);

  const formRef = useRef(null);
  const coverInputRef = useRef(null);
  const photoInputRef = useRef(null);
  const photoTargetRef = useRef(null);

  const showError = useCallback(
    (key) =>
      Swal.fire({
        icon: "error",
        titleText: te("errors.title"),
        text: te(`errors.${key}`),
        confirmButtonColor: "#FF8400",
      }),
    [te],
  );

  const showSuccess = (titleKey, textKey) =>
    Swal.fire({
      icon: "success",
      titleText: te(titleKey),
      text: textKey ? te(textKey) : undefined,
      confirmButtonColor: "#FF8400",
    });

  const showNotifyFailed = () =>
    Swal.fire({
      icon: "warning",
      titleText: te("notifyFailedTitle"),
      text: te("notifyFailed"),
      confirmButtonColor: "#FF8400",
    });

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

  // Prévia da capa escolhida (a URL temporária é liberada ao trocar/sair)
  const coverPreview = useMemo(() => (coverFile ? URL.createObjectURL(coverFile) : null), [coverFile]);
  useEffect(
    () => () => {
      if (coverPreview) URL.revokeObjectURL(coverPreview);
    },
    [coverPreview],
  );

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
    setCoverFile(null);
    setRemoveCover(false);
    if (coverInputRef.current) coverInputRef.current.value = "";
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
    setCoverFile(null);
    setRemoveCover(false);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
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
    let newCoverPath = null;
    try {
      if (coverFile) {
        try {
          newCoverPath = await uploadEventImage(coverFile, "cover");
        } catch (err) {
          console.error("Erro ao enviar a capa:", err);
          showError("image");
          return;
        }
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
        const oldCover = editing.cover_path;
        if (newCoverPath) changes.cover_path = newCoverPath;
        else if (removeCover && oldCover) changes.cover_path = null;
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

        if ("cover_path" in changes && oldCover) await removeEventImage(oldCover);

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
      // Não deixa a capa nova órfã no bucket
      if (newCoverPath) await removeEventImage(newCoverPath);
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

  const currentCoverUrl =
    coverPreview || (!removeCover && editing?.cover_path ? getEventImageUrl(editing.cover_path) : null);

  return (
    <div className="admin-events">
      {/* ========================= */}
      {/* FORMULÁRIO */}
      {/* ========================= */}
      <form
        ref={formRef}
        className="card admin-events-form"
        // Enter num campo não publica nada: só os botões salvam
        onSubmit={(e) => e.preventDefault()}
        noValidate
      >
        <h3 className="admin-events-heading">{editing ? te("editTitle") : te("createTitle")}</h3>

        <div className="admin-events-cover-field">
          <span className="admin-events-label">{te("cover")}</span>
          <div className="admin-events-cover-preview">
            {currentCoverUrl && <img src={currentCoverUrl} alt="" />}
          </div>
          <div className="admin-events-cover-actions">
            <button type="button" className="btn btn-secondary" onClick={() => coverInputRef.current?.click()}>
              <ImagePlus size={16} aria-hidden="true" />
              {te("chooseCover")}
            </button>
            {currentCoverUrl && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setCoverFile(null);
                  setRemoveCover(true);
                  if (coverInputRef.current) coverInputRef.current.value = "";
                }}
              >
                {te("removeCover")}
              </button>
            )}
          </div>
          <small className="admin-events-hint">{te("coverHint")}</small>
          <input
            ref={coverInputRef}
            type="file"
            accept={ALLOWED_PHOTO_TYPES.filter((type) => type !== "image/gif").join(",")}
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0] || null;
              setCoverFile(file);
              if (file) setRemoveCover(false);
            }}
          />
        </div>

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
          {editing && (
            <button type="button" className="btn btn-ghost" onClick={resetForm} disabled={Boolean(saving)}>
              {te("cancelEdit")}
            </button>
          )}
          <small className="admin-events-hint">
            {editing?.published_at ? te("rescheduleHint") : te("publishHint")}
          </small>
        </div>
      </form>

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
                <li key={event.id} className={`admin-events-item admin-events-item--${status}`}>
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
                  <div className="admin-events-item-actions">
                    {status !== "cancelled" && (
                      <button type="button" className="btn btn-secondary" onClick={() => startEdit(event)}>
                        <Pencil size={15} aria-hidden="true" />
                        {te("actions.edit")}
                      </button>
                    )}
                    <button type="button" className="btn btn-secondary" onClick={() => openConfirmed(event)}>
                      <Users size={15} aria-hidden="true" />
                      {te("actions.viewConfirmed")}
                    </button>
                    {/* Todo evento passado não cancelado, publicado ou rascunho */}
                    {status !== "cancelled" && isEventPast(event) && (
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
                    {status === "draft" && !isEventPast(event) && (
                      <button
                        type="button"
                        className="btn btn-primary admin-events-publish"
                        onClick={() => setPublishTarget(event)}
                      >
                        <CalendarPlus size={15} aria-hidden="true" />
                        {te("actions.publish")}
                      </button>
                    )}
                    {(status === "upcoming" || (status === "draft" && !isEventPast(event))) && (
                      <button type="button" className="btn btn-danger" onClick={() => setCancelTarget(event)}>
                        <CircleSlash size={15} aria-hidden="true" />
                        {te("actions.cancel")}
                      </button>
                    )}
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
      {publishTarget && (
        <ConfirmModal
          title={te("publishConfirmTitle")}
          message={te("publishConfirmMessage")}
          confirmText={te("actions.publish")}
          cancelText={te("keep")}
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
        <div className="admin-events-modal-overlay" onClick={() => setConfirmedModal(null)}>
          <div
            className="card admin-events-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-events-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="admin-events-modal-header">
              <h3 id="admin-events-modal-title" className="admin-events-heading">
                {te("confirmedModalTitle", { title: confirmedModal.event.title })}
              </h3>
              <button
                type="button"
                className="btn btn-ghost--icon"
                onClick={() => setConfirmedModal(null)}
                aria-label={te("close")}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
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
