-- Fecha duas brechas de lógica achadas na auditoria de segurança de
-- 2026-12-02 (confirmadas no banco pelas consultas Q2/Q4):
--
-- C1. CADASTRO VIRANDO ADMIN. A migration 20260704120000 restringiu por
--     coluna só o UPDATE de 'profiles'; o INSERT continuava liberado em
--     TODAS as colunas para 'authenticated' (e 'anon'). Como o próprio
--     navegador cria a linha de 'profiles' no cadastro (SignUp.jsx), qualquer
--     pessoa podia chamar a API com a chave pública, criar uma conta e
--     inserir o próprio perfil já com is_admin = true e is_approved = true.
--
-- A2. CONEXÃO "FORJADA". Em 'connection_requests', o INSERT não exigia
--     status = 'pendente', e o UPDATE liberava todas as colunas para quem
--     enviou OU recebeu. Dava para inserir um pedido já 'aceito', ou enviar
--     e aceitar o próprio pedido — e "conexão aceita" é o que libera e-mail,
--     telefone e WeForum (profile_contacts), o chat e os convites de call.
--
-- O que esta migration faz:
--   PASSO 1 — profiles: INSERT só nas colunas que o cadastro usa + trigger
--             que força is_admin/is_approved/approved_at "seguros".
--   PASSO 2 — connection_requests: INSERT só como 'pendente' e só nas
--             colunas que o site manda.
--   PASSO 3 — connection_requests: UPDATE só em status e favoritos + trigger
--             com as regras de quem pode mudar o quê.
--
-- Nenhuma mudança no site é necessária: todos os fluxos atuais (cadastro,
-- enviar, aceitar, match mútuo, recusar, cancelar, desfazer e favoritar)
-- já usam só o que continua permitido. Detalhes em cada passo.
--
-- Aplicar à mão no SQL Editor do Supabase (NÃO usar `supabase db push`).
-- Idempotente (pode colar de novo) e tudo numa transação: se qualquer passo
-- der erro, nada muda. A conferência no final é só leitura.
-- Para desfazer: supabase/rollbacks/20261207120000_lock_profile_insert_and_connection_updates_desfazer.sql

BEGIN;


-- =========================================================
-- PASSO 1: profiles — INSERT só nas colunas do cadastro
-- =========================================================
-- REVOKE de tabela também tira qualquer GRANT por coluna que exista, então
-- o GRANT abaixo passa a ser a lista completa do que dá para inserir.
--
-- Colunas = exatamente as que SignUp.jsx manda no INSERT:
--   id, full_name, hub, is_approved, preferred_language
-- is_approved continua na lista só porque o site manda "is_approved: false"
-- explicitamente — tirar daqui quebraria o cadastro até um deploy novo do
-- site. Não é brecha: o trigger abaixo força false de qualquer jeito.
-- hub também é autodeclarado no cadastro (o admin confere antes de aprovar).
-- Ficam de fora: is_admin, approved_at, last_seen_at, created_at etc.
-- 'anon' (sem login) não insere nada: o cadastro já tem sessão nesse ponto.
REVOKE INSERT ON public.profiles FROM authenticated, anon;

GRANT INSERT (id, full_name, hub, is_approved, preferred_language)
  ON public.profiles TO authenticated;

-- Segunda trava, para o caso de alguém um dia alargar o GRANT acima sem
-- perceber: todo perfil criado por um usuário logado nasce não-admin e
-- pendente. auth.uid() é NULL no SQL Editor e na service role, então
-- inserções feitas à mão (ex.: E2E_TEST_DATA_SETUP.sql) não são afetadas.
-- approved_at existe em produção (migration 20260911100000, da branch
-- feature/email-scheduling-foundation, já aplicada).
CREATE OR REPLACE FUNCTION public.profiles_force_safe_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.is_admin := false;
    NEW.is_approved := false;
    NEW.approved_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.profiles_force_safe_insert() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_force_safe_insert ON public.profiles;
CREATE TRIGGER profiles_force_safe_insert
  BEFORE INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.profiles_force_safe_insert();


-- =========================================================
-- PASSO 2: connection_requests — INSERT só como 'pendente'
-- =========================================================
-- Mesmas condições da policy antiga (migration 20260710130000: remetente é
-- quem está logado e os dois aprovados) + status = 'pendente' + não pode
-- ser para si mesmo. O nome antigo foi cortado pelo Postgres em 63 bytes;
-- o DROP usa o nome cortado.
DROP POLICY IF EXISTS "Permitir envio de solicitacao por remetente e destinatario apro"
  ON public.connection_requests;
DROP POLICY IF EXISTS "Enviar pedido pendente entre aprovados" ON public.connection_requests;

CREATE POLICY "Enviar pedido pendente entre aprovados"
ON public.connection_requests FOR INSERT TO authenticated
WITH CHECK (
  auth.uid() = sender_id
  AND status = 'pendente'
  AND sender_id <> receiver_id
  AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = sender_id AND is_approved = true
  )
  AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = receiver_id AND is_approved = true
  )
);

-- Colunas = exatamente as que PartnerModal.jsx manda ao enviar um pedido.
-- Favoritos nascem com o valor padrão da tabela.
REVOKE INSERT ON public.connection_requests FROM authenticated, anon;
GRANT INSERT (sender_id, receiver_id, status) ON public.connection_requests TO authenticated;


-- =========================================================
-- PASSO 3: connection_requests — UPDATE só em status e favoritos
-- =========================================================
-- O site só faz dois tipos de UPDATE:
--   - aceitar (botão "Aceitar" e o match mútuo): status 'pendente' →
--     'aceito', sempre feito por quem RECEBEU o pedido;
--   - favoritar: cada pessoa muda só a própria coluna
--     (favorited_by_sender / favorited_by_receiver, Parceiros.jsx).
-- Recusar, cancelar e desfazer conexão são DELETE — não mudam aqui.
-- sender_id/receiver_id ficam fora do GRANT: ninguém troca o "com quem".
REVOKE UPDATE ON public.connection_requests FROM authenticated, anon;
GRANT UPDATE (status, favorited_by_sender, favorited_by_receiver)
  ON public.connection_requests TO authenticated;

-- A policy de UPDATE existente ("Permitir atualização por quem enviou ou
-- recebeu") continua decidindo QUAIS LINHAS cada um alcança; este trigger
-- decide O QUE cada um pode mudar nelas:
--   - status: só de 'pendente' para 'aceito' ou 'rejeitado', e só por quem
--     recebeu o pedido;
--   - favorited_by_sender: só quem enviou; favorited_by_receiver: só quem
--     recebeu;
--   - sender_id/receiver_id: nunca (já barrado pelo GRANT; aqui de novo).
-- auth.uid() NULL (SQL Editor, service role) passa direto, para correções
-- feitas à mão. Recusa vira erro explícito (código 42501, o mesmo de
-- "permissão negada"), não um UPDATE silencioso de 0 linhas.
CREATE OR REPLACE FUNCTION public.connection_requests_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.sender_id IS DISTINCT FROM OLD.sender_id
     OR NEW.receiver_id IS DISTINCT FROM OLD.receiver_id THEN
    RAISE EXCEPTION 'Não é permitido mudar quem participa da conexão.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF v_uid IS DISTINCT FROM OLD.receiver_id THEN
      RAISE EXCEPTION 'Só quem recebeu o pedido pode respondê-lo.'
        USING ERRCODE = '42501';
    END IF;
    IF OLD.status IS DISTINCT FROM 'pendente'
       OR NEW.status NOT IN ('aceito', 'rejeitado') THEN
      RAISE EXCEPTION 'Mudança de status não permitida (% → %).', OLD.status, NEW.status
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.favorited_by_sender IS DISTINCT FROM OLD.favorited_by_sender
     AND v_uid IS DISTINCT FROM OLD.sender_id THEN
    RAISE EXCEPTION 'Cada pessoa só pode mudar o próprio favorito.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.favorited_by_receiver IS DISTINCT FROM OLD.favorited_by_receiver
     AND v_uid IS DISTINCT FROM OLD.receiver_id THEN
    RAISE EXCEPTION 'Cada pessoa só pode mudar o próprio favorito.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.connection_requests_guard_update() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS connection_requests_guard_update ON public.connection_requests;
CREATE TRIGGER connection_requests_guard_update
  BEFORE UPDATE ON public.connection_requests
  FOR EACH ROW EXECUTE FUNCTION public.connection_requests_guard_update();

COMMIT;


-- =========================================================
-- CONFERÊNCIA (só leitura) — a coluna "ok" deve ser true em todas as linhas
-- =========================================================
SELECT verificacao, ok FROM (VALUES
  ('1. profiles: logado NÃO insere is_admin',
    NOT has_column_privilege('authenticated', 'public.profiles', 'is_admin', 'INSERT')),
  ('1. profiles: logado NÃO insere approved_at',
    NOT has_column_privilege('authenticated', 'public.profiles', 'approved_at', 'INSERT')),
  ('1. profiles: logado insere as 5 colunas do cadastro',
    has_column_privilege('authenticated', 'public.profiles', 'id', 'INSERT')
    AND has_column_privilege('authenticated', 'public.profiles', 'full_name', 'INSERT')
    AND has_column_privilege('authenticated', 'public.profiles', 'hub', 'INSERT')
    AND has_column_privilege('authenticated', 'public.profiles', 'is_approved', 'INSERT')
    AND has_column_privilege('authenticated', 'public.profiles', 'preferred_language', 'INSERT')),
  ('1. profiles: anon não insere nenhuma coluna',
    NOT has_any_column_privilege('anon', 'public.profiles', 'INSERT')),
  ('1. profiles: UPDATE de is_admin/is_approved/hub continua bloqueado',
    NOT has_column_privilege('authenticated', 'public.profiles', 'is_admin', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.profiles', 'is_approved', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.profiles', 'hub', 'UPDATE')),
  ('1. profiles: trigger profiles_force_safe_insert existe',
    EXISTS (SELECT 1 FROM pg_trigger
            WHERE tgname = 'profiles_force_safe_insert'
              AND tgrelid = 'public.profiles'::regclass AND tgenabled <> 'D')),
  ('2. connection_requests: policy antiga de INSERT sumiu',
    NOT EXISTS (SELECT 1 FROM pg_policies
                WHERE schemaname = 'public' AND tablename = 'connection_requests'
                  AND policyname = 'Permitir envio de solicitacao por remetente e destinatario apro')),
  ('2. connection_requests: policy nova exige pendente e vale só para logados',
    EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'connection_requests'
              AND policyname = 'Enviar pedido pendente entre aprovados'
              AND cmd = 'INSERT'
              AND roles::text[] = ARRAY['authenticated']
              AND with_check LIKE '%pendente%')),
  ('2. connection_requests: só uma policy de INSERT',
    (SELECT count(*) FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'connection_requests' AND cmd = 'INSERT') = 1),
  ('2. connection_requests: INSERT só em sender_id/receiver_id/status',
    has_column_privilege('authenticated', 'public.connection_requests', 'sender_id', 'INSERT')
    AND has_column_privilege('authenticated', 'public.connection_requests', 'receiver_id', 'INSERT')
    AND has_column_privilege('authenticated', 'public.connection_requests', 'status', 'INSERT')
    AND NOT has_column_privilege('authenticated', 'public.connection_requests', 'favorited_by_sender', 'INSERT')
    AND NOT has_column_privilege('authenticated', 'public.connection_requests', 'favorited_by_receiver', 'INSERT')),
  ('3. connection_requests: UPDATE em status e nos 2 favoritos',
    has_column_privilege('authenticated', 'public.connection_requests', 'status', 'UPDATE')
    AND has_column_privilege('authenticated', 'public.connection_requests', 'favorited_by_sender', 'UPDATE')
    AND has_column_privilege('authenticated', 'public.connection_requests', 'favorited_by_receiver', 'UPDATE')),
  ('3. connection_requests: NÃO atualiza sender_id/receiver_id',
    NOT has_column_privilege('authenticated', 'public.connection_requests', 'sender_id', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.connection_requests', 'receiver_id', 'UPDATE')),
  ('3. connection_requests: anon não insere nem atualiza nada',
    NOT has_any_column_privilege('anon', 'public.connection_requests', 'INSERT')
    AND NOT has_any_column_privilege('anon', 'public.connection_requests', 'UPDATE')),
  ('3. connection_requests: trigger connection_requests_guard_update existe',
    EXISTS (SELECT 1 FROM pg_trigger
            WHERE tgname = 'connection_requests_guard_update'
              AND tgrelid = 'public.connection_requests'::regclass AND tgenabled <> 'D'))
) AS v(verificacao, ok)
ORDER BY 1;
