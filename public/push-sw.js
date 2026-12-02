// Código de notificações push do service worker.
//
// O service worker principal é gerado pelo vite-plugin-pwa (Workbox, modo
// generateSW) e carrega este arquivo via `workbox.importScripts` em
// vite.config.js — cache offline e aviso de "nova versão" continuam lá,
// intocados. Aqui ficam só os avisos.
//
// Quem manda os avisos: Edge Functions (supabase/functions/_shared/push.ts),
// com o conteúdo { title, body, url, tag }.

const ICON_URL = "/icons/icon-192.png";
const DEFAULT_URL = "/dashboard";

// Só caminhos do próprio app ("/sessions#calls") — nunca um site de fora,
// mesmo que o conteúdo do aviso venha diferente do esperado.
const safePath = (value) =>
  typeof value === "string" && value.startsWith("/") && !value.startsWith("//")
    ? value
    : DEFAULT_URL;

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }

  event.waitUntil(
    self.registration.showNotification(data.title || "Language Exchange", {
      body: data.body || "",
      icon: ICON_URL,
      // Mesma tag = substitui o aviso anterior do mesmo tipo em vez de
      // empilhar; renotify faz o aparelho avisar (som/vibração) de novo,
      // então a troca nunca é silenciosa. Todo aviso nosso tem tag.
      tag: data.tag || undefined,
      renotify: Boolean(data.tag),
      data: { url: safePath(data.url) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(safePath(event.notification.data?.url), self.location.origin).href;

  event.waitUntil(
    (async () => {
      // Se o app já está aberto, reaproveita a janela; senão abre uma nova
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const existing = windows.find((client) => new URL(client.url).origin === self.location.origin);

      if (existing) {
        try {
          await existing.focus();
          await existing.navigate(url);
          return;
        } catch {
          // navigate falha em janela não controlada por este worker
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});

// O site pergunta "você já tem o código de push?" antes de oferecer
// "Ativar" (ver workerHandlesPush em src/utils/push.js).
self.addEventListener("message", (event) => {
  if (event.data?.type === "PUSH_PING") {
    event.ports[0]?.postMessage({ type: "PUSH_PONG" });
  }
});
