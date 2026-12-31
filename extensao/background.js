// Body+ · recebe os treinos da página do Body+, abre o calendário do Garmin numa
// aba nova e roda nela o mesmo envio do script de colar (uploader.js → thEnviar).
// Também lê os treinos já feitos (leitor.js → thLer), numa aba ao lado que se fecha sozinha.
importScripts('uploader.js', 'leitor.js');

const GARMIN = 'https://connect.garmin.com/';
const CALENDARIO = GARMIN + 'app/calendar';
const chave = (abaId) => 'envio:' + abaId;
const chaveLer = (abaId) => 'leitura:' + abaId;
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));

chrome.runtime.onMessage.addListener((msg, remetente, responder) => {
  if (!msg || !remetente.tab) return;
  const tarefa = msg.tipo === 'enviar' ? enviar : msg.tipo === 'ler' ? pedirLeitura : null;
  if (!tarefa) return;
  tarefa(msg, remetente.tab).then(() => responder({ ok: true }), (e) => responder({ ok: false, erro: e.message }));
  return true;
});

async function enviar(msg, pagina) {
  // aba em branco primeiro: o envio fica guardado antes de o Garmin começar a carregar
  const aba = await chrome.tabs.create({ url: 'about:blank', index: pagina.index + 1 });
  // storage.session: sobrevive se o service worker dormir enquanto você entra na conta
  await chrome.storage.session.set({ [chave(aba.id)]: { dados: msg.dados, opcoes: msg.opcoes } });
  await chrome.tabs.update(aba.id, { url: CALENDARIO });
}

// Quando a aba chega ao Garmin (de cara, ou depois do login), roda o envio uma vez.
chrome.tabs.onUpdated.addListener(async (abaId, mudou, aba) => {
  if (mudou.status === 'loading') lendo.delete(abaId);   // a página trocou: a leitura que rodava nela pode nunca responder
  if (mudou.status !== 'complete') return;
  const noGarmin = (aba.url || '').startsWith(GARMIN);
  const k = chave(abaId), kl = chaveLer(abaId);
  const { [k]: envio, [kl]: leitura } = await chrome.storage.session.get([k, kl]);
  if (leitura) return noGarmin ? ler(abaId, leitura) : talvezLogin(abaId);
  if (!envio || !noGarmin) return;
  await chrome.storage.session.remove(k);
  chrome.scripting.executeScript({
    target: { tabId: abaId }, world: 'MAIN', func: THUploader.thEnviar, args: [envio.dados, envio.opcoes],
  }).catch((e) => console.error('Body+:', e));
});

chrome.tabs.onRemoved.addListener(async (abaId) => {
  const kl = chaveLer(abaId), { [kl]: leitura } = await chrome.storage.session.get(kl);
  await chrome.storage.session.remove([chave(abaId), kl]);
  falhas.delete(abaId);
  if (leitura) avisar(leitura, { ok: false, erro: 'a aba do Garmin foi fechada antes de terminar' });
  // fechou o Body+ com uma leitura no meio: ninguém mais espera por ela
  for (const [id, l] of await leiturasDe(abaId)) await encerrar(id, l);
});

// ------------------------------------------------------------------ leitura
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const lendo = new Map(), falhas = new Map();   // aba → tentativas seguidas que não chegaram a rodar
/** Leituras pedidas por uma página do Body+: [[aba do Garmin, leitura]]. */
const leiturasDe = async (paginaId) => Object.entries(await chrome.storage.session.get(null)).filter(([k, l]) => k.startsWith('leitura:') && l.pagina === paginaId).map(([k, l]) => [Number(k.slice(8)), l]);
const avisar = (leitura, resposta) => chrome.tabs.sendMessage(leitura.pagina, { tipo: 'leitura', desde: leitura.desde, ate: leitura.ate, ...resposta }).catch(() => {});   // a página pode ter sido fechada

async function pedirLeitura(msg, pagina) {
  if (!DATA.test(msg.desde) || !DATA.test(msg.ate)) throw new Error('datas inválidas');
  // pedido repetido pela mesma página: a aba anterior sai, para não sobrar aba aberta
  for (const [id] of await leiturasDe(pagina.id)) await terminar(id);
  const aba = await chrome.tabs.create({ url: 'about:blank', index: pagina.index + 1, active: false });
  await chrome.storage.session.set({ [chaveLer(aba.id)]: { desde: msg.desde, ate: msg.ate, pagina: pagina.id } });
  await chrome.tabs.update(aba.id, { url: CALENDARIO });
}

async function terminar(abaId) {
  falhas.delete(abaId);
  await chrome.storage.session.remove(chaveLer(abaId));   // antes de fechar: senão pareceria que você fechou a aba
  await chrome.tabs.remove(abaId).catch(() => {});
}
/** Desiste. A aba que veio para a frente pedir o login já é sua: fica aberta. */
const encerrar = (abaId, leitura) => (leitura.visivel ? chrome.storage.session.remove(chaveLer(abaId)) : terminar(abaId));

async function ler(abaId, leitura) {
  if (lendo.has(abaId)) return;
  const vez = {};
  lendo.set(abaId, vez);
  let r;
  try {
    const [saida] = await chrome.scripting.executeScript({ target: { tabId: abaId }, world: 'MAIN', func: THLeitor.thLer, args: [leitura.desde, leitura.ate] });
    r = saida && saida.result;
  } catch (e) { r = null; }
  if (lendo.get(abaId) !== vez) return;            // outra página entrou no lugar: ela tem a leitura dela
  lendo.delete(abaId);
  if (!r) {                                        // a página mudou no meio (tela de entrar, recarga) ou é a de erro do navegador
    falhas.set(abaId, (falhas.get(abaId) || 0) + 1);
    if (falhas.get(abaId) < 4) return talvezLogin(abaId);
    const { [chaveLer(abaId)]: l } = await chrome.storage.session.get(chaveLer(abaId));
    if (!l) return;
    await avisar(l, { ok: false, erro: 'o Garmin Connect não abriu, confira a internet' });
    return encerrar(abaId, l);
  }
  falhas.delete(abaId);
  if (r.sessao) return pedirLogin(abaId);
  const { [chaveLer(abaId)]: atual } = await chrome.storage.session.get(chaveLer(abaId));
  if (!atual) return;
  await avisar(atual, r);
  await terminar(abaId);
  if (atual.visivel) chrome.tabs.update(atual.pagina, { active: true }).catch(() => {});
}

/** Parou fora do Garmin Connect? É a tela de entrar. A extensão não enxerga o endereço de outros sites, só que não é o Garmin. */
async function talvezLogin(abaId) {
  await dorme(2000);
  const aba = await chrome.tabs.get(abaId).catch(() => null);
  if (!aba || aba.status !== 'complete') return;   // ainda carregando: o próximo "complete" decide
  const { [chaveLer(abaId)]: leitura } = await chrome.storage.session.get(chaveLer(abaId));
  if (!leitura || lendo.has(abaId)) return;
  if ((aba.url || '').startsWith(GARMIN)) return ler(abaId, leitura);
  return pedirLogin(abaId);
}

async function pedirLogin(abaId) {
  const k = chaveLer(abaId), { [k]: leitura } = await chrome.storage.session.get(k);
  if (!leitura) return;
  await avisar(leitura, { ok: false, estado: 'login' });
  if (leitura.visivel) return;
  await chrome.storage.session.set({ [k]: { ...leitura, visivel: true } });
  await chrome.tabs.update(abaId, { active: true }).catch(() => {});
}
