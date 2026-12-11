const CACHE_PREFIX = "world-prediction-system-v";
const CACHE_NAME = "world-prediction-system-v387";
const scopedUrl = (path = "") => new URL(path, self.registration.scope).pathname;
const APP_SHELL = [
  "",
  "index.html",
  "styles.css",
  "app.js",
  "headline-monitor.js",
  "speech-market-analysis.js",
  "reference-quotes.js",
  "headline-translator.js",
  "chat-analysis-journal.js",
  "breaking-monitor.js",
  "voicevox-playback.js",
  "refresh-utils.js",
  "mobile-native.js",
  "current-status-assistant.js",
  "eurusd-decision.js",
  "economic-knowledge.js",
  "manifest.webmanifest",
  "icon-192.png",
  "icon-512.png",
  "icon.svg"
].map(scopedUrl);
const NETWORK_FIRST = new Set(["", "index.html", "app.js", "headline-monitor.js", "reference-quotes.js", "headline-translator.js", "chat-analysis-journal.js", "breaking-monitor.js", "voicevox-playback.js", "styles.css", "refresh-utils.js"].map(scopedUrl));

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  const scope = new URL(self.registration.scope);
  if (event.request.method !== "GET" || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  if (url.pathname.startsWith(scopedUrl("api/"))) return;
  if (NETWORK_FIRST.has(url.pathname)) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)));
          }
          return response;
        })
        .catch(() => caches.open(CACHE_NAME).then((cache) => cache.match(event.request, { ignoreSearch: true })))
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || self.registration.scope;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          client.navigate?.(targetUrl);
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
      return undefined;
    })
  );
});

function addSirenRequest(targetUrl) {
  try {
    const url = new URL(targetUrl || self.registration.scope, self.registration.scope);
    url.searchParams.set("siren", "1");
    return url.toString();
  } catch {
    return new URL("?siren=1", self.registration.scope).toString();
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data?.json() || {}; } catch { data = { body: event.data?.text() || "重要な市場変化を検知しました。" }; }
  event.waitUntil(self.registration.showNotification(data.title || "世界予測システム", {
    body: data.body || "重要な市場変化を検知しました。",
    tag: data.tag || "wps-background-alert",
    renotify: data.severity === "critical",
    requireInteraction: data.severity === "critical",
    silent: false,
    vibrate: data.severity === "critical" ? [400, 180, 400, 180, 700] : [220, 120, 220],
    icon: scopedUrl("icon-192.png"),
    badge: scopedUrl("icon-192.png"),
    actions: [{ action: "open", title: "詳細を表示" }],
    data: {
      url: data.severity === "critical"
        ? addSirenRequest(data.url)
        : data.url || self.registration.scope,
      type: data.type || "alert"
    }
  }));
});
