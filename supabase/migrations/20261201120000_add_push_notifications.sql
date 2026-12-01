-- Migração: notificações push (Web Push)
--
-- O que esta migração cria:
-- 1. push_subscriptions: uma linha por aparelho/navegador em que a pessoa
--    ativou as notificações. Quem envia é a Edge Function, com a service
--    role (que ignora RLS).
-- 2. push_dedup: "já avisei disso" — evita mandar o mesmo aviso de conexão
--    duas vezes se o site chamar a função de novo.
-- 3. call_invites.reminder_sent_at + funções do lembrete de 1 hora.
--
-- O agendamento (pg_cron) fica em OUTRO arquivo,
-- 20261201120100_schedule_call_reminders.sql, para ser colado só depois do
-- deploy da Edge Function call-reminders.
--
-- Aplicar à mão no SQL Editor (nunca com `supabase db push`).
--
-- Peso no banco: cada inscrição tem ~500 bytes (o endpoint é uma URL longa).
-- Mil pessoas com 2 aparelhos cada dão ~1 MB. push_dedup cresce ~100 bytes
-- por pedido/aceite de conexão.


-- =========================================================
-- PASSO 1: push_subscriptions
-- =========================================================
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- ON DELETE CASCADE: admin-delete-user apaga o profile antes do
  -- auth.users — as inscrições da pessoa somem junto.
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- URL única do serviço de push daquele navegador (Google, Mozilla, Apple).
  -- É praticamente um segredo: quem tem a URL + chaves consegue mandar aviso
  -- para aquele aparelho — por isso só a própria pessoa enxerga a linha.
  endpoint TEXT NOT NULL UNIQUE,
  -- Chaves públicas do navegador usadas para criptografar o aviso
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  -- Só para diagnóstico ("qual aparelho é esse?")
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Último envio que deu certo — atualizado pela Edge Function
  last_used_at TIMESTAMPTZ,

  CONSTRAINT push_subscriptions_endpoint_check
    CHECK (endpoint LIKE 'https://%' AND char_length(endpoint) <= 1000),
  CONSTRAINT push_subscriptions_keys_length_check
    CHECK (char_length(p256dh) <= 200 AND char_length(auth) <= 100),
  CONSTRAINT push_subscriptions_user_agent_length_check
    CHECK (user_agent IS NULL OR char_length(user_agent) <= 500)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id
  ON public.push_subscriptions(user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

-- Cada pessoa vê, cria e apaga só as próprias inscrições. Sem UPDATE: para
-- trocar uma inscrição, o site apaga e cria de novo.
DROP POLICY IF EXISTS "Ver as proprias inscricoes de push" ON public.push_subscriptions;
CREATE POLICY "Ver as proprias inscricoes de push"
ON public.push_subscriptions FOR SELECT
USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Criar inscricao de push em nome proprio" ON public.push_subscriptions;
CREATE POLICY "Criar inscricao de push em nome proprio"
ON public.push_subscriptions FOR INSERT
WITH CHECK (auth.uid() = user_id AND last_used_at IS NULL);

DROP POLICY IF EXISTS "Apagar as proprias inscricoes de push" ON public.push_subscriptions;
CREATE POLICY "Apagar as proprias inscricoes de push"
ON public.push_subscriptions FOR DELETE
USING (auth.uid() = user_id);


-- =========================================================
-- PASSO 2: push_dedup
-- =========================================================
-- Chave do tipo 'connection_request:<id>' / 'connection_accepted:<id>'. A
-- Edge Function tenta inserir a chave antes de avisar: se já existe (erro
-- 23505), o aviso já saiu e ela não manda de novo.
-- RLS ligada e NENHUMA policy: ninguém do site lê nem escreve aqui, só a
-- service role.
CREATE TABLE IF NOT EXISTS public.push_dedup (
  key TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT push_dedup_key_length_check CHECK (char_length(key) <= 200)
);

ALTER TABLE public.push_dedup ENABLE ROW LEVEL SECURITY;


-- =========================================================
-- PASSO 3: call_invites.reminder_sent_at
-- =========================================================
-- Quando o lembrete de 1 hora saiu. Ninguém altera pelo site: call_invites
-- não tem policy de UPDATE (ver 20261015120000_add_call_invites.sql).
ALTER TABLE public.call_invites
  ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ;


-- =========================================================
-- PASSO 4: quais calls precisam de lembrete agora
-- =========================================================
-- Uma regra só, usada em dois lugares: pelo agendamento (para decidir se
-- chama a Edge Function) e por claim_due_call_reminders (abaixo).
--
-- - confirmada, lembrete ainda não enviado;
-- - começa nos próximos 60 minutos (o agendamento roda a cada 5 min, então
--   o lembrete chega entre 55 e 60 minutos antes);
-- - foi confirmada com pelo menos 60 minutos de antecedência: quem confirma
--   em cima da hora acabou de ver o horário, não precisa de lembrete.
--   updated_at = momento da confirmação, porque depois de confirmada a
--   linha só muda de novo se for cancelada (e aí sai da regra pelo status).
CREATE OR REPLACE FUNCTION public.call_reminder_is_due(ci public.call_invites)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT ci.status = 'confirmado'
    AND ci.reminder_sent_at IS NULL
    AND ci.chosen_time > now()
    AND ci.chosen_time <= now() + interval '60 minutes'
    AND ci.updated_at <= ci.chosen_time - interval '60 minutes';
$$;

-- Marca reminder_sent_at e devolve as calls marcadas POR ESTA chamada. Se
-- duas execuções rodarem juntas, a segunda espera a primeira e, ao
-- reavaliar o WHERE, já vê reminder_sent_at preenchido — não devolve nada.
-- Sem SECURITY DEFINER: só a service role (Edge Function call-reminders)
-- executa, e ela já tem acesso à tabela.
CREATE OR REPLACE FUNCTION public.claim_due_call_reminders()
RETURNS SETOF public.call_invites
LANGUAGE sql
VOLATILE
SET search_path = public
AS $$
  UPDATE public.call_invites ci
  SET reminder_sent_at = now()
  WHERE public.call_reminder_is_due(ci)
  RETURNING ci.*;
$$;

REVOKE ALL ON FUNCTION public.call_reminder_is_due(public.call_invites) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_due_call_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_reminder_is_due(public.call_invites) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_due_call_reminders() TO service_role;


-- =========================================================
-- PASSO 5 (opcional) — Validação manual pós-aplicação
-- =========================================================
-- Deve listar 3 policies (SELECT, INSERT, DELETE):
--   SELECT policyname, cmd FROM pg_policies WHERE tablename = 'push_subscriptions';
-- Deve listar 0 policies (de propósito):
--   SELECT policyname FROM pg_policies WHERE tablename = 'push_dedup';
-- Deve mostrar a coluna nova:
--   SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'call_invites' AND column_name = 'reminder_sent_at';
-- Deve retornar 2 linhas:
--   SELECT proname FROM pg_proc
--   WHERE proname IN ('call_reminder_is_due', 'claim_due_call_reminders');
