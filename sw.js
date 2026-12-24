/**
 * Body+ · abrir sem internet
 * A rede vem sempre primeiro, para a página nunca ficar presa numa versão velha; a cópia guardada só
 * entra quando a rede falha ou demora. O Worker (nuvem e assistente) nunca passa por aqui.
 */
const CACHE = 'bodyplus-1';
const ESPERA_MS = 4000;
const PAGINA = ['./', 'web/style.css', 'web/builder.js', 'web/depara.js', 'web/pdf-plano.js', 'extensao/uploader.js', 'web/app.js',
  'web/assistente.js', 'web/registros.js', 'web/peso.js', 'web/nuvem.js', 'assets/icone.svg', 'data/garmin_exercises.json'];
const FONTES = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PAGINA)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('bodyplus-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || (url.origin !== location.origin && !FONTES.includes(url.origin))) return;
  e.respondWith(responder(e));
});

async function responder(e) {
  const cache = await caches.open(CACHE);
  const rede = fetch(e.request).then((r) => {
    if (r.ok) e.waitUntil(cache.put(e.request, r.clone()));
    return r;
  });
  rede.catch(() => {});                        // se a cópia já respondeu, a falha da rede não importa
  const guardada = await cache.match(e.request, { ignoreSearch: e.request.mode === 'navigate' });
  if (!guardada) return rede;
  const demorou = new Promise((ok) => setTimeout(() => ok(guardada), ESPERA_MS));
  return Promise.race([rede.catch(() => guardada), demorou]);
}
