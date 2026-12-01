/* Service worker — Pro Loco Fabbrico
   - riceve le notifiche push anche ad app chiusa (Firebase Cloud Messaging)
   - tiene sul telefono l'app e le sue librerie, così si apre anche senza rete
     (i dati offline li tiene Firestore, nella memoria del browser) */
const CACHE = "plf-v3";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./apple-touch-icon.png"];
// librerie esterne con la versione nell'indirizzo: non cambiano mai, si prendono dalla cache
const LIBRERIE = [
  "https://unpkg.com/react@18.3.1/umd/react.production.min.js",
  "https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js",
  "https://unpkg.com/@babel/standalone@7.26.4/babel.min.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-compat.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js",
];
const FONT_CSS = "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600&family=Inter:wght@400;500;600;700&display=swap";
const fisso = (u) => (u.hostname === "unpkg.com" && /@\d/.test(u.pathname)) || (u.hostname === "www.gstatic.com" && u.pathname.startsWith("/firebasejs/"))
  || u.hostname === "fonts.gstatic.com" || (u.hostname === "cdnjs.cloudflare.com" && /\/\d+\.\d+/.test(u.pathname));
const scarica = (url) => fetch(url, { mode: "cors", credentials: "omit" }).then((r) => { if (!r.ok) throw new Error(r.status); return r; });

let cfg = null;
try { cfg = JSON.parse(new URL(self.location.href).searchParams.get("cfg") || "null"); } catch (e) {}

if (cfg && cfg.apiKey) {
  try {
    importScripts(
      "https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js",
      "https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js"
    );
    firebase.initializeApp(cfg);
    const messaging = firebase.messaging();
    messaging.onBackgroundMessage((payload) => {
      // se il messaggio ha già "notification" la mostra il browser da solo
      if (payload.notification) return;
      const d = payload.data || {};
      self.registration.showNotification(d.title || "Pro Loco Fabbrico", {
        body: d.body || "",
        icon: "icon-192.png",
        badge: "icon-192.png",
        tag: d.tag || undefined,
        data: { url: d.url || "./" },
      });
    });
  } catch (e) { console.warn("FCM nel service worker non disponibile", e); }
}

// la pagina può chiedere di attivare subito la nuova versione
self.addEventListener("message", (e) => { if (e.data === "skipWaiting") self.skipWaiting(); });

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all([
    c.addAll(SHELL).catch(() => {}),
    // le librerie una per una: se una non scende, le altre restano
    ...LIBRERIE.map((u) => caches.match(u).then((gia) => gia || scarica(u).then((r) => c.put(u, r))).catch(() => {})),
    scarica(FONT_CSS).then((r) => c.put(FONT_CSS, r)).catch(() => {}),
  ])));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  // tiene le librerie già scaricate dalla cache precedente, poi la cancella
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k.startsWith("plf-")).map(async (k) => {
    const vecchia = await caches.open(k), nuova = await caches.open(CACHE);
    for (const req of await vecchia.keys()) { const u = new URL(req.url); if (u.origin !== self.location.origin && !(await nuova.match(req))) { const r = await vecchia.match(req); if (r) await nuova.put(req, r); } }
    return caches.delete(k);
  }))).catch(() => {}).then(() => self.clients.claim()));
});

const conTempo = (p, ms) => new Promise((ok, ko) => { const t = setTimeout(() => ko(new Error("lenta")), ms); p.then((r) => { clearTimeout(t); ok(r); }, (e) => { clearTimeout(t); ko(e); }); });
const base = new URL("./", self.location.href).pathname; // /proloco-fabbrico/

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // librerie e font da altri siti: dalla cache, se mancano si scaricano e si tengono
  if (url.origin !== self.location.origin) {
    if (fisso(url)) {
      e.respondWith(caches.match(req.url).then((r) => r || scarica(req.url).catch(() => fetch(req)).then((res) => {
        if (res.ok) { const copia = res.clone(); caches.open(CACHE).then((c) => c.put(req.url, copia)).catch(() => {}); }
        return res;
      })));
    } else if (url.hostname === "fonts.googleapis.com") {
      // il foglio dei font: rete se c'è, altrimenti quello salvato
      e.respondWith(fetch(req).then((res) => { if (res.ok) { const copia = res.clone(); caches.open(CACHE).then((c) => c.put(req.url, copia)).catch(() => {}); } return res; })
        .catch(() => caches.match(req.url).then((r) => r || caches.match(FONT_CSS)).then((r) => r || Response.error())));
    }
    return; // database, accesso, notifiche: sempre dalla rete (offline ci pensa Firestore)
  }

  if (url.pathname.endsWith("version.json")) return; // sempre dalla rete
  const paginaApp = req.mode === "navigate" && (url.pathname === base || url.pathname === base + "index.html");
  e.respondWith(
    // le pagine le ricontrollo sempre col server (GitHub le terrebbe in cache 10 minuti); con rete lentissima uso la copia salvata
    conTempo(req.mode === "navigate" ? fetch(req.url, { cache: "no-cache", credentials: "same-origin" }).then((r) => (r.redirected ? fetch(req) : r)) : fetch(req), req.mode === "navigate" ? 6000 : 15000).then((res) => {
      if (res.ok) { const copia = res.clone(); caches.open(CACHE).then((c) => c.put(req, copia)).catch(() => {}); }
      return res;
    }).catch(async (err) => {
      const r = (await caches.match(req)) || (paginaApp ? await caches.match("./index.html") : null);
      if (r) return r;
      if (req.mode === "navigate") return fetch(req); // ultima prova (lenta ma senza copia)
      throw err;
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || (e.notification.data && e.notification.data.FCM_MSG && e.notification.data.FCM_MSG.data && e.notification.data.FCM_MSG.data.url) || "./";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ("focus" in c) return c.focus(); }
    return self.clients.openWindow(target);
  }));
});
