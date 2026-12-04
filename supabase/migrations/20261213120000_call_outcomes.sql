-- Migração: "Não pratiquei" (resposta ao lembrete "Vocês praticaram?")
--
-- Depois de uma call confirmada que já terminou, a seção Calls (topo da
-- página Sessões) pergunta "Vocês praticaram com X?" por até 14 dias. Até
-- aqui a única saída era registrar a sessão. Agora a pessoa também pode
-- dizer que NÃO praticou e por quê; a pergunta some só para ela.
--
-- Tabela call_outcomes: uma linha por (call, pessoa).
--   call_id      → call_invites (CASCADE: some junto com o convite)
--   user_id      → quem respondeu (CASCADE junto com o perfil)
--   outcome      → por enquanto só 'nao_praticou' (deixa espaço para outros)
--   reason       → 'outro_nao_apareceu' | 'eu_nao_pude' | 'remarcamos' |
--                  'problema_tecnico' | 'outro'
--   reason_text  → só com reason = 'outro', opcional, 1–300 caracteres
--   created_at   → sempre now() (o site não tem permissão nessa coluna)
--
-- Regras (no banco, não só no site):
-- - gravar: só a própria resposta (user_id = quem está logado), conta
--   aprovada, participante da call, call 'confirmado' que JÁ TERMINOU
--   (chosen_time + duração <= agora);
-- - uma vez por pessoa: chave primária (call_id, user_id) → erro 23505 na
--   segunda tentativa (o site trata como "já respondida");
-- - sem UPDATE/DELETE: não há policy nem GRANT;
-- - ler: só a própria linha (o site precisa para esconder a pergunta) e
--   admin (aba Sessões). A outra pessoa da call não lê a sua resposta.
--
-- Por que policy e não função SECURITY DEFINER: é um INSERT simples numa
-- tabela nova; a policy + GRANT só das colunas necessárias + chave primária
-- fecham tudo sem código extra.
--
-- Aplicar à mão no SQL Editor (NÃO usar `supabase db push`). Tudo numa
-- transação. Desfazer: supabase/rollbacks/20261213120000_call_outcomes_desfazer.sql
-- Teste de brechas: supabase/queries/teste_brechas_nao_pratiquei_editar.sql

BEGIN;

-- =========================================================
-- PASSO 1: tabela
-- =========================================================
CREATE TABLE IF NOT EXISTS public.call_outcomes (
  call_id UUID NOT NULL REFERENCES public.call_invites(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  outcome TEXT NOT NULL DEFAULT 'nao_praticou',
  reason TEXT NOT NULL,
  reason_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (call_id, user_id),
  CONSTRAINT call_outcomes_outcome_check
    CHECK (outcome IN ('nao_praticou')),
  CONSTRAINT call_outcomes_reason_check
    CHECK (reason IN ('outro_nao_apareceu', 'eu_nao_pude', 'remarcamos', 'problema_tecnico', 'outro')),
  -- Texto só em "Outro", sem string vazia (o site manda null quando em branco)
  CONSTRAINT call_outcomes_reason_text_check
    CHECK (
      reason_text IS NULL
      OR (reason = 'outro' AND char_length(btrim(reason_text)) BETWEEN 1 AND 300)
    )
);

-- Admin lista os textos de "Outro" do mais recente para o mais antigo
CREATE INDEX IF NOT EXISTS call_outcomes_created_at_idx
  ON public.call_outcomes (created_at DESC);

ALTER TABLE public.call_outcomes ENABLE ROW LEVEL SECURITY;


-- =========================================================
-- PASSO 2: permissões
-- =========================================================
-- O Supabase dá ALL em toda tabela nova para anon e authenticated — tira
-- tudo e devolve só o necessário. INSERT só destas colunas: created_at fica
-- sempre no default (now()).
REVOKE ALL ON public.call_outcomes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.call_outcomes TO authenticated;
GRANT INSERT (call_id, user_id, outcome, reason, reason_text)
  ON public.call_outcomes TO authenticated;


-- =========================================================
-- PASSO 3: policies
-- =========================================================
DROP POLICY IF EXISTS "Ler a propria resposta ou admin" ON public.call_outcomes;
CREATE POLICY "Ler a propria resposta ou admin"
ON public.call_outcomes FOR SELECT TO authenticated
USING (
  user_id = auth.uid()
  OR (SELECT public.is_admin())
);

-- A subquery em call_invites roda com a RLS de quem grava (só enxerga os
-- convites dos quais participa) — e ainda confere o papel explicitamente.
DROP POLICY IF EXISTS "Gravar a propria resposta depois da call" ON public.call_outcomes;
CREATE POLICY "Gravar a propria resposta depois da call"
ON public.call_outcomes FOR INSERT TO authenticated
WITH CHECK (
  user_id = auth.uid()
  AND (SELECT public.is_approved_user())
  AND EXISTS (
    SELECT 1 FROM public.call_invites ci
    WHERE ci.id = call_outcomes.call_id
      AND auth.uid() IN (ci.sender_id, ci.receiver_id)
      AND ci.status = 'confirmado'
      AND ci.chosen_time + make_interval(mins => ci.duration_minutes) <= now()
  )
);

COMMIT;


-- =========================================================
-- CONFERÊNCIA (só leitura) — a coluna "ok" deve ser true em todas as linhas
-- =========================================================
SELECT verificacao, ok FROM (VALUES
  ('1. tabela existe com RLS ligada',
    EXISTS (SELECT 1 FROM pg_class
            WHERE oid = to_regclass('public.call_outcomes') AND relrowsecurity)),
  ('2. anon não lê nem grava',
    NOT has_table_privilege('anon', 'public.call_outcomes', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.call_outcomes', 'INSERT')),
  ('2. authenticated não faz UPDATE/DELETE',
    NOT has_table_privilege('authenticated', 'public.call_outcomes', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.call_outcomes', 'DELETE')),
  ('2. authenticated não grava created_at',
    NOT has_column_privilege('authenticated', 'public.call_outcomes', 'created_at', 'INSERT')),
  ('3. 2 policies, as duas só para authenticated',
    (SELECT count(*) FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'call_outcomes'
       AND roles::text[] = ARRAY['authenticated']) = 2)
) AS v(verificacao, ok)
ORDER BY 1;
