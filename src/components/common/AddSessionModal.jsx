import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, Upload } from 'lucide-react';
import { confirmAction } from '../../utils/alerts';
import { useAddSession } from '../../hooks/useAddSession';
import SearchableSelect from './SearchableSelect';
import { sessionDay, todayLocal } from '../../utils/sessionDate';
import { LANGUAGES, MAX_PHOTO_SIZE, MAX_UPLOAD_SANITY_SIZE, ALLOWED_PHOTO_TYPES } from '../../constants/languages';
import './AddSessionModal.css';

// initialPartnerId: vindo do botão "Registrar sessão" em Conexões — o
// componente é remontado com uma `key` diferente pelo Sessoes.jsx sempre que
// esse valor muda, então basta usá-lo no estado inicial do formulário.
// initialValues (opcional): { date, duration, languages } vindos do lembrete
// de uma call que já passou — só pré-preenchem, a pessoa pode editar tudo.
// editingSession (opcional): uma sessão de useSessions (com .raw) — o modal
// vira "Editar sessão": mesmo formulário, parceiro fixo, e onSessionSaved
// recebe o resultado de updateSession. O Sessoes.jsx remonta o modal com uma
// `key` por sessão, então o estado inicial basta.
const AddSessionModal = ({
  isOpen,
  onClose,
  partners,
  initialPartnerId,
  initialValues,
  onSessionAdded,
  editingSession,
  onSessionSaved,
}) => {
  const { t } = useTranslation("constants");
  const { t: td } = useTranslation("dashboard");
  const isEditing = Boolean(editingSession);
  const original = editingSession?.raw;
  const wasPublic = editingSession?.status === 'publica';
  const [formData, setFormData] = useState(() =>
    isEditing
      ? {
          partner_id: editingSession.partner_id,
          date: sessionDay(original.date) || todayLocal(),
          duration: original.duration || 60,
          languages: original.languageCodes,
          notes: original.notes,
          sessionPhoto: null,
          removeExistingPhoto: false,
          makePublic: editingSession.status === 'publica' || editingSession.status === 'pendente_aprovacao',
        }
      : {
          partner_id: initialPartnerId || '',
          date: initialValues?.date || todayLocal(),
          duration: initialValues?.duration || 60,
          languages: initialValues?.languages || [],
          notes: '',
          sessionPhoto: null,
          makePublic: false,
        },
  );

  const { addSession, updateSession, loading, error } = useAddSession();
  const [submitError, setSubmitError] = useState('');
  const [photoPreview, setPhotoPreview] = useState(() => original?.session_photo_url || null);

  // Converter lista de Conexões para formato esperado pelo SearchableSelect
  const partnerOptions = partners.map(p => ({
    name: `${p.full_name} (${p.hub})`,
    code: p.id,
  }));

  // sessions.languages guarda CODE (não nome) — só o texto exibido no
  // SearchableSelect precisa ser traduzido, o valor selecionado continua
  // sendo o code de LANGUAGES.
  const languageOptions = LANGUAGES.map((lang) => ({
    ...lang,
    name: t(`languages.${lang.code}`),
  }));

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: name === 'duration' ? parseInt(value) : value,
    }));
  };

  const handleLanguageChange = (selectedLanguages) => {
    setFormData(prev => ({
      ...prev,
      languages: selectedLanguages,
    }));
  };

  const handlePartnerChange = (partnerId) => {
    setFormData(prev => ({
      ...prev,
      partner_id: partnerId,
    }));
  };

  const handleMakePublicChange = (e) => {
    setFormData(prev => ({
      ...prev,
      makePublic: e.target.checked,
    }));
  };

  const handlePhotoChange = (e) => {
    const file = e.target.files?.[0];
    processPhotoFile(file);
  };

  const processPhotoFile = (file) => {
    if (!file) return;

    // Validar tipo
    if (!ALLOWED_PHOTO_TYPES.includes(file.type)) {
      setSubmitError(td('sessions.addModal.errors.fileType'));
      return;
    }

    // Validar tamanho — GIF não passa por compressão (perderia a animação),
    // então segue limitado aos MAX_PHOTO_SIZE de sempre; os demais formatos
    // são comprimidos no upload (useAddSession.js), então aqui só um teto de
    // sanidade bem mais alto, pra não travar o navegador com um arquivo
    // absurdo — não pra barrar foto de celular comum antes dela ser reduzida.
    const isGif = file.type === 'image/gif';
    const maxSelectionSize = isGif ? MAX_PHOTO_SIZE : MAX_UPLOAD_SANITY_SIZE;

    if (file.size > maxSelectionSize) {
      setSubmitError(td('sessions.addModal.errors.fileSize', { mb: Math.round(maxSelectionSize / 1024 / 1024) }));
      return;
    }

    setFormData(prev => ({
      ...prev,
      sessionPhoto: file,
    }));

    // Criar preview
    const reader = new FileReader();
    reader.onloadend = () => {
      setPhotoPreview(reader.result);
    };
    reader.readAsDataURL(file);
    setSubmitError('');
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    
    const file = e.dataTransfer.files?.[0];
    processPhotoFile(file);
  };

  const removePhoto = () => {
    setFormData(prev => ({
      ...prev,
      sessionPhoto: null,
      // Editando: tirar a foto mostrada também apaga a que já estava salva
      ...(isEditing ? { removeExistingPhoto: true } : {}),
    }));
    setPhotoPreview(null);
  };

  // =========================
  // EDITAR
  // =========================
  // O que aparece na Comunidade mudou? (mesmas colunas que o trigger do
  // banco compara para mandar uma sessão pública de volta à aprovação)
  const hasVisibleChange = () =>
    formData.date !== sessionDay(original.date) ||
    formData.duration !== original.duration ||
    formData.notes !== original.notes ||
    formData.languages.length !== original.languageCodes.length ||
    formData.languages.some((code) => !original.languageCodes.includes(code)) ||
    Boolean(formData.sessionPhoto) ||
    (formData.removeExistingPhoto && Boolean(original.session_photo_url));

  const handleEditSubmit = async () => {
    // Pública que continua pública: avisa antes que vai precisar de nova
    // aprovação. "text" (nunca "html"): o nome vem do perfil do parceiro.
    if (wasPublic && formData.makePublic && hasVisibleChange()) {
      const confirmResult = await confirmAction({
        title: td('sessions.editModal.republishTitle'),
        text: td('sessions.editModal.republishText', { partner: editingSession.partner }),
        icon: 'info',
        confirmText: td('sessions.editModal.republishConfirm'),
        cancelText: td('confirmModal.cancel'),
      });
      if (!confirmResult.isConfirmed) return;
    }

    const result = await updateSession(
      editingSession.id,
      { ...original, status: editingSession.status },
      formData,
    );

    if (result.success) {
      onSessionSaved?.(result);
      onClose();
    } else {
      setSubmitError(result.error);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError('');

    if (isEditing) {
      if (!formData.languages || formData.languages.length === 0) {
        setSubmitError(td('sessions.addModal.errors.languageRequired'));
        return;
      }
      await handleEditSubmit();
      return;
    }

    if (!formData.partner_id) {
      setSubmitError(td('sessions.addModal.errors.partnerRequired'));
      return;
    }

    if (!formData.languages || formData.languages.length === 0) {
      setSubmitError(td('sessions.addModal.errors.languageRequired'));
      return;
    }

    const result = await addSession(formData);

    if (result.success) {
      // Reset form
      setFormData({
        partner_id: '',
        date: todayLocal(),
        duration: 60,
        languages: [],
        notes: '',
        sessionPhoto: null,
        makePublic: false,
      });
      setPhotoPreview(null);
      
      // Callback para atualizar lista
      if (onSessionAdded) {
        onSessionAdded();
      }
      
      onClose();
    } else {
      setSubmitError(result.error);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="le-modal-overlay" onClick={onClose}>
      <div
        className="le-modal session-modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="le-modal__header">
          <h2 id="session-modal-title" className="le-modal__title">
            {isEditing ? td('sessions.editModal.title') : td('sessions.addModal.title')}
          </h2>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-ghost--icon le-modal__close"
          onClick={onClose}
          aria-label={td('closeModal')}
        >
          <X size={20} />
        </button>

        {/* display: contents — corpo e rodapé seguem o layout do .le-modal */}
        <form onSubmit={handleSubmit} className="session-modal-form">
          <div className="le-modal__body">
            {/* Parceiro com Busca - COM A NOVA CLASSE */}
            {isEditing ? (
              <div className="form-group">
                <label>{td('sessions.editModal.partnerLabel')}</label>
                <p className="session-modal-locked-partner">{editingSession.partner}</p>
                <small>{td('sessions.editModal.partnerLocked')}</small>
              </div>
            ) : (
            <div className="form-group force-vertical-dropdown">
              <label>{td('sessions.addModal.connectionLabel')}</label>
              {partners.length === 0 ? (
                <p className="no-partners-message">
                  {td('sessions.addModal.noPartners')}
                </p>
              ) : (
                <SearchableSelect
                  options={partnerOptions}
                  value={formData.partner_id}
                  onChange={handlePartnerChange}
                  placeholder={td('sessions.addModal.partnerSearchPlaceholder')}
                  displayKey="name"
                  valueKey="code"
                />
              )}
            </div>
            )}

            {/* Data */}
            <div className="form-group">
              <label htmlFor="date">{td('sessions.addModal.dateLabel')}</label>
              <input
                className="input"
                id="date"
                name="date"
                type="date"
                value={formData.date}
                onChange={handleChange}
                required
              />
            </div>

            {/* Duração */}
            <div className="form-group">
              <label htmlFor="duration">{td('sessions.addModal.durationLabel')}</label>
              <input
                className="input"
                id="duration"
                name="duration"
                type="number"
                min="1"
                max="300"
                value={formData.duration}
                onChange={handleChange}
                required
              />
            </div>

            {/* Idiomas com Seletor Pré-definido - COM A NOVA CLASSE */}
            <div className="form-group force-vertical-dropdown">
              <label>{td('sessions.addModal.languagesLabel')}</label>
              <SearchableSelect
                options={languageOptions}
                value={formData.languages}
                onChange={handleLanguageChange}
                placeholder={td('sessions.addModal.languagesPlaceholder')}
                displayKey="name"
                valueKey="code"
                multi={true}
              />
            </div>

            {/* Notas */}
            <div className="form-group">
              <label htmlFor="notes">{td('sessions.notes.label')}</label>
              <textarea
                className="input"
                id="notes"
                name="notes"
                placeholder={td('sessions.notes.placeholder')}
                value={formData.notes}
                onChange={handleChange}
                rows="3"
              />
            </div>

            {/* Tornar Pública */}
            <div className="form-group">
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={formData.makePublic}
                  onChange={handleMakePublicChange}
                />
                {isEditing ? td('sessions.editModal.wantPublic') : td('sessions.addModal.makePublicCheckbox')}
              </label>
              <small>
                {!isEditing
                  ? td('sessions.addModal.makePublicHint')
                  : wasPublic
                    ? td('sessions.editModal.wantPublicHintPublic')
                    : td('sessions.editModal.wantPublicHintPrivate', { partner: editingSession.partner })}
              </small>
            </div>

            {/* Upload de Foto */}
            <div className="form-group">
              <label>{td('sessions.addModal.photoLabel')}</label>
              <div className="photo-upload-container">
                {photoPreview ? (
                  <div className="photo-preview">
                    <img src={photoPreview} alt={td('sessions.addModal.photoPreviewAlt')} />
                    <button
                      type="button"
                      className="photo-remove-btn"
                      onClick={removePhoto}
                      aria-label={td('sessions.addModal.removePhoto')}
                    >
                      <X size={16} />
                    </button>
                  </div>
                ) : (
                  <label
                    className="photo-upload-label"
                    onDragOver={handleDragOver}
                    onDrop={handleDrop}
                  >
                    <Upload size={24} />
                    <span>{td('sessions.addModal.uploadPrompt')}</span>
                    <small>{td('sessions.addModal.uploadHint')}</small>
                    <input
                      type="file"
                      accept={ALLOWED_PHOTO_TYPES.join(',')}
                      onChange={handlePhotoChange}
                      style={{ display: 'none' }}
                    />
                  </label>
                )}
              </div>
            </div>

            {/* Erros */}
            {(submitError || error) && (
              <div className="error-message">
                {submitError || error}
              </div>
            )}
          </div>

          {/* Botões */}
          <div className="le-modal__footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              {td('confirmModal.cancel')}
            </button>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading
                ? td('sessions.addModal.saving')
                : isEditing
                  ? td('sessions.editModal.submit')
                  : td('sessions.addModal.submit')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default AddSessionModal;