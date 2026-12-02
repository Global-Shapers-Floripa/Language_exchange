-- Push de mensagem nova no chat (trigger no banco → pg_net → Edge Function)
--
-- Colar no SQL Editor SÓ DEPOIS de:
-- 1. aplicar 20261203120000_add_chat.sql;
-- 2. fazer o deploy da Edge Function notify-chat-message.
-- Não precisa de segredo novo: reaproveita o CRON_SECRET (Edge Functions) e
-- o mesmo valor no Vault, 'call_reminders_cron_secret', já usados pelo
-- lembrete de call.
--
-- Como funciona: depois de cada mensagem de TEXTO, o banco confere duas
-- coisas antes de chamar a Edge Function:
-- - quem recebe tem push ativado em algum aparelho (push_subscriptions);
-- - quem recebe NÃO está com esta conversa aberta e visível agora
--   (chat_reads.active_until no futuro).
-- Só se as duas forem verdade ele chama notify-chat-message — assim quem
-- não usa push, ou está olhando a conversa, não gasta invocação. A decisão
-- fica no servidor porque, no Chrome, todo push que chega no aparelho
-- precisa mostrar um aviso: não dá para "receber e esconder".
--
-- Cartões de convite de call não passam por aqui: esses avisos já saem pela
-- notify-call-invite.
--
-- O pg_net só envia depois que a mensagem é gravada de vez (commit), então
-- a Edge Function sempre encontra a mensagem. E se o pg_net falhar, a
-- mensagem é gravada do mesmo jeito (o erro vira só um aviso no log).


CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.chat_message_push()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.push_subscriptions WHERE user_id = NEW.recipient_id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.chat_reads
    WHERE user_id = NEW.recipient_id
      AND partner_id = NEW.sender_id
      AND active_until > now()
  ) THEN
    PERFORM net.http_post(
      url := 'https://ndiadfadpicgppzvlynk.supabase.co/functions/v1/notify-chat-message',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (
          SELECT decrypted_secret FROM vault.decrypted_secrets
          WHERE name = 'call_reminders_cron_secret'
        )
      ),
      body := jsonb_build_object('message_id', NEW.id),
      timeout_milliseconds := 10000
    );
  END IF;

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- O push é um extra: nunca impede a mensagem de ser gravada
  RAISE WARNING 'Push de chat não agendado (mensagem %): %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.chat_message_push() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS chat_messages_push ON public.chat_messages;
CREATE TRIGGER chat_messages_push
  AFTER INSERT ON public.chat_messages
  FOR EACH ROW
  WHEN (NEW.kind = 'text')
  EXECUTE FUNCTION public.chat_message_push();


-- =========================================================
-- Validação manual (opcional)
-- =========================================================
-- Deve listar o trigger:
--   SELECT tgname FROM pg_trigger WHERE tgname = 'chat_messages_push';
-- Respostas da Edge Function depois de mandar uma mensagem com a conversa
-- FECHADA do outro lado (status_code 200 = ok, 401 = segredo do Vault
-- diferente do CRON_SECRET):
--   SELECT status_code, content, created FROM net._http_response
--   ORDER BY created DESC LIMIT 5;
--
-- Para desligar o push de chat:
--   DROP TRIGGER IF EXISTS chat_messages_push ON public.chat_messages;
