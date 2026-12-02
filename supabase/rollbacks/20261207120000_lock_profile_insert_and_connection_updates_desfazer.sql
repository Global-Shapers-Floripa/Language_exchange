-- DESFAZ a migration 20261207120000_lock_profile_insert_and_connection_updates.sql
--
-- ATENÇÃO: desfazer REABRE as duas brechas que ela fecha (cadastro virando
-- admin e conexão "forjada"). Use só se a migration quebrar algum fluxo do
-- site e não houver correção rápida — e reaplique assim que possível.
--
-- Volta exatamente ao estado anterior:
--   - profiles: INSERT de tabela inteira para authenticated e anon (o padrão
--     do Supabase), sem o trigger profiles_force_safe_insert;
--   - connection_requests: INSERT e UPDATE de tabela inteira para
--     authenticated e anon, sem o trigger connection_requests_guard_update,
--     e a policy de INSERT antiga (sem exigir 'pendente').
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

-- =========================================================
-- profiles
-- =========================================================
DROP TRIGGER IF EXISTS profiles_force_safe_insert ON public.profiles;
DROP FUNCTION IF EXISTS public.profiles_force_safe_insert();

GRANT INSERT ON public.profiles TO authenticated, anon;

-- =========================================================
-- connection_requests
-- =========================================================
DROP TRIGGER IF EXISTS connection_requests_guard_update ON public.connection_requests;
DROP FUNCTION IF EXISTS public.connection_requests_guard_update();

GRANT INSERT, UPDATE ON public.connection_requests TO authenticated, anon;

DROP POLICY IF EXISTS "Enviar pedido pendente entre aprovados" ON public.connection_requests;
DROP POLICY IF EXISTS "Permitir envio de solicitacao por remetente e destinatario apro"
  ON public.connection_requests;

-- Policy antiga (migration 20260710130000 + "TO authenticated" da
-- 20261206120000). O Postgres corta o nome em 63 bytes, como antes.
CREATE POLICY "Permitir envio de solicitacao por remetente e destinatario aprovados"
ON public.connection_requests FOR INSERT TO authenticated
WITH CHECK (
  auth.uid() = sender_id
  AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = sender_id
      AND is_approved = true
  )
  AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = receiver_id
      AND is_approved = true
  )
);

COMMIT;

-- Conferência (só leitura): as 4 linhas devem ser true
SELECT verificacao, ok FROM (VALUES
  ('profiles: trigger removido',
    NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'profiles_force_safe_insert')),
  ('profiles: INSERT de tabela de volta para authenticated',
    has_table_privilege('authenticated', 'public.profiles', 'INSERT')),
  ('connection_requests: trigger removido',
    NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'connection_requests_guard_update')),
  ('connection_requests: policy antiga de volta',
    EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'connection_requests'
              AND policyname = 'Permitir envio de solicitacao por remetente e destinatario apro'))
) AS v(verificacao, ok);
