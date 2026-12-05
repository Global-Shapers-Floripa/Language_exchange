-- "Perfil que dá vontade de conectar": perguntinhas do perfil + fuso horário.
--
-- Colunas novas em profiles, todas opcionais (NULL = não respondeu):
--   looking_for    — "o que você procura agora" (até 140), aparece no card do Explorar
--   favorite_movie — filme favorito (até 80)
--   music_style    — estilo de música (até 80)
--   dream_place    — lugar que quer conhecer (até 80)
--   regional_food  — comida da região (até 80)
--   timezone       — fuso IANA (ex.: America/Sao_Paulo), preenchido pelo site
--                    com o fuso do aparelho quando está vazio; editável no perfil
--
-- O tamanho é contado sem os espaços das pontas (o site já grava sem eles e
-- grava NULL quando o campo fica vazio).
--
-- Permissões: só soma estas colunas ao GRANT de UPDATE por coluna que já existe
-- (20260704120000 + 20260714120000). A RLS continua decidindo QUAL linha (só a
-- própria). Regras de SELECT não mudam: o perfil continua visível só para
-- pessoas aprovadas (e a própria pessoa).
--
-- Aplicar à mão no SQL Editor, ANTES de publicar o site que lê estas colunas.
-- Desfazer: supabase/rollbacks/20261219120000_profile_get_to_know_desfazer.sql

BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS looking_for    text,
  ADD COLUMN IF NOT EXISTS favorite_movie text,
  ADD COLUMN IF NOT EXISTS music_style    text,
  ADD COLUMN IF NOT EXISTS dream_place    text,
  ADD COLUMN IF NOT EXISTS regional_food  text,
  ADD COLUMN IF NOT EXISTS timezone       text;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_looking_for_length_check
    CHECK (looking_for IS NULL OR char_length(btrim(looking_for)) <= 140),
  ADD CONSTRAINT profiles_favorite_movie_length_check
    CHECK (favorite_movie IS NULL OR char_length(btrim(favorite_movie)) <= 80),
  ADD CONSTRAINT profiles_music_style_length_check
    CHECK (music_style IS NULL OR char_length(btrim(music_style)) <= 80),
  ADD CONSTRAINT profiles_dream_place_length_check
    CHECK (dream_place IS NULL OR char_length(btrim(dream_place)) <= 80),
  ADD CONSTRAINT profiles_regional_food_length_check
    CHECK (regional_food IS NULL OR char_length(btrim(regional_food)) <= 80),
  -- Formato de nome IANA (ex.: UTC, America/Sao_Paulo,
  -- America/Argentina/Buenos_Aires). Não confere se o fuso existe de verdade
  -- (isso não cabe num CHECK); o site ignora fuso que o navegador não conhece.
  ADD CONSTRAINT profiles_timezone_format_check
    CHECK (
      timezone IS NULL OR (
        char_length(timezone) <= 64
        AND timezone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){0,2}$'
      )
    );

GRANT UPDATE (looking_for, favorite_movie, music_style, dream_place, regional_food, timezone)
  ON public.profiles TO authenticated;

COMMIT;
