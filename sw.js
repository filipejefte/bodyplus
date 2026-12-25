/**
 * Body+ · abrir sem internet
 * A rede vem sempre primeiro, para a página nunca ficar presa numa versão velha; a cópia guardada só
 * entra quando a rede falha ou demora. O Worker (nuvem e assistente) nunca passa por aqui.
 */
const CACHE = 'bodyplus-3';
const ESPERA_MS = 4000;
const PAGINA = ['./', 'web/style.css', 'web/builder.js', 'web/depara.js', 'web/pdf-plano.js', 'extensao/uploader.js', 'web/app.js',
  'web/assistente.js', 'web/registros.js', 'web/peso.js', 'web/alimentos.js', 'web/nutricao.js', 'web/nuvem.js',
  'assets/icone.svg', 'data/garmin_exercises.json', 'data/alimentos.json'];
const FONTES = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PAGINA.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('bodyplus-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || (url.origin !== location.origin && !FONTES.includes(url.origin))) return;
  // no-cache: confere com o servidor. Sem isto o navegador pode devolver um arquivo de minutos atrás e misturar versões.
  const rede = fetch(e.request, url.origin === location.origin ? { cache: 'no-cache' } : {});
  e.waitUntil(rede.then((r) => {
    const copia = r.ok && r.clone();
    return copia && caches.open(CACHE).then((c) => c.put(e.request, copia));
  }).catch(() => {}));                         // guarda mesmo quando a cópia antiga já respondeu
  e.respondWith(responder(e.request, rede));
});

async function responder(pedido, rede) {
  const guardada = await (await caches.open(CACHE)).match(pedido, { ignoreSearch: pedido.mode === 'navigate' });
  if (!guardada) return rede;
  const demorou = new Promise((ok) => setTimeout(() => ok(guardada), ESPERA_MS));
  return Promise.race([rede.catch(() => guardada), demorou]);
}
