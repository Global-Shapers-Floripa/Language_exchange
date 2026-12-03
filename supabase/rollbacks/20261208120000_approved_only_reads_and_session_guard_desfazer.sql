-- DESFAZ a migration 20261208120000_approved_only_reads_and_session_guard.sql
--
-- ATENÇÃO: desfazer REABRE as brechas que ela fecha (conta pendente lendo o
-- diretório de membros e sessões públicas; sessão "pública" sem o parceiro
-- aprovar). Use só se a migration quebrar algum fluxo do site e não houver
-- correção rápida — e reaplique assim que possível.
--
-- Volta as 5 condições exatamente ao texto de antes (conferido no banco em
-- 2026-12-02), remove o trigger de sessions e a função is_approved_user().
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

ALTER POLICY "Leitura de perfis proprios aprovados ou por admin"
ON public.profiles
USING ((auth.uid() = id) OR (is_approved = true) OR public.is_admin());

ALTER POLICY "Ver sessoes proprias, como parceiro, ou publicas"
ON public.sessions
USING ((auth.uid() = user_id) OR (auth.uid() = partner_id) OR (status = 'publica'::text));

ALTER POLICY "Leitura publica de curtidas"
ON public.session_reactions
USING (true);

ALTER POLICY "Permitir leitura para os usuários envolvidos"
ON public.connection_requests
USING ((auth.uid() = sender_id) OR (auth.uid() = receiver_id));

ALTER POLICY "Usuario curte com seu proprio id"
ON public.session_reactions
WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS sessions_guard_client_write ON public.sessions;
DROP FUNCTION IF EXISTS public.sessions_guard_client_write();

-- Só depois das policies acima: enquanto alguma ainda usa a função, o DROP
-- falharia (e a transação inteira seria desfeita, sem estrago).
DROP FUNCTION IF EXISTS public.is_approved_user();

COMMIT;

-- Conferência (só leitura): as linhas devem ser true
SELECT verificacao, ok FROM (VALUES
  ('nenhuma policy usa mais is_approved_user',
    NOT EXISTS (SELECT 1 FROM pg_policies
                WHERE schemaname = 'public'
                  AND (coalesce(qual, '') LIKE '%is_approved_user%'
                    OR coalesce(with_check, '') LIKE '%is_approved_user%'))),
  ('função is_approved_user removida',
    to_regprocedure('public.is_approved_user()') IS NULL),
  ('trigger de sessions removido',
    NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'sessions_guard_client_write')),
  ('curtidas voltaram a ser lidas por qualquer logado',
    EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'session_reactions'
              AND policyname = 'Leitura publica de curtidas' AND qual = 'true'))
) AS v(verificacao, ok);
