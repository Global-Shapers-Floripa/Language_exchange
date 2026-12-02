-- DESFAZ supabase/migrations/20261206120000_security_advisor_fixes.sql,
-- voltando EXATAMENTE ao estado conferido no banco em 2026-12-02.
--
-- Esta pasta (supabase/rollbacks/) fica fora de supabase/migrations/ de
-- propósito: nada aqui deve ser aplicado a não ser à mão, quando for
-- preciso voltar atrás. Aplicar no SQL Editor do Supabase.
-- Idempotente e numa transação só.
--
-- ATENÇÃO: desfazer REABRE as brechas que a migration fechou (listar os
-- buckets, qualquer pessoa logada sobrescrever arquivo dos outros, leitura
-- de perfis/sessões sem login). Use só se algo do site quebrar, e só até
-- achar a causa.
--
-- Dá para desfazer só uma parte: cada PASSO abaixo é independente.

BEGIN;


-- =========================================================
-- PASSO 1: Funções — devolve EXECUTE para anon (e PUBLIC onde havia)
-- =========================================================
GRANT EXECUTE ON FUNCTION public.approve_profile(uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.approve_public_session(uuid, text) TO PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon;

DO $$
BEGIN
  IF to_regprocedure('public.touch_last_seen(integer)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.touch_last_seen(integer) TO anon;
  END IF;
END;
$$;


-- =========================================================
-- PASSO 2: Políticas voltam a valer para todo mundo (TO public)
-- =========================================================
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
      EXECUTE format('ALTER POLICY %I ON public.%I TO public', p.politica, p.tabela);
    END IF;
  END LOOP;
END;
$$;


-- =========================================================
-- PASSO 3: Storage — tira as 8 regras novas e recria as 4 antigas
-- =========================================================
DROP POLICY IF EXISTS "Foto de perfil: dono le o proprio arquivo" ON storage.objects;
DROP POLICY IF EXISTS "Foto de perfil: dono envia o proprio arquivo" ON storage.objects;
DROP POLICY IF EXISTS "Foto de perfil: dono atualiza o proprio arquivo" ON storage.objects;
DROP POLICY IF EXISTS "Foto de perfil: dono apaga o proprio arquivo" ON storage.objects;
DROP POLICY IF EXISTS "Foto de sessao: dono le o proprio arquivo" ON storage.objects;
DROP POLICY IF EXISTS "Foto de sessao: dono envia o proprio arquivo" ON storage.objects;
DROP POLICY IF EXISTS "Foto de sessao: dono atualiza o proprio arquivo" ON storage.objects;
DROP POLICY IF EXISTS "Foto de sessao: dono apaga o proprio arquivo" ON storage.objects;

DROP POLICY IF EXISTS "Allow read yndkpx_0" ON storage.objects;
CREATE POLICY "Allow read yndkpx_0"
ON storage.objects FOR SELECT TO public
USING (bucket_id = 'profile-photos');

DROP POLICY IF EXISTS "Allow public read yndkpx_0" ON storage.objects;
CREATE POLICY "Allow public read yndkpx_0"
ON storage.objects FOR SELECT TO public
USING (bucket_id = 'session-proofs');

DROP POLICY IF EXISTS "Allow uploads yndkpx_0" ON storage.objects;
CREATE POLICY "Allow uploads yndkpx_0"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (true);

DROP POLICY IF EXISTS "Allow updates yndkpx_0" ON storage.objects;
CREATE POLICY "Allow updates yndkpx_0"
ON storage.objects FOR UPDATE TO authenticated
USING (true);


-- =========================================================
-- PASSO 4: Recria notify_user_approved (definição copiada do banco)
-- =========================================================
-- Nenhum trigger a usava antes da remoção, então não há trigger a recriar.
CREATE OR REPLACE FUNCTION public.notify_user_approved()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if old.is_approved = false and new.is_approved = true then

    perform net.http_post(
      url := 'https://SUA_EDGE_FUNCTION_URL',
      headers := jsonb_build_object('Content-Type', 'application/json'),
      body := jsonb_build_object(
        'email', new.email,
        'name', new.full_name
      )
    );

  end if;

  return new;
end;
$function$;


-- =========================================================
-- PASSO 5: Tira o search_path fixo
-- =========================================================
ALTER FUNCTION public.update_profiles_updated_at() RESET search_path;

COMMIT;


-- =========================================================
-- CONFERÊNCIA (só leitura) — deve mostrar o estado antigo
-- =========================================================
SELECT 'storage' AS onde, policyname AS nome, cmd || ' · roles=' || roles::text AS detalhe
FROM pg_policies
WHERE schemaname = 'storage' AND tablename = 'objects'
UNION ALL
SELECT 'função', p.proname::text,
       'anon=' || has_function_privilege('anon', p.oid, 'EXECUTE')
       || ' · search_path=' || coalesce(array_to_string(p.proconfig, ','), '(não fixado)')
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('approve_profile', 'approve_public_session', 'is_admin',
                    'touch_last_seen', 'notify_user_approved', 'update_profiles_updated_at')
UNION ALL
SELECT 'políticas TO public (esperado 30)', '', count(*)::text
FROM pg_policies
WHERE schemaname = 'public' AND roles::text[] = ARRAY['public']
ORDER BY 1, 2;
