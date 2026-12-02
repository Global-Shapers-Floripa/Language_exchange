-- Migração: chat entre conexões aceitas
--
-- O chat serve para combinar calls. Só texto (1 a 1.000 caracteres), só
-- entre conexões aceitas, e as mensagens são apagadas depois de 90 dias.
--
-- O que esta migração cria:
-- 1. chat_messages: as mensagens. A conversa é identificada pelo PAR de
--    pessoas (sender_id/recipient_id), não pelo id da conexão — assim
--    "Desfazer conexão" (que apaga a linha de connection_requests) não apaga
--    a conversa: ela fica só para leitura até sumir pelos 90 dias.
-- 2. chat_reads: "até onde cada pessoa leu" cada conversa, e se ela está
--    com a conversa aberta agora (para não mandar push à toa).
-- 3. Triggers: horário sempre do servidor, limite anti-abuso (20 mensagens
--    por minuto) e o cartão de convite de call que aparece na conversa.
-- 4. Funções usadas pelo site: get_chat_conversations, mark_chat_read e
--    set_chat_viewing.
-- 5. Realtime ligado para chat_messages e call_invites.
-- 6. Limpeza diária (pg_cron) das mensagens com mais de 90 dias.
--
-- O push de mensagem nova fica em OUTRO arquivo,
-- 20261203120100_chat_push_trigger.sql, para ser colado só depois do deploy
-- da Edge Function notify-chat-message.
--
-- Aplicar à mão no SQL Editor (nunca com `supabase db push`).
--
-- Peso no banco: ~300-400 bytes por mensagem já contando os índices. Com
-- 250 pessoas mandando 5 a 20 mensagens por dia, os 90 dias guardados dão
-- ~40 a 180 MB no pior caso.


-- =========================================================
-- PASSO 1: chat_messages
-- =========================================================
CREATE TABLE IF NOT EXISTS public.chat_messages (
  -- Número sequencial (e não UUID): ocupa menos espaço e serve de "cursor"
  -- para carregar as mensagens anteriores (id < o mais antigo na tela).
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- ON DELETE CASCADE: admin-delete-user apaga o profile antes do
  -- auth.users — as mensagens da pessoa somem junto.
  sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  recipient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- 'text': mensagem escrita por alguém.
  -- 'call_invite': cartão de convite de call, criado só pelo trigger do
  -- Passo 5 (a policy de INSERT não deixa o site criar esse tipo).
  kind TEXT NOT NULL DEFAULT 'text',
  body TEXT,
  call_invite_id UUID REFERENCES public.call_invites(id) ON DELETE CASCADE,
  -- Sempre o relógio do servidor (o trigger do Passo 4 sobrescreve)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chat_messages_kind_check
    CHECK (kind IN ('text', 'call_invite')),
  -- Texto: 1 a 1.000 caracteres e pelo menos um que não seja espaço.
  -- Cartão: só o convite, sem texto.
  CONSTRAINT chat_messages_content_check
    CHECK (
      (kind = 'text'
        AND call_invite_id IS NULL
        AND body IS NOT NULL
        AND char_length(body) BETWEEN 1 AND 1000
        AND body ~ '[^[:space:]]')
      OR (kind = 'call_invite' AND call_invite_id IS NOT NULL AND body IS NULL)
    ),
  CONSTRAINT chat_messages_not_self_check
    CHECK (sender_id <> recipient_id)
);

-- Abrir uma conversa (mensagens do par, das mais novas para as mais
-- antigas), contar não lidas (recipient = eu, por quem mandou) e montar a
-- lista de conversas.
CREATE INDEX IF NOT EXISTS idx_chat_messages_recipient_sender
  ON public.chat_messages (recipient_id, sender_id, id);
CREATE INDEX IF NOT EXISTS idx_chat_messages_sender_recipient
  ON public.chat_messages (sender_id, recipient_id, id);
-- Limite anti-abuso: "quantas mensagens esta pessoa mandou no último minuto"
CREATE INDEX IF NOT EXISTS idx_chat_messages_sender_created
  ON public.chat_messages (sender_id, created_at);
-- Para o ON DELETE CASCADE de call_invites não precisar varrer a tabela
CREATE INDEX IF NOT EXISTS idx_chat_messages_call_invite
  ON public.chat_messages (call_invite_id)
  WHERE call_invite_id IS NOT NULL;


-- =========================================================
-- PASSO 2: RLS de chat_messages
-- =========================================================
-- - SELECT: só as duas pessoas da conversa (nem admin lê pelo site).
-- - INSERT: só em nome próprio, só texto, os dois aprovados e com conexão
--   aceita entre os dois. Sem conexão (nunca teve ou foi desfeita), o
--   INSERT é barrado — é isso que deixa a conversa "só para leitura".
-- - UPDATE/DELETE: nenhuma policy. Ninguém edita nem apaga pelo site; quem
--   apaga é só a limpeza dos 90 dias (Passo 8).
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Participantes veem suas mensagens" ON public.chat_messages;
CREATE POLICY "Participantes veem suas mensagens"
ON public.chat_messages FOR SELECT
USING (auth.uid() = sender_id OR auth.uid() = recipient_id);

-- As subqueries rodam como o próprio usuário, mas as policies existentes já
-- liberam o que elas precisam ler (mesmo raciocínio de call_invites).
DROP POLICY IF EXISTS "Enviar mensagem para conexao aceita" ON public.chat_messages;
CREATE POLICY "Enviar mensagem para conexao aceita"
ON public.chat_messages FOR INSERT
WITH CHECK (
  auth.uid() = sender_id
  AND kind = 'text'
  AND call_invite_id IS NULL
  AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = sender_id AND is_approved = true
  )
  AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = recipient_id AND is_approved = true
  )
  AND EXISTS (
    SELECT 1 FROM public.connection_requests cr
    WHERE cr.status = 'aceito'
      AND (
        (cr.sender_id = chat_messages.sender_id AND cr.receiver_id = chat_messages.recipient_id)
        OR (cr.sender_id = chat_messages.recipient_id AND cr.receiver_id = chat_messages.sender_id)
      )
  )
);


-- =========================================================
-- PASSO 3: chat_reads ("até onde li")
-- =========================================================
-- Uma linha por (pessoa, outra pessoa da conversa).
-- - last_read_at: tudo que chegou até esse momento conta como lido.
--   NULL = nunca abriu a conversa.
-- - active_until: até quando a conversa está aberta e visível na tela. O
--   site renova a cada 20 s enquanto a pessoa está olhando; se o navegador
--   fechar de repente, vence sozinha em 45 s. Usada só para decidir se
--   manda push.
-- Escrita só pelas funções do Passo 6 (que usam o relógio do servidor):
-- RLS ligada só com SELECT da própria linha.
CREATE TABLE IF NOT EXISTS public.chat_reads (
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  partner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_read_at TIMESTAMPTZ,
  active_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (user_id, partner_id),
  CONSTRAINT chat_reads_not_self_check CHECK (user_id <> partner_id)
);

-- Para o ON DELETE CASCADE de profiles (lado partner_id)
CREATE INDEX IF NOT EXISTS idx_chat_reads_partner_id
  ON public.chat_reads (partner_id);

ALTER TABLE public.chat_reads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Ver as proprias leituras de chat" ON public.chat_reads;
CREATE POLICY "Ver as proprias leituras de chat"
ON public.chat_reads FOR SELECT
USING (auth.uid() = user_id);


-- =========================================================
-- PASSO 4: antes de inserir — horário do servidor + limite anti-abuso
-- =========================================================
-- - created_at sempre = agora (o site não escolhe a data da mensagem).
-- - No máximo 20 mensagens de texto por minuto por pessoa. Passou disso,
--   erro com código próprio 'CH429' — o site reconhece pelo código (não
--   pelo texto) e mostra "Calma! Você mandou muitas mensagens seguidas".
-- Cartões de convite não contam no limite.
CREATE OR REPLACE FUNCTION public.chat_messages_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.created_at := now();

  IF NEW.kind = 'text' AND (
    SELECT count(*) FROM (
      SELECT 1 FROM public.chat_messages
      WHERE sender_id = NEW.sender_id
        AND kind = 'text'
        AND created_at > now() - interval '1 minute'
      LIMIT 20
    ) recent
  ) >= 20 THEN
    RAISE EXCEPTION 'Muitas mensagens seguidas. Espere um minuto.'
      USING ERRCODE = 'CH429';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS chat_messages_before_insert ON public.chat_messages;
CREATE TRIGGER chat_messages_before_insert
  BEFORE INSERT ON public.chat_messages
  FOR EACH ROW EXECUTE FUNCTION public.chat_messages_before_insert();


-- =========================================================
-- PASSO 5: cartão de convite de call na conversa
-- =========================================================
-- Todo convite novo (feito pelo chat ou pelo PartnerModal) vira uma
-- mensagem 'call_invite' na conversa das duas pessoas, no momento em que
-- foi criado. O cartão mostra o estado ATUAL do convite (o site junta com
-- call_invites na leitura), então não precisa de outro trigger quando o
-- convite é confirmado/recusado/cancelado.
-- Por que trigger: funciona igual venha o convite de onde vier, é atômico
-- (não existe convite sem cartão) e o site não consegue forjar cartões.
-- SECURITY DEFINER porque a policy de INSERT de chat_messages só aceita
-- 'text'. Convites criados antes desta migração não ganham cartão.
CREATE OR REPLACE FUNCTION public.chat_add_call_invite_card()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.chat_messages (sender_id, recipient_id, kind, call_invite_id)
  VALUES (NEW.sender_id, NEW.receiver_id, 'call_invite', NEW.id);
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.chat_add_call_invite_card() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS call_invites_add_chat_card ON public.call_invites;
CREATE TRIGGER call_invites_add_chat_card
  AFTER INSERT ON public.call_invites
  FOR EACH ROW EXECUTE FUNCTION public.chat_add_call_invite_card();


-- =========================================================
-- PASSO 6: funções usadas pelo site
-- =========================================================

-- Lista de conversas: uma linha por pessoa com quem já troquei mensagem —
-- última mensagem (texto cortado em 120 caracteres, só para o trecho da
-- lista), não lidas e se ainda estamos conectados. A mesma resposta
-- alimenta a lista, a bolinha do menu e o quadro do Início.
-- Sem SECURITY DEFINER: roda como o usuário, então a RLS já limita tudo às
-- conversas dele.
CREATE OR REPLACE FUNCTION public.get_chat_conversations()
RETURNS TABLE (
  partner_id UUID,
  last_message_id BIGINT,
  last_kind TEXT,
  last_body TEXT,
  last_sender_id UUID,
  last_created_at TIMESTAMPTZ,
  unread_count INTEGER,
  is_connected BOOLEAN
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH mine AS (
    SELECT
      m.id, m.kind, m.body, m.sender_id, m.created_at,
      CASE WHEN m.sender_id = auth.uid() THEN m.recipient_id ELSE m.sender_id END AS other_id
    FROM public.chat_messages m
    WHERE m.sender_id = auth.uid() OR m.recipient_id = auth.uid()
  ),
  last_messages AS (
    SELECT DISTINCT ON (other_id) *
    FROM mine
    ORDER BY other_id, id DESC
  ),
  unread AS (
    SELECT m.sender_id AS other_id, count(*)::INTEGER AS n
    FROM public.chat_messages m
    LEFT JOIN public.chat_reads r
      ON r.user_id = m.recipient_id AND r.partner_id = m.sender_id
    WHERE m.recipient_id = auth.uid()
      AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
    GROUP BY m.sender_id
  )
  SELECT
    l.other_id,
    l.id,
    l.kind,
    left(l.body, 120),
    l.sender_id,
    l.created_at,
    coalesce(u.n, 0),
    EXISTS (
      SELECT 1 FROM public.connection_requests cr
      WHERE cr.status = 'aceito'
        AND (
          (cr.sender_id = auth.uid() AND cr.receiver_id = l.other_id)
          OR (cr.sender_id = l.other_id AND cr.receiver_id = auth.uid())
        )
    )
  FROM last_messages l
  LEFT JOIN unread u ON u.other_id = l.other_id
  ORDER BY l.id DESC;
$$;

-- Marca a conversa como lida AGORA (relógio do servidor — com o relógio do
-- celular, um aparelho atrasado deixaria mensagens "não lidas" para
-- sempre). p_viewing = true também diz "estou com a conversa aberta" pelos
-- próximos 45 s. Devolve a linha gravada.
CREATE OR REPLACE FUNCTION public.mark_chat_read(
  p_partner_id UUID,
  p_viewing BOOLEAN DEFAULT false
)
RETURNS public.chat_reads
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.chat_reads;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não autenticado';
  END IF;

  INSERT INTO public.chat_reads (user_id, partner_id, last_read_at, active_until, updated_at)
  VALUES (
    auth.uid(),
    p_partner_id,
    now(),
    CASE WHEN p_viewing THEN now() + interval '45 seconds' END,
    now()
  )
  ON CONFLICT (user_id, partner_id) DO UPDATE
  SET last_read_at = EXCLUDED.last_read_at,
      active_until = EXCLUDED.active_until,
      updated_at = EXCLUDED.updated_at
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- Só liga/desliga "estou com a conversa aberta", sem marcar como lida.
-- Usada no "sinal de vida" a cada 20 s e ao esconder a aba/sair da conversa.
CREATE OR REPLACE FUNCTION public.set_chat_viewing(
  p_partner_id UUID,
  p_viewing BOOLEAN
)
RETURNS public.chat_reads
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.chat_reads;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não autenticado';
  END IF;

  INSERT INTO public.chat_reads (user_id, partner_id, active_until, updated_at)
  VALUES (
    auth.uid(),
    p_partner_id,
    CASE WHEN p_viewing THEN now() + interval '45 seconds' END,
    now()
  )
  ON CONFLICT (user_id, partner_id) DO UPDATE
  SET active_until = EXCLUDED.active_until,
      updated_at = EXCLUDED.updated_at
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.get_chat_conversations() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_chat_conversations() TO authenticated;
REVOKE ALL ON FUNCTION public.mark_chat_read(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_chat_read(UUID, BOOLEAN) TO authenticated;
REVOKE ALL ON FUNCTION public.set_chat_viewing(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_chat_viewing(UUID, BOOLEAN) TO authenticated;


-- =========================================================
-- PASSO 7: Realtime
-- =========================================================
-- Liga o Realtime ("aparece na hora") para as duas tabelas. O Realtime
-- respeita a RLS: cada pessoa só recebe as linhas que ela pode ler pelo
-- SELECT. call_invites entra para o cartão do convite mudar de estado na
-- hora ("aguardando" → "confirmada").
-- Não precisa mexer no painel: estas linhas fazem o mesmo que o botão.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_messages;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'call_invites'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.call_invites;
  END IF;
END;
$$;


-- =========================================================
-- PASSO 8: limpeza dos 90 dias (pg_cron, todo dia às 03:00 UTC)
-- =========================================================
-- SQL puro: não chama Edge Function e não precisa de segredo. Apaga as
-- mensagens (e cartões) com mais de 90 dias e as linhas de chat_reads sem
-- uso há 90 dias. Devolve quantas mensagens apagou — dá para rodar à mão
-- para testar: SELECT public.cleanup_old_chat_messages();
CREATE OR REPLACE FUNCTION public.cleanup_old_chat_messages()
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_deleted INTEGER;
BEGIN
  DELETE FROM public.chat_messages
  WHERE created_at < now() - interval '90 days';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  DELETE FROM public.chat_reads
  WHERE updated_at < now() - interval '90 days';

  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_old_chat_messages() FROM PUBLIC, anon, authenticated;

CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Remove um agendamento anterior com o mesmo nome (permite colar de novo)
SELECT cron.unschedule('chat-cleanup')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'chat-cleanup');

SELECT cron.schedule(
  'chat-cleanup',
  '0 3 * * *',
  $job$ SELECT public.cleanup_old_chat_messages(); $job$
);


-- =========================================================
-- PASSO 9 (opcional) — Validação manual pós-aplicação
-- =========================================================
-- Deve listar 2 policies em chat_messages (SELECT e INSERT) e 1 em
-- chat_reads (SELECT):
--   SELECT tablename, policyname, cmd FROM pg_policies
--   WHERE tablename IN ('chat_messages', 'chat_reads');
-- Deve listar as 2 tabelas no Realtime:
--   SELECT tablename FROM pg_publication_tables
--   WHERE pubname = 'supabase_realtime' AND tablename IN ('chat_messages', 'call_invites');
-- Deve mostrar o agendamento ativo:
--   SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'chat-cleanup';
-- Deve retornar 5 linhas:
--   SELECT proname FROM pg_proc WHERE proname IN (
--     'get_chat_conversations', 'mark_chat_read', 'set_chat_viewing',
--     'cleanup_old_chat_messages', 'chat_add_call_invite_card');
