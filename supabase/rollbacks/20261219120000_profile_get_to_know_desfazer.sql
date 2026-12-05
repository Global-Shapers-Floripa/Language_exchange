-- DESFAZ a migration 20261219120000_profile_get_to_know.sql
--
-- - Tira a permissão de UPDATE das 6 colunas;
-- - remove os CHECKs e as colunas looking_for, favorite_movie, music_style,
--   dream_place, regional_food e timezone de profiles.
--
-- Efeito: APAGA todas as respostas das perguntinhas e os fusos já gravados.
-- O site que lê estas colunas passa a dar erro (grade do Explorar, Editar
-- perfil): voltar também o front, ou não fazer o merge.
--
-- Aplicar à mão no SQL Editor. Tudo numa transação.

BEGIN;

REVOKE UPDATE (looking_for, favorite_movie, music_style, dream_place, regional_food, timezone)
  ON public.profiles FROM authenticated;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_looking_for_length_check,
  DROP CONSTRAINT IF EXISTS profiles_favorite_movie_length_check,
  DROP CONSTRAINT IF EXISTS profiles_music_style_length_check,
  DROP CONSTRAINT IF EXISTS profiles_dream_place_length_check,
  DROP CONSTRAINT IF EXISTS profiles_regional_food_length_check,
  DROP CONSTRAINT IF EXISTS profiles_timezone_format_check;

ALTER TABLE public.profiles
  DROP COLUMN IF EXISTS looking_for,
  DROP COLUMN IF EXISTS favorite_movie,
  DROP COLUMN IF EXISTS music_style,
  DROP COLUMN IF EXISTS dream_place,
  DROP COLUMN IF EXISTS regional_food,
  DROP COLUMN IF EXISTS timezone;

COMMIT;
