import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../services/supabaseClient';
import { compressImageFile } from '../utils/imageResize';
import { MAX_PHOTO_SIZE } from '../constants/languages';
import { sessionDay } from '../utils/sessionDate';
import { setCachedPublicSessions } from './useCache';
import { requestNotificationsRefresh } from '../utils/notificationEvents';

// Fotos de celular sem tratamento facilmente passam de vários MB — reduzimos
// pro maior lado caber em 1600px antes do upload. A validação de tamanho
// (MAX_PHOTO_SIZE) roda AQUI, depois de comprimir, não na seleção do arquivo
// em AddSessionModal.jsx — senão barra a foto antes dela ter chance de ser
// reduzida, que era exatamente o bug (foto de celular >5MB nunca chegava a
// ser comprimida, só rejeitada na entrada).
const SESSION_PHOTO_MAX_DIMENSION = 1600;
const SESSION_PHOTO_JPEG_QUALITY = 0.8;

// Caminho no bucket session-proofs a partir da URL pública gravada em
// sessions.session_photo_url — só para fotos DESTA pessoa (as policies do
// Storage só deixam apagar sessions/session_<meu-id>_...). Fotos do bucket
// antigo (session-photos) ou de outro formato → null (não tenta apagar).
const SESSION_PROOFS_URL_MARKER = '/storage/v1/object/public/session-proofs/';
const ownSessionPhotoPath = (url, userId) => {
  if (!url) return null;
  const index = url.indexOf(SESSION_PROOFS_URL_MARKER);
  if (index === -1) return null;
  const path = decodeURIComponent(url.slice(index + SESSION_PROOFS_URL_MARKER.length).split(/[?#]/)[0]);
  return path.startsWith(`sessions/session_${userId}_`) ? path : null;
};

// Sessão que ainda conta como privada ('pendente' é o status antigo)
const isPrivateStatus = (status) => !status || status === 'privada' || status === 'pendente';

export const useAddSession = () => {
  const { t } = useTranslation('dashboard');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const uploadSessionPhoto = async (file, userId) => {
    try {
      // GIF perde a animação se passar pelo canvas — pula a compressão e
      // envia o arquivo original só com a validação de tamanho já existente
      // (aplicada na seleção, em AddSessionModal.jsx, pois aqui não há
      // redução nenhuma pra tentar antes).
      const isGif = file.type === 'image/gif';
      const compressedBlob = isGif
        ? null
        : await compressImageFile(file, {
            maxDimension: SESSION_PHOTO_MAX_DIMENSION,
            quality: SESSION_PHOTO_JPEG_QUALITY,
          });
      const fileToUpload = compressedBlob || file;
      const ext = isGif ? file.name.split('.').pop() : 'jpg';

      // Segurança extra: com maxDimension 1600 e quality 0.8 é raro o
      // resultado ainda passar de MAX_PHOTO_SIZE, mas se acontecer (ex: foto
      // com muito ruído/detalhe que não comprime bem), rejeita aqui em vez
      // de deixar subir um arquivo grande demais mesmo já reduzido.
      if (!isGif && fileToUpload.size > MAX_PHOTO_SIZE) {
        throw new Error(
          t('sessions.addModal.errors.fileSize', {
            mb: Math.round(MAX_PHOTO_SIZE / 1024 / 1024),
          }),
        );
      }

      // Criar nome único para a foto
      const timestamp = Date.now();
      const randomString = Math.random().toString(36).substring(2, 8);
      const fileName = `session_${userId}_${timestamp}_${randomString}.${ext}`;

      // Fazer upload para o Supabase Storage
      const path = `sessions/${fileName}`;
      const { error: uploadError } = await supabase.storage
        .from('session-proofs')
        .upload(path, fileToUpload, {
          contentType: isGif ? file.type : 'image/jpeg',
        });

      if (uploadError) throw uploadError;

      // Obter URL pública
      const { data: { publicUrl } } = supabase.storage
        .from('session-proofs')
        .getPublicUrl(path);

      // path também é devolvido para permitir limpeza (storage.remove) caso
      // o insert da sessão falhe depois do upload — ver addSession abaixo.
      return { publicUrl, path };
    } catch (err) {
      console.error('Erro ao fazer upload de foto:', err);
      throw err;
    }
  };

  const addSession = async (sessionData) => {
    try {
      setLoading(true);
      setError(null);

      // Pega o usuário logado
      const { data: { user } } = await supabase.auth.getUser();

      if (!user) {
        throw new Error('Usuário não autenticado');
      }

      // Fazer upload da foto se existir
      let photoUrl = null;
      let photoPath = null;
      if (sessionData.sessionPhoto) {
        try {
          const uploaded = await uploadSessionPhoto(sessionData.sessionPhoto, user.id);
          photoUrl = uploaded.publicUrl;
          photoPath = uploaded.path;
        } catch (uploadErr) {
          throw new Error(`Erro ao enviar foto: ${uploadErr.message}`);
        }
      }

      // Converter array de idiomas para string
      const languagesString = Array.isArray(sessionData.languages)
        ? sessionData.languages.join(', ')
        : sessionData.languages;

      // Se "Tornar esta sessão pública" foi marcado, a sessão já nasce
      // aguardando aprovação do parceiro em vez de privada (default da
      // coluna, ver SESSIONS_PUBLIC_VISIBILITY.sql).
      const status = sessionData.makePublic ? 'pendente_aprovacao' : 'privada';

      // Insere a nova sessão
      const { data: insertedRows, error: insertError } = await supabase
        .from('sessions')
        .insert([
          {
            user_id: user.id,
            partner_id: sessionData.partner_id,
            date: sessionData.date,
            duration: sessionData.duration,
            languages: languagesString,
            notes: sessionData.notes,
            session_photo_url: photoUrl,
            status,
          },
        ])
        .select();

      // !insertedRows?.length cobre o caso de RLS bloquear o insert em
      // silêncio (sem popular insertError, ver CONNECTION_REQUESTS_POLICIES.sql
      // pro mesmo padrão em outro fluxo) — sem essa checagem, a sessão não
      // seria criada mas o código seguiria como se tivesse dado certo.
      if (insertError || !insertedRows?.length) {
        // A sessão não foi criada, mas a foto já subiu pro Storage no passo
        // anterior — sem essa limpeza, o arquivo fica órfão pra sempre (nada
        // no banco referencia ele). Falha na limpeza não deve mascarar o erro
        // original do insert, só é logada.
        if (photoPath) {
          const { error: removeError } = await supabase.storage
            .from('session-proofs')
            .remove([photoPath]);

          if (removeError) {
            console.error('Erro ao limpar foto órfã após falha no insert:', removeError);
          }
        }

        throw insertError || new Error(t('sessions.addModal.errors.saveFailed'));
      }

      // E-mail de pedido de aprovação é best-effort: a sessão já foi criada
      // com sucesso, então uma falha aqui não deve virar erro pro usuário —
      // mesmo padrão de requestPublicApproval em useSessions.js, usado
      // quando o pedido é feito depois em vez de na criação.
      // A Edge Function confere que sou a dona da sessão e tira destinatário,
      // nomes, idioma e link do banco — o site só manda o id.
      if (sessionData.makePublic) {
        const { error: emailError } = await supabase.functions.invoke('notify-session-public', {
          body: { session_id: insertedRows[0].id, event: 'request' },
        });

        if (emailError) {
          console.error('Erro ao enviar e-mail de pedido de sessão pública:', emailError);
        }
      }

      // Registrar a sessão resolve o "Vocês praticaram?" do sininho
      requestNotificationsRefresh();

      setLoading(false);
      return { success: true };
    } catch (err) {
      console.error('Erro ao adicionar sessão:', err);
      setError(err.message);
      setLoading(false);
      return { success: false, error: err.message };
    }
  };

  // =========================
  // EDITAR SESSÃO
  // =========================
  // original = session.raw + status (ver useSessions); sessionData = o
  // formulário do AddSessionModal em modo edição. Só manda as colunas que
  // mudaram. Quem decide se uma sessão pública editada volta para
  // "aguardando aprovação" é o banco (trigger sessions_guard_client_write,
  // migration 20261213120100_session_edit.sql) — aqui só lemos o status que
  // ele devolveu.
  // Retorna { success, unchanged?, status?, error? }.
  const updateSession = async (sessionId, original, sessionData) => {
    let uploadedPath = null;
    try {
      setLoading(true);
      setError(null);

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const patch = {};

      if (sessionData.date !== sessionDay(original.date)) patch.date = sessionData.date;
      if (sessionData.duration !== original.duration) patch.duration = sessionData.duration;

      const sameLanguages =
        sessionData.languages.length === original.languageCodes.length &&
        sessionData.languages.every((code) => original.languageCodes.includes(code));
      if (!sameLanguages) patch.languages = sessionData.languages.join(', ');

      if (sessionData.notes !== original.notes) patch.notes = sessionData.notes;

      // Foto: nova (sobe antes de salvar) ou removida
      if (sessionData.sessionPhoto) {
        try {
          const uploaded = await uploadSessionPhoto(sessionData.sessionPhoto, user.id);
          patch.session_photo_url = uploaded.publicUrl;
          uploadedPath = uploaded.path;
        } catch (uploadErr) {
          throw new Error(`Erro ao enviar foto: ${uploadErr.message}`);
        }
      } else if (sessionData.removeExistingPhoto && original.session_photo_url) {
        patch.session_photo_url = null;
      }

      // Visibilidade. Pública que continua pública: não manda status — se
      // algo visível mudou, o banco troca para 'pendente_aprovacao' sozinho.
      if (!sessionData.makePublic) {
        if (!isPrivateStatus(original.status)) patch.status = 'privada';
      } else if (isPrivateStatus(original.status)) {
        patch.status = 'pendente_aprovacao';
      }

      if (Object.keys(patch).length === 0) {
        setLoading(false);
        return { success: true, unchanged: true, status: original.status };
      }

      const { data: updatedRows, error: updateError } = await supabase
        .from('sessions')
        .update(patch)
        .eq('id', sessionId)
        .select('id, status');

      // Mesmo cuidado do insert: RLS pode barrar em silêncio (0 linhas)
      if (updateError || !updatedRows?.length) {
        throw updateError || new Error(t('sessions.addModal.errors.saveFailed'));
      }
      uploadedPath = null;

      const newStatus = updatedRows[0].status;

      // Era pública: o feed da Comunidade em cache (5 min, useCache.js)
      // ainda mostraria a versão antiga — força buscar de novo
      if (original.status === 'publica') setCachedPublicSessions(null);

      // Foto antiga não é mais referenciada por nada: apaga do Storage
      // (best-effort — se falhar, só fica um arquivo órfão)
      if ('session_photo_url' in patch) {
        const oldPath = ownSessionPhotoPath(original.session_photo_url, user.id);
        if (oldPath) {
          const { error: removeError } = await supabase.storage
            .from('session-proofs')
            .remove([oldPath]);
          if (removeError) console.error('Erro ao apagar a foto antiga da sessão:', removeError);
        }
      }

      // Aviso pro parceiro (mesmo de useSessions.requestPublicApproval). A
      // Edge Function manda no máximo 1 pedido por sessão por dia, então
      // editar de novo uma sessão que já está aguardando não vira spam.
      if (newStatus === 'pendente_aprovacao') {
        const { error: emailError } = await supabase.functions.invoke('notify-session-public', {
          body: { session_id: sessionId, event: 'request' },
        });
        if (emailError) {
          console.error('Erro ao enviar e-mail de pedido de sessão pública:', emailError);
        }
      }

      setLoading(false);
      return { success: true, status: newStatus };
    } catch (err) {
      console.error('Erro ao editar sessão:', err);
      // A sessão não mudou, mas a foto nova já tinha subido: limpa
      if (uploadedPath) {
        const { error: removeError } = await supabase.storage
          .from('session-proofs')
          .remove([uploadedPath]);
        if (removeError) console.error('Erro ao limpar foto órfã após falha na edição:', removeError);
      }
      setError(err.message);
      setLoading(false);
      return { success: false, error: err.message };
    }
  };

  return { addSession, updateSession, loading, error };
};
