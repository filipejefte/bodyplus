/**
 * Body+ · abrir sem internet
 * A rede vem sempre primeiro, para a página nunca ficar presa numa versão velha; a cópia guardada só
 * entra quando a rede falha ou demora. O Worker (nuvem e assistente) nunca passa por aqui.
 */
const CACHE = 'bodyplus-6';
// o leitor de código de barras (web/lib, 1 MB) só é guardado depois do primeiro uso, e fica: a troca de versão não o apaga
const LEITOR = 'body-leitor';
const ESPERA_MS = 4000;
const PAGINA = ['./', 'web/style.css', 'web/builder.js', 'web/depara.js', 'web/pdf-plano.js', 'extensao/uploader.js', 'web/app.js',
  'web/assistente.js', 'web/registros.js', 'web/peso.js', 'web/alimentos.js', 'web/camera.js', 'web/gasto.js', 'web/nutricao.js', 'web/nuvem.js',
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
  const nome = url.pathname.includes('/web/lib/') ? LEITOR : CACHE;
  const rede = nome === LEITOR ? baixarLeitor(e.request) : fetch(e.request, url.origin === location.origin ? { cache: 'no-cache' } : {});
  e.waitUntil(rede.then((r) => {
    const copia = r.ok && r.clone();
    return copia && caches.open(nome).then((c) => c.put(e.request, copia));
  }).catch(() => {}));                         // guarda mesmo quando a cópia antiga já respondeu
  e.respondWith(responder(e.request, rede, nome));
});

async function responder(pedido, rede, nome) {
  const guardada = await (await caches.open(nome)).match(pedido, { ignoreSearch: pedido.mode === 'navigate' });
  if (!guardada) return rede;
  const demorou = new Promise((ok) => setTimeout(() => ok(guardada), ESPERA_MS));
  return Promise.race([rede.catch(() => guardada), demorou]);
}

/**
 * O leitor inteiro, ou erro se a rede ficar 30 s sem mandar nada: um download preso ficaria preso também para a próxima
 * tentativa, e um lento que avança não pode ser cortado. Só responde com ele completo, senão a cópia guardada seria largada no meio.
 */
async function baixarLeitor(pedido) {
  const c = new AbortController(); let t;
  const adia = () => { clearTimeout(t); t = setTimeout(() => c.abort(), 30000); };
  adia();
  try {
    const r = await fetch(pedido, { cache: 'no-cache', signal: c.signal }), partes = [];
    if (!r.ok) return r;
    for (const l = r.body.getReader(); ;) { const { done, value } = await l.read(); if (done) break; partes.push(value); adia(); }
    return new Response(new Blob(partes), { headers: { 'Content-Type': r.headers.get('Content-Type') } });
  } finally { clearTimeout(t); }
}
