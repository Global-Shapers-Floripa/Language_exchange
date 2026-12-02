-- Corrige os avisos importantes do Security Advisor do Supabase:
-- funções que visitantes sem login podiam executar, políticas de RLS que
-- valiam também para quem não está logado, regras do Storage abertas
-- demais e duas funções sem search_path fixo.
--
-- Contexto (conferido no banco em 2026-12-02, antes de escrever isto):
--
-- 1. FUNÇÕES. O Supabase dá EXECUTE em toda função nova DIRETAMENTE para
--    'anon' (visitante sem login), além de 'authenticated'. As migrations
--    antigas faziam só "REVOKE ALL ... FROM PUBLIC", que não tira essa
--    permissão direta — por isso approve_profile, approve_public_session,
--    is_admin e touch_last_seen continuavam executáveis por 'anon'. Todas
--    já conferem auth.uid() por dentro (sem login nada acontece), mas não
--    há motivo para um visitante poder chamá-las. Nenhuma parte do site,
--    nem Edge Function, chama alguma delas sem login.
--
-- 2. POLÍTICAS SEM "TO authenticated". 30 políticas das tabelas do app
--    foram criadas sem dizer a quem valem — então valiam para TODO MUNDO,
--    inclusive 'anon'. Exemplo concreto: com a chave pública (que está no
--    código do site), qualquer pessoa sem login conseguia ler todos os
--    perfis aprovados e todas as sessões públicas. O site só lê/grava essas
--    tabelas com alguém logado (o cadastro também: o INSERT de
--    profile_contacts exige auth.uid() = user_id, então o signUp já devolve
--    sessão). Edge Functions usam o token de quem chama ou a service_role
--    (que ignora RLS); Realtime avalia a RLS com o papel do token
--    ('authenticated'). ALTER POLICY ... TO authenticated muda só o "para
--    quem vale", sem mexer nas condições.
--
-- 3. STORAGE. As regras eram:
--      "Allow read yndkpx_0"        SELECT, todo mundo, bucket profile-photos inteiro
--      "Allow public read yndkpx_0" SELECT, todo mundo, bucket session-proofs inteiro
--      "Allow uploads yndkpx_0"     INSERT, qualquer logado, QUALQUER bucket, qualquer nome
--      "Allow updates yndkpx_0"     UPDATE, qualquer logado, QUALQUER arquivo
--      (nenhuma regra de DELETE)
--    Ou seja: qualquer pessoa listava os dois buckets (inclusive fotos de
--    sessões PRIVADAS, já que o nome do arquivo leva o id da pessoa), e
--    qualquer pessoa logada podia enviar ou sobrescrever o arquivo de
--    qualquer outra — inclusive em email-assets (o logo dos e-mails).
--    E, sem regra de DELETE, os .remove() do site (foto de perfil antiga,
--    foto órfã de sessão) nunca apagaram nada — falhavam em silêncio.
--
--    Os três buckets são públicos: a exibição das fotos usa a URL pública
--    (getPublicUrl), que NÃO passa por estas regras. As regras só controlam
--    listar, enviar, sobrescrever e apagar pela API.
--
--    Regras novas, só para quem está logado e só nos próprios arquivos,
--    pelo nome que o site já usa:
--      profile-photos: profiles/<meu-id>.jpg          (EditProfile.jsx)
--      session-proofs: sessions/session_<meu-id>_...  (useAddSession.js)
--    Leitura (SELECT) do próprio arquivo continua necessária: no Storage,
--    apagar e sobrescrever (upsert) também exigem SELECT. Escolhi o nome do
--    arquivo (e não owner_id) porque funciona igual em todas as operações,
--    inclusive no INSERT, quando a linha ainda não existe — e no banco
--    todos os 150 arquivos têm owner_id igual ao id do nome, então as duas
--    regras dariam o mesmo resultado hoje.
--    email-assets fica sem nenhuma regra de escrita: só pelo painel.
--
-- 4. notify_user_approved(): função de trigger que nenhum trigger usa, com
--    URL de exemplo ('https://SUA_EDGE_FUNCTION_URL') — sobra de um teste
--    antigo. Em vez de fixar search_path, é removida. Sem CASCADE: se algo
--    depender dela, o DROP falha e nada desta migration é aplicado.
--
-- 5. update_profiles_updated_at(): só faz NEW.updated_at = NOW(). Fixar
--    search_path = public, extensions (o mesmo que vale hoje) não muda nada.
--
-- Aplicar à mão no SQL Editor do Supabase (NÃO usar `supabase db push`).
-- Idempotente: rodar duas vezes dá o mesmo resultado. Tudo numa transação:
-- se qualquer passo der erro, nada muda. A conferência no final é só
-- leitura. Para desfazer: supabase/rollbacks/20261206120000_security_advisor_fixes_desfazer.sql

BEGIN;


-- =========================================================
-- PASSO 1: Funções — tirar EXECUTE de PUBLIC e anon
-- =========================================================
-- GRANT para authenticated e service_role só garante explicitamente o que
-- já existe hoje (não muda nada para quem está logado).
REVOKE EXECUTE ON FUNCTION public.approve_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_profile(uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.approve_public_session(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_public_session(uuid, text) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

-- touch_last_seen veio da branch feature/email-scheduling-foundation (já
-- aplicada em produção, mas o arquivo da migration não está na main) — o
-- IF deixa esta migration rodar também num banco que não a tenha.
DO $$
BEGIN
  IF to_regprocedure('public.touch_last_seen(integer)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.touch_last_seen(integer) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.touch_last_seen(integer) TO authenticated, service_role;
  ELSE
    RAISE NOTICE 'touch_last_seen(integer) não existe neste banco — pulada.';
  END IF;
END;
$$;


-- =========================================================
-- PASSO 2: Políticas das tabelas do app passam a valer só para logados
-- =========================================================
-- Lista explícita (não "todas as {public}"), conferida uma a uma: todas são
-- usadas só com alguém logado. Política que não existir é pulada com aviso.
DO $$
DECLARE
  p record;
BEGIN
  FOR p IN
    SELECT * FROM (VALUES
      ('call_invites',        'Criar convite de call para conexao aceita'),
      ('call_invites',        'Participantes veem seus convites de call'),
      ('chat_messages',       'Enviar mensagem para conexao aceita'),
      ('chat_messages',       'Participantes veem suas mensagens'),
      ('chat_reads',          'Ver as proprias leituras de chat'),
      ('connection_requests', 'Admin ve todas as conexoes'),
      ('connection_requests', 'Permitir atualização por quem enviou ou recebeu'),
      -- nome cortado pelo Postgres em 63 bytes (o original termina em "aprovados")
      ('connection_requests', 'Permitir envio de solicitacao por remetente e destinatario apro'),
      ('connection_requests', 'Permitir leitura para os usuários envolvidos'),
      ('connection_requests', 'Receiver pode rejeitar solicitacao recebida'),
      ('connection_requests', 'Sender pode cancelar sua propria solicitacao'),
      ('email_log',           'Admin ve todo o email_log'),
      ('profile_contacts',    'Admin ve todos os contatos'),
      ('profile_contacts',    'Conexao aceita libera contato'),
      ('profile_contacts',    'Usuario atualiza seu proprio contato'),
      ('profile_contacts',    'Usuario insere seu proprio contato'),
      ('profile_contacts',    'Usuario ve seu proprio contato'),
      ('profiles',            'Enable insert for users based on user_id'),
      ('profiles',            'Leitura de perfis proprios aprovados ou por admin'),
      ('push_subscriptions',  'Apagar as proprias inscricoes de push'),
      ('push_subscriptions',  'Criar inscricao de push em nome proprio'),
      ('push_subscriptions',  'Ver as proprias inscricoes de push'),
      ('session_reactions',   'Leitura publica de curtidas'),
      ('session_reactions',   'Usuario curte com seu proprio id'),
      ('session_reactions',   'Usuario remove sua propria curtida'),
      ('sessions',            'Admin ve todas as sessoes'),
      ('sessions',            'Usuários podem atualizar suas próprias sessões'),
      ('sessions',            'Usuários podem criar suas próprias sessões'),
      ('sessions',            'Usuários podem deletar suas próprias sessões'),
      ('sessions',            'Ver sessoes proprias, como parceiro, ou publicas')
    ) AS v(tabela, politica)
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = p.tabela AND policyname = p.politica
    ) THEN
      EXECUTE format('ALTER POLICY %I ON public.%I TO authenticated', p.politica, p.tabela);
    ELSE
      RAISE NOTICE 'Política não encontrada (pulada): %.%', p.tabela, p.politica;
    END IF;
  END LOOP;
END;
$$;


-- =========================================================
-- PASSO 3: Storage — cada pessoa só mexe nos próprios arquivos
-- =========================================================
DROP POLICY IF EXISTS "Allow read yndkpx_0" ON storage.objects;
DROP POLICY IF EXISTS "Allow public read yndkpx_0" ON storage.objects;
DROP POLICY IF EXISTS "Allow uploads yndkpx_0" ON storage.objects;
DROP POLICY IF EXISTS "Allow updates yndkpx_0" ON storage.objects;

-- Foto de perfil: um arquivo só por pessoa, profiles/<id>.jpg
DROP POLICY IF EXISTS "Foto de perfil: dono le o proprio arquivo" ON storage.objects;
CREATE POLICY "Foto de perfil: dono le o proprio arquivo"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'profile-photos'
  AND name = 'profiles/' || (SELECT auth.uid())::text || '.jpg'
);

DROP POLICY IF EXISTS "Foto de perfil: dono envia o proprio arquivo" ON storage.objects;
CREATE POLICY "Foto de perfil: dono envia o proprio arquivo"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'profile-photos'
  AND name = 'profiles/' || (SELECT auth.uid())::text || '.jpg'
);

DROP POLICY IF EXISTS "Foto de perfil: dono atualiza o proprio arquivo" ON storage.objects;
CREATE POLICY "Foto de perfil: dono atualiza o proprio arquivo"
ON storage.objects FOR UPDATE TO authenticated
USING (
  bucket_id = 'profile-photos'
  AND name = 'profiles/' || (SELECT auth.uid())::text || '.jpg'
)
WITH CHECK (
  bucket_id = 'profile-photos'
  AND name = 'profiles/' || (SELECT auth.uid())::text || '.jpg'
);

DROP POLICY IF EXISTS "Foto de perfil: dono apaga o proprio arquivo" ON storage.objects;
CREATE POLICY "Foto de perfil: dono apaga o proprio arquivo"
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'profile-photos'
  AND name = 'profiles/' || (SELECT auth.uid())::text || '.jpg'
);

-- Foto de sessão: sessions/session_<id>_<timestamp>_<aleatório>.<ext>
-- starts_with em vez de LIKE: no LIKE, "_" é curinga.
DROP POLICY IF EXISTS "Foto de sessao: dono le o proprio arquivo" ON storage.objects;
CREATE POLICY "Foto de sessao: dono le o proprio arquivo"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'session-proofs'
  AND starts_with(name, 'sessions/session_' || (SELECT auth.uid())::text || '_')
);

DROP POLICY IF EXISTS "Foto de sessao: dono envia o proprio arquivo" ON storage.objects;
CREATE POLICY "Foto de sessao: dono envia o proprio arquivo"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'session-proofs'
  AND starts_with(name, 'sessions/session_' || (SELECT auth.uid())::text || '_')
);

DROP POLICY IF EXISTS "Foto de sessao: dono atualiza o proprio arquivo" ON storage.objects;
CREATE POLICY "Foto de sessao: dono atualiza o proprio arquivo"
ON storage.objects FOR UPDATE TO authenticated
USING (
  bucket_id = 'session-proofs'
  AND starts_with(name, 'sessions/session_' || (SELECT auth.uid())::text || '_')
)
WITH CHECK (
  bucket_id = 'session-proofs'
  AND starts_with(name, 'sessions/session_' || (SELECT auth.uid())::text || '_')
);

DROP POLICY IF EXISTS "Foto de sessao: dono apaga o proprio arquivo" ON storage.objects;
CREATE POLICY "Foto de sessao: dono apaga o proprio arquivo"
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'session-proofs'
  AND starts_with(name, 'sessions/session_' || (SELECT auth.uid())::text || '_')
);


-- =========================================================
-- PASSO 4: Função de trigger sem uso
-- =========================================================
DROP FUNCTION IF EXISTS public.notify_user_approved();


-- =========================================================
-- PASSO 5: search_path fixo
-- =========================================================
ALTER FUNCTION public.update_profiles_updated_at() SET search_path = public, extensions;

COMMIT;


-- =========================================================
-- CONFERÊNCIA (só leitura) — a coluna "ok" deve ser true em todas as linhas
-- =========================================================
WITH funcs AS (
  SELECT p.oid, p.proname::text AS proname
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN ('approve_profile', 'approve_public_session', 'is_admin', 'touch_last_seen')
),
app_tables AS (
  SELECT unnest(ARRAY[
    'call_invites', 'chat_messages', 'chat_reads', 'connection_requests',
    'email_log', 'profile_contacts', 'profiles', 'push_subscriptions',
    'session_reactions', 'sessions'
  ]) AS t
)
SELECT '1. ' || proname || ': anon NÃO executa' AS verificacao,
       NOT has_function_privilege('anon', oid, 'EXECUTE') AS ok
FROM funcs
UNION ALL
SELECT '1. ' || proname || ': authenticated executa',
       has_function_privilege('authenticated', oid, 'EXECUTE')
FROM funcs
UNION ALL
SELECT '2. nenhuma política das 10 tabelas vale para todo mundo (public/anon)',
       NOT EXISTS (
         SELECT 1 FROM pg_policies
         WHERE schemaname = 'public'
           AND tablename IN (SELECT t FROM app_tables)
           AND roles::text[] && ARRAY['public', 'anon']
       )
UNION ALL
SELECT '2. as 30 políticas agora valem para authenticated',
       (SELECT count(*) FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename IN (SELECT t FROM app_tables)
          AND roles::text[] = ARRAY['authenticated']) >= 30
UNION ALL
SELECT '3. as 4 regras antigas do Storage sumiram',
       NOT EXISTS (
         SELECT 1 FROM pg_policies
         WHERE schemaname = 'storage' AND tablename = 'objects'
           AND policyname LIKE 'Allow %yndkpx_0'
       )
UNION ALL
SELECT '3. as 8 regras novas do Storage existem (só authenticated)',
       (SELECT count(*) FROM pg_policies
        WHERE schemaname = 'storage' AND tablename = 'objects'
          AND (policyname LIKE 'Foto de perfil: %' OR policyname LIKE 'Foto de sessao: %')
          AND roles::text[] = ARRAY['authenticated']) = 8
UNION ALL
SELECT '3. nenhuma regra do Storage com condição "true" ou valendo para todo mundo',
       NOT EXISTS (
         SELECT 1 FROM pg_policies
         WHERE schemaname = 'storage' AND tablename = 'objects'
           AND (coalesce(qual, '') = 'true'
             OR coalesce(with_check, '') = 'true'
             OR roles::text[] && ARRAY['public', 'anon'])
       )
UNION ALL
SELECT '3. buckets continuam públicos (exibição por URL pública)',
       (SELECT count(*) FROM storage.buckets
        WHERE id IN ('profile-photos', 'session-proofs', 'email-assets') AND public) = 3
UNION ALL
SELECT '4. notify_user_approved removida',
       to_regprocedure('public.notify_user_approved()') IS NULL
UNION ALL
SELECT '5. update_profiles_updated_at com search_path fixo',
       EXISTS (
         SELECT 1 FROM pg_proc
         WHERE oid = to_regprocedure('public.update_profiles_updated_at()')
           AND proconfig::text LIKE '%search_path=public, extensions%'
       )
UNION ALL
SELECT '5. trigger de updated_at em profiles continua lá',
       EXISTS (
         SELECT 1 FROM pg_trigger
         WHERE tgname = 'trigger_update_profiles_updated_at'
           AND tgrelid = 'public.profiles'::regclass
       )
ORDER BY 1;

-- Depois: painel → Advisors → Security Advisor → "Rerun linter".
