// Body+ · ponte entre a página do Body+ e a extensão.
// A página avisa com window.postMessage; só esta origem (manifest) chega aqui.
// A marca é a assinatura do código de envio desta extensão: se a página tiver
// outro uploader.js (extensão não recarregada), ela percebe e não envia.
// (sem CR: no Windows o arquivo local tem CRLF; o GitHub Pages serve LF)
document.documentElement.dataset.bodyplusExtensao = THUploader.hash(THUploader.thEnviar.toString().split(String.fromCharCode(13)).join(''));

document.documentElement.dataset.bodyplusLeitura = '1';   // esta versão também lê os treinos feitos

window.addEventListener('message', async (e) => {
  if (e.source !== window || e.origin !== location.origin || !e.data) return;
  if (e.data.tipo === 'bodyplus:ler') {
    try {
      const r = await chrome.runtime.sendMessage({ tipo: 'ler', desde: e.data.desde, ate: e.data.ate });
      if (!r || !r.ok) window.postMessage({ tipo: 'bodyplus:leitura', ok: false, erro: (r && r.erro) || 'a extensão não respondeu' }, location.origin);
    } catch (err) {
      window.postMessage({ tipo: 'bodyplus:leitura', ok: false, erro: 'a extensão foi atualizada, recarregue esta página' }, location.origin);
    }
    return;
  }
  if (e.data.tipo !== 'bodyplus:enviar') return;
  let r;
  try {
    r = await chrome.runtime.sendMessage({ tipo: 'enviar', dados: e.data.dados, opcoes: e.data.opcoes });
  } catch (err) {
    r = { ok: false, erro: 'a extensão foi atualizada — recarregue esta página' };
  }
  window.postMessage({ tipo: 'bodyplus:resposta', ...r }, location.origin);
});

// a leitura termina depois: o resultado (ou o aviso de entrar na conta) vem do background
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.tipo === 'leitura') window.postMessage({ ...msg, tipo: 'bodyplus:leitura' }, location.origin);
});
