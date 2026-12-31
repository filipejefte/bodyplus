/**
 * Body+ · câmera
 * ==============
 * Lê código de barras ao vivo ou numa foto, e reduz a foto do rótulo antes de ela sair do aparelho.
 * O leitor é o zxing-wasm 3.1.9 (web/lib, licenças lá dentro): o iPhone não oferece um pronto. São uns 430 kB, que só
 * baixam quando a câmera abre. Só EAN-13 e EAN-8 (UPC-A já sai como EAN-13 com 0 na frente): com UPC-E ligado ele
 * inventa códigos a partir de pedaços de EAN-13 torto. A imagem do código de barras não sai do aparelho.
 */
(function () {
  'use strict';
  const PASTA = 'web/lib/zxing-wasm-3.1.9/';
  // downscale: a própria biblioteca tenta também a imagem pela metade, o que ajuda com ruído e pouca luz
  const OPCOES = { formats: ['EAN13', 'EAN8'], tryInvert: false, downscaleFactor: 2, downscaleThreshold: 400, maxNumberOfSymbols: 1 };
  const PEDIDO = { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } };

  // ------------------------------------------------------------------ leitor
  let leitor = null;
  /** Baixa e compila uma vez só; se falhar (sem rede), a próxima chamada tenta de novo. */
  function carregar() {
    leitor = leitor || new Promise((ok, erro) => {
      if (window.ZXingWASM) { ok(); return; }
      const s = document.createElement('script');
      s.src = PASTA + 'zxing-reader.js'; s.onload = ok;
      s.onerror = () => { s.remove(); erro(new Error('o leitor não baixou')); };
      document.head.append(s);
    }).then(() => window.ZXingWASM.prepareZXingModule({
      overrides: { locateFile: (arquivo) => new URL(PASTA + arquivo, document.baseURI).href },   // sem isto ele busca num site de fora
      fireImmediately: true,
    })).catch((e) => { leitor = null; throw e; });
    return leitor;
  }
  const decifrar = async (imagem) => { const [r] = await window.ZXingWASM.readBarcodes(imagem, OPCOES); return r ? r.text : null; };

  const tela = document.createElement('canvas'), x = tela.getContext('2d', { willReadFrequently: true });
  /** Uma imagem (vídeo ou canvas) → código ou null. Reta; se não leu, girada 45°, inclinação em que o leitor falha. O dígito verificador já vem conferido. */
  async function lerImagem(fonte, L, A, corteX = 0, corteY = 0, k = Math.max(L, A) > 1000 ? 0.5 : 1) {
    tela.width = L; tela.height = A;
    x.drawImage(fonte, -corteX, -corteY);
    const reto = await decifrar(x.getImageData(0, 0, L, A));
    if (reto) return reto;
    tela.width = tela.height = Math.round(Math.max(L, A) * k);       // trocar o tamanho também limpa e zera a rotação
    x.translate(tela.width / 2, tela.width / 2); x.rotate(Math.PI / 4); x.scale(k, k); x.translate(-L / 2, -A / 2);
    x.beginPath(); x.rect(0, 0, L, A); x.clip();
    x.drawImage(fonte, -corteX, -corteY);
    return decifrar(x.getImageData(0, 0, tela.width, tela.height));
  }
  /**
   * Lê o vídeo até confirmar: 2 quadros iguais para 789/790 (Brasil), 4 para os outros, porque a leitura errada quase
   * sempre sai com outro prefixo. Quadro sem código não zera a conta; código diferente zera.
   */
  async function lerVideo(video, valendo) {
    for (let ultimo = null, n = 0, quando = -1; valendo();) {
      const L = video.videoWidth, A = video.videoHeight;
      if (L && !document.hidden && video.currentTime !== quando) {   // o mesmo quadro não confirma a si mesmo
        quando = video.currentTime;
        const l = Math.round(Math.min(L, A * 4 / 3)), a = Math.round(Math.min(A, L * 3 / 4));   // só o que aparece na tela (4:3 no CSS)
        const c = await lerImagem(video, l, a, Math.round((L - l) / 2), Math.round((A - a) / 2));
        if (c) { n = c === ultimo ? n + 1 : 1; ultimo = c; }
        if (c && n >= (/^(789|790)/.test(c) ? 2 : 4)) return valendo() ? c : null;
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    return null;
  }

  // ------------------------------------------------------------------ câmera
  let vez = 0, ativa = false, faixas = null, video = null, ajuste = {};
  /** Solta a câmera. Devolve true se ela estava aberta ou com o pedido de permissão na tela. */
  function fechar() {
    const estava = ativa;
    ativa = false; vez += 1;                                         // quem ainda esperava resposta desiste
    if (faixas) faixas.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    if (video) { video.pause(); video.srcObject = null; video.remove(); }
    faixas = video = null; ajuste = {};
    return estava;
  }
  /** Zoom, foco e lanterna vão sempre juntos, num único objeto: o Safari só aplica um da lista. */
  async function ajustar(novo) {
    const t = faixas && faixas.getVideoTracks()[0];
    if (!t) return false;
    ajuste = { ...ajuste, ...novo };
    try { await t.applyConstraints({ ...PEDIDO, advanced: [ajuste] }); return true; } catch (e) { return false; }
  }
  const MOTIVOS = { NotAllowedError: 'negada', SecurityError: 'negada', NotFoundError: 'semCamera', OverconstrainedError: 'semCamera', NotReadableError: 'ocupada', AbortError: 'ocupada' };
  /**
   * Abre a câmera dentro de `palco` e lê até achar um código. Chamar no toque, com a janela já aberta.
   * aviso(estado, detalhe): 'pedindo' (detalhe 'baixando' = já permitiu, falta o leitor), 'lendo' (detalhe true = tem lanterna), 'parada' ou 'erro' (detalhe = o motivo).
   */
  async function abrir(palco, achou, aviso) {
    fechar();
    const minha = vez, valendo = () => minha === vez;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { aviso('erro', 'semCamera'); return; }
    ativa = true; aviso('pedindo');
    const pronto = carregar().then(() => true, () => false);         // baixa enquanto a pessoa responde
    let s;
    try { s = await navigator.mediaDevices.getUserMedia({ audio: false, video: PEDIDO }); }
    catch (e) { if (valendo()) { fechar(); aviso('erro', MOTIVOS[e.name] || 'outro'); } return; }
    if (!valendo()) { s.getTracks().forEach((t) => t.stop()); return; }   // fechou durante a pergunta
    faixas = s;
    const t = s.getVideoTracks()[0], v = video = document.createElement('video');
    v.muted = v.playsInline = v.autoplay = true;
    v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true');
    palco.prepend(v); v.srcObject = s;
    const parou = () => { if (valendo()) { fechar(); aviso('parada'); } };
    t.onended = parou;
    try { await v.play(); } catch (e) { parou(); return; }
    if (!valendo()) return;
    const c = t.getCapabilities ? t.getCapabilities() : {}, novo = {};
    if (c.focusMode && c.focusMode.includes('continuous')) novo.focusMode = 'continuous';
    if (c.zoom && c.zoom.max >= 2 && c.zoom.min <= 2) novo.zoom = 2;   // deixa segurar o produto mais longe, onde a lente foca
    if (Object.keys(novo).length) ajustar(novo);                       // sem esperar: a leitura já começa
    aviso('pedindo', 'baixando');
    if (!(await pronto)) { if (valendo()) { fechar(); aviso('erro', 'semLeitor'); } return; }
    if (!valendo()) return;
    aviso('lendo', !!c.torch);
    let codigo;
    try { codigo = await lerVideo(v, valendo); } catch (e) { if (valendo()) { fechar(); aviso('erro', 'semLeitor'); } return; }
    if (codigo && valendo()) { fechar(); achou(codigo); }
  }

  // ------------------------------------------------------------------ fotos
  /** Arquivo de imagem → canvas em pé, com o lado maior até `lado`. Lança se não der para abrir. */
  async function reduzir(arquivo, lado) {
    const url = URL.createObjectURL(arquivo), img = new Image();
    try {
      img.src = url;
      try { await img.decode(); } catch (e) { throw new Error('Não consegui abrir essa imagem. Use uma foto em JPEG ou PNG.'); }
      const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const d = c.getContext('2d');
      d.fillStyle = '#fff'; d.fillRect(0, 0, c.width, c.height);     // PNG transparente viraria preto
      d.imageSmoothingQuality = 'high'; d.drawImage(img, 0, 0, c.width, c.height);
      return c;
    } finally { URL.revokeObjectURL(url); }
  }
  /** Código de barras numa foto, ou null. */
  async function lerFoto(arquivo) {
    const c = await reduzir(arquivo, 1600);
    try { await carregar(); } catch (e) { throw new Error('O leitor não baixou. Confira a conexão ou digite o número.'); }
    return lerImagem(c, c.width, c.height, 0, 0, 1);                 // uma tentativa só: vale girar no tamanho inteiro
  }
  /** Foto → JPEG menor, sem os dados escondidos da original (lugar, aparelho). */
  async function encolher(arquivo, lado = 1600) {
    const c = await reduzir(arquivo, lado);
    let blob = null;
    for (const q of [0.8, 0.6, 0.4]) { blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', q)); if (blob && blob.size <= 650000) break; }
    c.width = c.height = 0;                                          // o Safari segura a memória do canvas
    if (!blob) throw new Error('Não consegui preparar essa foto. Tente outra.');
    return blob;
  }

  window.BodyCamera = { abrir, fechar, ajustar, lerFoto, encolher };
})();
