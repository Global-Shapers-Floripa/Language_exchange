-- Marca quem ESCOLHEU um idioma (profiles.preferred_language_set_at) e corrige
-- uma única vez o idioma das contas antigas que ficaram no padrão 'en'.
--
-- Contexto: preferred_language (migration 20260714120000) decide o idioma dos
-- e-mails e dos push. Começou 'en' para todo mundo; o seletor do painel salva
-- desde 2026-07-14 e, desde o PR #6 (2026-12-01), o cadastro e o "ativar push"
-- também. Mas quem nunca usou nada disso continua 'en', mesmo usando o site em
-- português — e não dava para distinguir "escolheu en" de "ficou no padrão".
--
-- Aplicar à mão no SQL Editor do Supabase (NÃO usar `supabase db push`).
-- Idempotente: o PASSO 1 inteiro só roda se a coluna ainda não existir, e o
-- PASSO 2 usa CREATE OR REPLACE / DROP IF EXISTS. Rodar duas vezes não muda
-- nada na segunda.


-- =========================================================
-- PASSO 1: Coluna + preenchimento + correção única
-- =========================================================
-- preferred_language_set_at: NULL = a pessoa nunca escolheu idioma.
--
-- Quem conta como "já escolheu" (preenchido com now(), a data real não existe):
--   - preferred_language diferente de 'en' (só muda escolhendo: seletor,
--     cadastro ou push);
--   - cadastrou depois do corte 2026-12-01 17:00 (-03), quando o cadastro
--     passou a gravar o idioma da tela;
--   - tem inscrição de push (ativar o push grava o idioma).
--
-- O resto (ainda 'en', antigo, sem push) recebe o idioma pelo país:
--   língua portuguesa → 'pt'; língua espanhola → 'es'; o resto fica 'en'.
-- Essas contas continuam com set_at NULL de propósito: quem decidiu foi o
-- país, não a pessoa. No próximo login o site salva o idioma da tela delas
-- (DashboardLayout), que passa a valer.
--
-- Por que tudo dentro do IF: sem ele, rodar de novo marcaria como "já
-- escolheu" as contas que a própria correção acabou de mudar para pt/es.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name = 'preferred_language_set_at'
  ) THEN
    ALTER TABLE public.profiles
      ADD COLUMN preferred_language_set_at timestamptz;

    UPDATE public.profiles p
    SET preferred_language_set_at = now()
    WHERE p.preferred_language <> 'en'
       OR p.created_at >= timestamptz '2026-12-01 17:00:00-03'
       OR EXISTS (
         SELECT 1 FROM public.push_subscriptions s WHERE s.user_id = p.id
       );

    UPDATE public.profiles p
    SET preferred_language = CASE
      WHEN upper(trim(coalesce(p.country, ''))) IN
        ('BR','PT','AO','MZ','CV','GW','ST','TL') THEN 'pt'
      WHEN upper(trim(coalesce(p.country, ''))) IN
        ('AR','UY','PY','CL','BO','PE','CO','VE','EC','MX','ES',
         'CR','CU','DO','GT','HN','NI','PA','SV','GQ') THEN 'es'
      ELSE 'en'
    END
    WHERE p.preferred_language_set_at IS NULL;
  END IF;
END
$$;


-- =========================================================
-- PASSO 2: Trigger que marca a escolha
-- =========================================================
-- Sempre que um usuário logado grava preferred_language (cadastro, ativar
-- push, seletor de idioma, primeiro login), preenche set_at = now(). Assim o
-- front não precisa mandar a data, e ninguém consegue forjá-la (não há GRANT
-- de UPDATE nessa coluna para authenticated).
--
-- auth.uid() é NULL no SQL Editor/service role, então correções feitas à mão
-- (como o PASSO 1) NÃO marcam como escolhido. Não é SECURITY DEFINER: roda
-- com as permissões de quem fez o UPDATE/INSERT.

CREATE OR REPLACE FUNCTION public.mark_preferred_language_set()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.preferred_language_set_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_mark_preferred_language_set ON public.profiles;

CREATE TRIGGER profiles_mark_preferred_language_set
BEFORE INSERT OR UPDATE OF preferred_language ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.mark_preferred_language_set();


-- =========================================================
-- PASSO 3: Conferência (só leitura)
-- =========================================================
-- Esperado logo depois de aplicar:
--   - grupo "1. já escolheu": os mesmos números do grupo "já escolheu" da
--     consulta de leitura rodada antes;
--   - grupo "2. nunca escolheu": os mesmos pt / es / en que a consulta de
--     leitura previu (o 'en' aqui inclui quem não tem país).
-- Com o tempo, as linhas do grupo 2 diminuem à medida que as pessoas entram.

SELECT
  CASE
    WHEN preferred_language_set_at IS NOT NULL THEN '1. já escolheu'
    ELSE '2. nunca escolheu (idioma pelo país)'
  END AS grupo,
  preferred_language,
  count(*) FILTER (WHERE coalesce(trim(country), '') = '') AS sem_pais,
  count(*) AS total
FROM public.profiles
GROUP BY 1, 2
ORDER BY 1, 2;
