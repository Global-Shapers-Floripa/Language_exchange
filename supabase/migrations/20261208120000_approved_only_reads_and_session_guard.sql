-- Fecha dois achados da auditoria de segurança de 2026-12-02:
--
-- A3. QUALQUER CONTA LIA O DIRETÓRIO DE MEMBROS. A leitura de perfis
--     aprovados, sessões públicas e curtidas valia para qualquer pessoa
--     logada — inclusive uma conta PENDENTE recém-criada, que nunca foi
--     aprovada (o cadastro é aberto). Chamando a API com o próprio token, ela
--     baixava nome, foto, país, hub, descrição e interesses de todos, além
--     das sessões públicas (nota e foto). Agora, ver dados de OUTRAS pessoas
--     exige estar aprovada; a própria linha continua sempre visível (login,
--     tela de pendente e troca de idioma dependem disso) e admin vê tudo.
--
-- M1. SESSÃO "PÚBLICA" SEM O PARCEIRO APROVAR. O INSERT/UPDATE de 'sessions'
--     só conferia user_id = auth.uid(): dava para gravar status 'publica'
--     direto, escolher qualquer partner_id (mesmo sem conexão) e trocar o
--     parceiro ou a nota depois da aprovação. Agora um trigger valida toda
--     escrita feita pelo site/API.
--
-- O que esta migration faz:
--   PASSO 1 — função is_approved_user() (mesmo padrão de is_admin()).
--   PASSO 2 — leitura: profiles, sessions, session_reactions e
--             connection_requests passam a exigir quem lê aprovado para ver
--             dados de outras pessoas. As 6 views (insígnias e
--             session_reaction_counts) têm security_invoker = on e leem só
--             sessions/session_reactions — passam a seguir as regras novas
--             sozinhas, sem mudança.
--   PASSO 3 — curtida: só quem está aprovado, numa sessão que consegue ver.
--   PASSO 4 — trigger em sessions (regras de escrita do site).
--
-- Nenhuma mudança no site é necessária (detalhes em cada passo).
--
-- Aplicar à mão no SQL Editor do Supabase (NÃO usar `supabase db push`).
-- Idempotente (pode colar de novo) e tudo numa transação: se qualquer passo
-- der erro, nada muda. A conferência no final é só leitura.
-- Para desfazer: supabase/rollbacks/20261208120000_approved_only_reads_and_session_guard_desfazer.sql

BEGIN;


-- =========================================================
-- PASSO 1: is_approved_user()
-- =========================================================
-- "Quem está logado já foi aprovado?". SECURITY DEFINER pelo mesmo motivo
-- de is_admin(): é usada dentro da própria policy de 'profiles', e uma
-- subquery direta lá arriscaria recursão de RLS. Nas policies entra como
-- (SELECT public.is_approved_user()), para o Postgres calcular uma vez por
-- consulta, não uma vez por linha.
CREATE OR REPLACE FUNCTION public.is_approved_user()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND is_approved = true
  );
$$;

REVOKE EXECUTE ON FUNCTION public.is_approved_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_approved_user() TO authenticated, service_role;


-- =========================================================
-- PASSO 2: leitura só para quem está aprovado
-- =========================================================
-- ALTER POLICY muda só a condição; nome e "TO authenticated" continuam.
--
-- O que uma conta PENDENTE usa e continua funcionando: cadastro (INSERT, não
-- muda aqui), login e DashboardLayout (leem o PRÓPRIO perfil), troca de
-- idioma (UPDATE do próprio perfil — o UPDATE precisa enxergar a linha) e
-- /pending-approval (não lê nada).

-- profiles: própria linha, admin, ou perfil aprovado lido por quem é aprovado
ALTER POLICY "Leitura de perfis proprios aprovados ou por admin"
ON public.profiles
USING (
  auth.uid() = id
  OR public.is_admin()
  OR (is_approved = true AND (SELECT public.is_approved_user()))
);

-- sessions: dono e parceiro sempre; públicas só para quem é aprovado.
-- (A policy "Admin ve todas as sessoes" continua valendo à parte.)
ALTER POLICY "Ver sessoes proprias, como parceiro, ou publicas"
ON public.sessions
USING (
  auth.uid() = user_id
  OR auth.uid() = partner_id
  OR (status = 'publica' AND (SELECT public.is_approved_user()))
);

-- session_reactions: era "true" (qualquer logado); agora quem é aprovado,
-- ou a própria curtida
ALTER POLICY "Leitura publica de curtidas"
ON public.session_reactions
USING (
  (SELECT public.is_approved_user())
  OR auth.uid() = user_id
);

-- connection_requests: os dois envolvidos, desde que aprovados. Uma conta
-- pendente não tem como ter pedidos (o INSERT exige os dois aprovados), então
-- isso só fecha a porta. (A policy "Admin ve todas as conexoes" continua.)
ALTER POLICY "Permitir leitura para os usuários envolvidos"
ON public.connection_requests
USING (
  (auth.uid() = sender_id OR auth.uid() = receiver_id)
  AND (SELECT public.is_approved_user())
);


-- =========================================================
-- PASSO 3: curtir só sendo aprovado, numa sessão que dá para ver
-- =========================================================
-- Antes bastava auth.uid() = user_id: uma conta pendente curtia qualquer
-- sessão se soubesse o id. A subquery em 'sessions' roda com a RLS de quem
-- curte, então "sessão visível" = própria, como parceiro ou pública.
ALTER POLICY "Usuario curte com seu proprio id"
ON public.session_reactions
WITH CHECK (
  auth.uid() = user_id
  AND (SELECT public.is_approved_user())
  AND EXISTS (
    SELECT 1 FROM public.sessions s
    WHERE s.id = session_reactions.session_id
  )
);


-- =========================================================
-- PASSO 4: trigger de escrita em sessions
-- =========================================================
-- O site só faz três coisas em 'sessions': registrar (INSERT, com o parceiro
-- escolhido da lista de conexões aceitas — useAcceptedConnections —, inclusive
-- ao registrar a partir de uma call), pedir para tornar pública (UPDATE de
-- status 'privada' → 'pendente_aprovacao') e apagar (DELETE, não passa por
-- aqui). Não existe edição de sessão no site.
--
-- Regras, só para escrita direta do site/API (current_user = 'authenticated'):
--   INSERT: status 'privada' ou 'pendente_aprovacao'; dono aprovado;
--           parceiro diferente do dono e com CONEXÃO ACEITA.
--   UPDATE: dono aprovado; user_id não muda;
--           sessão 'publica': nada muda além de voltar para 'privada';
--           demais: status novo só 'privada'/'pendente_aprovacao'; parceiro
--           só muda numa sessão que está e continua 'privada', e o novo
--           parceiro precisa de conexão aceita.
-- 'publica' só pela RPC approve_public_session (decisão do parceiro): ela é
-- SECURITY DEFINER, então roda como o dono da função (não 'authenticated') e
-- passa direto — assim como SQL Editor e service role.
-- 'pendente' é o status antigo (antes de SESSIONS_PUBLIC_VISIBILITY.sql), que
-- se comporta como 'privada'.
-- A conexão só é conferida no INSERT e quando o parceiro muda: sessões
-- antigas de conexões já desfeitas continuam podendo pedir para ficar
-- públicas e ser apagadas.
CREATE OR REPLACE FUNCTION public.sessions_guard_client_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Só contas aprovadas podem registrar ou alterar sessões.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS NULL OR NEW.status NOT IN ('privada', 'pendente_aprovacao') THEN
      RAISE EXCEPTION 'Sessão nova só pode ser privada ou aguardar aprovação do parceiro.'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'Não é permitido mudar o dono da sessão.'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.status = 'publica' THEN
      -- Já aprovada pelo parceiro: só dá para voltar a ser privada
      IF coalesce(NEW.status, '') NOT IN ('publica', 'privada')
         OR (to_jsonb(NEW) - 'status' - 'updated_at')
            IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at') THEN
        RAISE EXCEPTION 'Sessão pública não pode ser editada; só voltar a ser privada.'
          USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status
       AND coalesce(NEW.status, '') NOT IN ('privada', 'pendente_aprovacao') THEN
      RAISE EXCEPTION 'Mudança de status não permitida (% → %). Tornar pública é decisão do parceiro.',
        OLD.status, NEW.status
        USING ERRCODE = '42501';
    END IF;

    IF NEW.partner_id IS NOT DISTINCT FROM OLD.partner_id THEN
      RETURN NEW;
    END IF;

    IF coalesce(OLD.status, '') NOT IN ('privada', 'pendente')
       OR coalesce(NEW.status, '') NOT IN ('privada', 'pendente') THEN
      RAISE EXCEPTION 'O parceiro só pode ser trocado numa sessão privada.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- INSERT, ou troca de parceiro numa sessão privada
  IF NEW.partner_id = NEW.user_id THEN
    RAISE EXCEPTION 'O parceiro da sessão não pode ser você mesma.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.connection_requests cr
    WHERE cr.status = 'aceito'
      AND (
        (cr.sender_id = NEW.user_id AND cr.receiver_id = NEW.partner_id)
        OR (cr.sender_id = NEW.partner_id AND cr.receiver_id = NEW.user_id)
      )
  ) THEN
    RAISE EXCEPTION 'Só dá para registrar sessão com uma conexão aceita.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sessions_guard_client_write() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sessions_guard_client_write ON public.sessions;
CREATE TRIGGER sessions_guard_client_write
  BEFORE INSERT OR UPDATE ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION public.sessions_guard_client_write();

COMMIT;


-- =========================================================
-- CONFERÊNCIA (só leitura) — a coluna "ok" deve ser true em todas as linhas
-- =========================================================
SELECT verificacao, ok FROM (VALUES
  ('1. is_approved_user: existe e é SECURITY DEFINER',
    EXISTS (SELECT 1 FROM pg_proc
            WHERE oid = to_regprocedure('public.is_approved_user()') AND prosecdef)),
  ('1. is_approved_user: anon NÃO executa',
    NOT has_function_privilege('anon', 'public.is_approved_user()', 'EXECUTE')),
  ('1. is_approved_user: authenticated executa',
    has_function_privilege('authenticated', 'public.is_approved_user()', 'EXECUTE')),
  ('2. profiles: leitura exige aprovado',
    EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'profiles'
              AND policyname = 'Leitura de perfis proprios aprovados ou por admin'
              AND qual LIKE '%is_approved_user%')),
  ('2. sessions: leitura de públicas exige aprovado',
    EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'sessions'
              AND policyname = 'Ver sessoes proprias, como parceiro, ou publicas'
              AND qual LIKE '%is_approved_user%')),
  ('2. session_reactions: leitura exige aprovado',
    EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'session_reactions'
              AND policyname = 'Leitura publica de curtidas'
              AND qual LIKE '%is_approved_user%')),
  ('2. connection_requests: leitura exige aprovado',
    EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'connection_requests'
              AND policyname = 'Permitir leitura para os usuários envolvidos'
              AND qual LIKE '%is_approved_user%')),
  ('2. as 4 policies continuam valendo só para authenticated',
    (SELECT count(*) FROM pg_policies
     WHERE schemaname = 'public'
       AND policyname IN ('Leitura de perfis proprios aprovados ou por admin',
                          'Ver sessoes proprias, como parceiro, ou publicas',
                          'Leitura publica de curtidas',
                          'Permitir leitura para os usuários envolvidos')
       AND roles::text[] = ARRAY['authenticated']) = 4),
  ('2. as 6 views continuam com security_invoker = on',
    (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'v'
       AND c.relname IN ('badge_polyglot_holders', 'badge_photo_memory_holders',
                         'badge_sessions_count_holders', 'badge_hours_practiced_holders',
                         'badge_partner_stats', 'session_reaction_counts')
       AND 'security_invoker=on' = ANY (c.reloptions)) = 6),
  ('3. curtida exige aprovado e sessão visível',
    EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'session_reactions'
              AND policyname = 'Usuario curte com seu proprio id'
              AND with_check LIKE '%is_approved_user%'
              AND with_check LIKE '%sessions%')),
  ('4. trigger sessions_guard_client_write existe',
    EXISTS (SELECT 1 FROM pg_trigger
            WHERE tgname = 'sessions_guard_client_write'
              AND tgrelid = 'public.sessions'::regclass AND tgenabled <> 'D')),
  ('4. approve_public_session é SECURITY DEFINER e não pertence a authenticated',
    EXISTS (SELECT 1 FROM pg_proc
            WHERE oid = to_regprocedure('public.approve_public_session(uuid, text)')
              AND prosecdef
              AND pg_get_userbyid(proowner) NOT IN ('authenticated', 'anon')))
) AS v(verificacao, ok)
ORDER BY 1;
