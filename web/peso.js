/**
 * Body+ · peso
 * ============
 * Uma pesagem por dia (registro "peso:AAAA-MM-DD"), a tendência, o ritmo e a meta.
 * O gráfico mostra só pesagens reais: dia sem pesagem não ganha ponto, e a linha da
 * tendência se interrompe quando passa muito tempo sem pesar.
 */
(function (raiz) {
  'use strict';

  // ---------------------------------------------------------------------
  // Contas (também rodam no Node: web/teste.js)
  // ---------------------------------------------------------------------
  const KG_MIN = 20, KG_MAX = 400;
  const SUAVIZA_DIAS = 7;    // quanto a tendência demora para acreditar num peso novo
  const PAUSA_DIAS = 21;     // mais que isso sem pesar: a tendência recomeça

  const dia = (iso) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5);
  const isoDoDia = (n) => new Date(n * 864e5).toISOString().slice(0, 10);

  /** Tendência: média móvel exponencial que leva em conta os dias entre pesagens. Entra ordenado por data. */
  function tendencia(pesagens) {
    let ant = null, trecho = 0;
    return pesagens.map((p) => {
      const d = dia(p.data);
      let t = p.kg;
      if (ant && d - ant.d <= PAUSA_DIAS) t = ant.t + (p.kg - ant.t) * (1 - Math.exp(-(d - ant.d) / SUAVIZA_DIAS));
      else if (ant) trecho += 1;
      ant = { d, t };
      return { data: p.data, kg: p.kg, tend: t, trecho };
    });
  }

  /** kg por semana nas últimas 4 semanas (reta pelos pontos), ou null se há pesagem de menos para dizer. */
  function ritmo(pesagens, hoje) {
    const pts = pesagens.filter((p) => dia(p.data) > dia(hoje) - 28 && p.data <= hoje).map((p) => [dia(p.data), p.kg]);
    if (pts.length < 4 || pts[pts.length - 1][0] - pts[0][0] < 10) return null;
    const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length, my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const num = pts.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0), den = pts.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
    return (num / den) * 7;
  }

  /** "72,4", "72.4" ou 72.4 → 72.4 (uma casa); fora do possível → null. */
  function lerKg(v) {
    const s = String(v === null || v === undefined ? '' : v).trim().replace(/\s*kg$/i, '').replace(',', '.');
    if (!/^\d{1,3}(\.\d+)?$/.test(s)) return null;
    const n = Math.round(Number(s) * 10) / 10;
    return n >= KG_MIN && n <= KG_MAX ? n : null;
  }
  /** "2026-12-23" ou "23/12/2026" → ISO; data que não existe → null. */
  function lerData(v) {
    const s = String(v || '').trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/), iso = m && `${m[1]}-${m[2]}-${m[3]}`;
    if (!m && (m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return iso && isoDoDia(dia(iso)) === iso ? iso : null;
  }

  function celulas(linha, sep) {
    const out = []; let atual = '', aspas = false;
    for (const ch of linha) {
      if (ch === '"') aspas = !aspas;
      else if (ch === sep && !aspas) { out.push(atual.trim()); atual = ''; } else atual += ch;
    }
    return [...out, atual.trim()];
  }
  /** CSV com uma coluna de data e uma de peso em kg → {pesagens, ignoradas}. Dia repetido: vale a última linha. */
  function lerCsv(txt) {
    const linhas = String(txt).replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
    if (!linhas.length) throw new Error('o arquivo está vazio');
    const sep = [';', '\t', ','].find((s) => linhas[0].includes(s));
    const cab = sep ? celulas(linhas[0], sep).map((c) => c.toLowerCase()) : [];
    const cData = cab.findIndex((c) => /^(data|date|dia)\b/.test(c)), cKg = cab.findIndex((c) => /peso|weight|\bkg\b/.test(c));
    if (cData < 0 || cKg < 0) throw new Error('a primeira linha precisa ter uma coluna "data" e uma "peso"');
    if (/\blbs?\b|pound|libra/.test(cab[cKg])) throw new Error('o arquivo está em libras; exporte em quilos');
    const porDia = new Map(); let ignoradas = 0;
    for (const l of linhas.slice(1)) {
      const c = celulas(l, sep), data = lerData(c[cData]), kg = lerKg(c[cKg]);
      if (data && kg !== null) porDia.set(data, kg); else ignoradas += 1;
    }
    return { pesagens: [...porDia].map(([data, kg]) => ({ data, kg })).sort((a, b) => (a.data < b.data ? -1 : 1)), ignoradas };
  }

  /** Marcas "redondas" do eixo vertical cobrindo de min a max. */
  function marcasEixo(min, max) {
    const passo = [0.5, 1, 2, 5, 10, 20, 50].find((p) => (max - min) / p <= 5) || 100;
    const out = [];
    for (let v = Math.floor(min / passo) * passo; v < max + passo; v += passo) out.push(Math.round(v * 10) / 10);
    return out;
  }

  const CONTAS = { tendencia, ritmo, lerKg, lerData, lerCsv, marcasEixo, dia, isoDoDia };
  if (typeof module !== 'undefined' && module.exports) { module.exports = CONTAS; return; }

  raiz.BodyPeso = CONTAS;                      // a tela de nutrição usa a tendência

  // ---------------------------------------------------------------------
  // Tela
  // ---------------------------------------------------------------------
  const A = raiz.BodyApp, R = raiz.BodyRegistros;
  const $ = (s) => document.querySelector(s);
  const FONTES = { mfp: 'MyFitnessPal', arquivo: 'arquivo', saude: 'app Saúde' };
  const LINHAS = 10;                           // quantas pesagens aparecem antes do "mostrar todas"
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const UI = { dias: 90, todas: false, pontos: [], foco: null };

  // o app instalado fica aberto por dias: a data de hoje é lida na hora, não quando a página abriu
  const hoje = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const num = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const sinal = (v) => (Math.abs(v) < 0.05 ? '' : v > 0 ? '+' : '−') + num(Math.abs(v));
  const br = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  const quando = (iso) => { const n = dia(hoje()) - dia(iso); return n === 0 ? 'hoje' : n === 1 ? 'ontem' : br(iso); };
  const pesagens = () => R.lista('peso').sort((a, b) => (a.data < b.data ? -1 : 1));
  const el = (tag, attrs, ...filhos) => {
    const e = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v));
    e.append(...filhos);
    return e;
  };
  const svg = (tag, attrs, txt) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v));
    if (txt !== undefined) e.textContent = txt;
    return e;
  };

  function render() {
    const lista = pesagens(), pts = tendencia(lista);
    renderNumeros(lista, pts);
    renderTabela(lista);
    renderForm();
    renderAuto();
    UI.pontos = pts;
    $('#peso-vazio').hidden = lista.length > 0;
    $('#peso-dados').hidden = !lista.length;
    renderGrafico();
  }

  function renderNumeros(lista, pts) {
    if (!lista.length) return;
    const ult = pts[pts.length - 1], perfil = R.um('perfil') || {}, r = ritmo(lista, hoje());
    $('#peso-tend').textContent = num(ult.tend);
    $('#peso-ult').textContent = `${num(ult.kg)} kg`;
    $('#peso-ult-quando').textContent = quando(ult.data);
    $('#peso-ritmo').textContent = r === null ? '–' : `${sinal(r)} kg`;
    $('#peso-ritmo-nota').textContent = r === null ? 'precisa de 4 pesagens em 4 semanas' : 'por semana, nas últimas 4';
    const falta = perfil.pesoMeta ? ult.tend - perfil.pesoMeta : null;
    $('#peso-meta').textContent = perfil.pesoMeta ? `${num(perfil.pesoMeta)} kg` : '–';
    $('#peso-meta-nota').textContent = falta === null ? 'não definida' : Math.abs(falta) < 0.05 ? 'você está nela' : `${falta > 0 ? 'faltam' : 'abaixo por'} ${num(Math.abs(falta))} kg`;
  }

  function renderForm() {
    const data = $('#peso-data'), h = hoje();
    data.max = h;
    if (!data.value || (data.dataset.auto === '1' && data.value !== h)) { data.value = h; data.dataset.auto = '1'; }
    const ja = R.um('peso:' + data.value);
    $('#peso-ja').textContent = ja ? `Este dia já tem ${num(ja.kg)} kg. Salvar troca o valor.` : '';
    const meta = $('#peso-meta-campo'), perfil = R.um('perfil') || {};
    if (document.activeElement !== meta) meta.value = perfil.pesoMeta ? num(perfil.pesoMeta) : '';
  }

  function renderTabela(lista) {
    const linhas = [...lista].reverse(), corpo = $('#peso-linhas');
    corpo.replaceChildren(...(UI.todas ? linhas : linhas.slice(0, LINHAS)).map((p) => {
      const editar = el('button', { class: 'btn-mini', 'data-editar': p.data, 'aria-label': `Editar ${br(p.data)}` }, 'Editar');
      const apagar = el('button', { class: 'btn-x', 'data-apagar': p.data, 'aria-label': `Apagar ${br(p.data)}` });
      apagar.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-fechar"/></svg>';
      const data = el('td', {}, br(p.data));
      if (FONTES[p.fonte]) data.append(el('small', {}, FONTES[p.fonte]));
      return el('tr', {}, data, el('td', { class: 'num' }, `${num(p.kg)} kg`), el('td', { class: 'td-peso-acoes' }, editar, apagar));
    }));
    const b = $('#peso-todas');
    b.hidden = linhas.length <= LINHAS;
    b.textContent = UI.todas ? 'Mostrar só as últimas' : `Mostrar todas (${linhas.length})`;
    b.setAttribute('aria-expanded', String(UI.todas));
  }

  // ------------------------------------------------------------------ gráfico
  const M = { cima: 14, dir: 48, baixo: 26, esq: 38 }, ALTURA = 280;

  function renderGrafico() {
    const caixa = $('#peso-grafico'), W = caixa.clientWidth;
    esconderFoco();
    document.querySelectorAll('#peso-periodo button').forEach((b) => {
      const sim = Number(b.dataset.dias) === UI.dias;
      b.classList.toggle('ativo', sim); b.setAttribute('aria-pressed', String(sim));
    });
    caixa.replaceChildren();
    UI.escala = null;
    if (!W || !UI.pontos.length) return;       // aba escondida: desenha quando aparecer
    const fim = dia(hoje()), ini = UI.dias ? fim - UI.dias : dia(UI.pontos[0].data) - 1;
    const pts = UI.pontos.filter((p) => dia(p.data) >= ini);
    if (!pts.length) { caixa.append(el('p', { class: 'grafico-vazio' }, 'Nenhuma pesagem neste período.')); return; }

    const meta = (R.um('perfil') || {}).pesoMeta;
    const vals = pts.flatMap((p) => [p.kg, p.tend]);
    let min = Math.min(...vals), max = Math.max(...vals);
    if (max - min < 2) { const c = (max + min) / 2; min = c - 1; max = c + 1; }
    const comMeta = meta && meta > min - 2 && meta < max + 2;   // meta longe achataria o gráfico: fica só no número
    const marcas = marcasEixo(comMeta ? Math.min(min, meta) : min, comMeta ? Math.max(max, meta) : max);
    const y0 = marcas[0], y1 = marcas[marcas.length - 1], larg = W - M.esq - M.dir, alt = ALTURA - M.cima - M.baixo;
    const X = (d) => M.esq + ((d - ini) / Math.max(1, fim - ini)) * larg, Y = (v) => M.cima + (1 - (v - y0) / (y1 - y0)) * alt;

    const s = svg('svg', { width: W, height: ALTURA, viewBox: `0 0 ${W} ${ALTURA}`, role: 'img', tabindex: '0' });
    const ult = pts[pts.length - 1];
    s.setAttribute('aria-label', `Peso de ${br(pts[0].data)} a ${br(ult.data)}: ${pts.length} pesagens, tendência de ${num(pts[0].tend)} para ${num(ult.tend)} kg. Use as setas para ler cada uma.`);
    const casas = marcas.some((v) => v % 1) ? 1 : 0;
    for (const v of marcas) {
      s.append(svg('line', { class: 'g-grade', x1: M.esq, x2: W - M.dir, y1: Y(v), y2: Y(v) }));
      s.append(svg('text', { class: 'g-eixo', x: M.esq - 8, y: Y(v) + 4, 'text-anchor': 'end' }, v.toLocaleString('pt-BR', { minimumFractionDigits: casas })));
    }
    for (const [d, txt] of marcasTempo(ini, fim, larg)) s.append(svg('text', { class: 'g-eixo', x: X(d), y: ALTURA - 6, 'text-anchor': 'middle' }, txt));
    if (comMeta) {
      s.append(svg('line', { class: 'g-meta', x1: M.esq, x2: W - M.dir, y1: Y(meta), y2: Y(meta) }));
      s.append(svg('text', { class: 'g-eixo', x: M.esq + 4, y: Y(meta) - 6 }, `Meta ${num(meta)}`));
    }
    const raio = larg / pts.length < 7 ? 2.5 : 4;    // muita pesagem em pouco espaço: pontos menores
    pts.forEach((p) => s.append(svg('circle', { class: 'g-ponto', cx: X(dia(p.data)), cy: Y(p.kg), r: raio })));
    const trechos = new Map();
    pts.forEach((p) => trechos.set(p.trecho, [...(trechos.get(p.trecho) || []), `${X(dia(p.data)).toFixed(1)},${Y(p.tend).toFixed(1)}`]));
    trechos.forEach((t) => { if (t.length > 1) s.append(svg('polyline', { class: 'g-tend', points: t.join(' ') })); });
    s.append(svg('text', { class: 'g-fim', x: Math.min(X(dia(ult.data)) + 8, W - M.dir + 8), y: Y(ult.tend) + 5 }, num(ult.tend)));
    const foco = svg('g', { class: 'g-foco', visibility: 'hidden' });
    foco.append(svg('line', { class: 'g-mira', y1: M.cima, y2: M.cima + alt }), svg('circle', { class: 'g-foco-tend', r: 5 }), svg('circle', { class: 'g-foco-ponto', r: 5 }));
    s.append(foco);
    caixa.append(s);
    UI.escala = { pts, X, Y, W, foco };
  }

  /** Datas do eixo: dias soltos em períodos curtos, começo de mês nos longos. */
  function marcasTempo(ini, fim, larg) {
    const cabem = Math.max(2, Math.floor(larg / 64)), out = [];
    if (fim - ini <= 45) {
      const passo = Math.max(1, Math.ceil((fim - ini) / cabem));
      for (let d = fim; d >= ini; d -= passo) { const i = isoDoDia(d); out.push([d, `${i.slice(8, 10)}/${i.slice(5, 7)}`]); }
      return out;
    }
    const meses = [];
    for (let d = ini; d <= fim; d++) { const i = isoDoDia(d); if (i.endsWith('-01')) meses.push([d, i]); }
    const pula = Math.ceil(meses.length / cabem) || 1, anos = new Set(meses.map((m) => m[1].slice(0, 4))).size > 1;
    return meses.filter((_, i) => i % pula === 0).map(([d, i]) => [d, MESES[+i.slice(5, 7) - 1] + (anos ? '/' + i.slice(2, 4) : '')]);
  }

  function esconderFoco() {
    UI.foco = null;
    $('#peso-dica').hidden = true;
    if (UI.escala) UI.escala.foco.setAttribute('visibility', 'hidden');
  }
  function focar(i) {
    const e = UI.escala;
    if (!e) return;
    UI.foco = Math.max(0, Math.min(e.pts.length - 1, i));
    const p = e.pts[UI.foco], x = e.X(dia(p.data)), [mira, tend, ponto] = e.foco.children;
    mira.setAttribute('x1', x); mira.setAttribute('x2', x);
    tend.setAttribute('cx', x); tend.setAttribute('cy', e.Y(p.tend));
    ponto.setAttribute('cx', x); ponto.setAttribute('cy', e.Y(p.kg));
    e.foco.setAttribute('visibility', 'visible');
    const dica = $('#peso-dica');
    $('#peso-dica-data').textContent = br(p.data);
    $('#peso-dica-kg').textContent = `${num(p.kg)} kg`;
    $('#peso-dica-tend').textContent = `${num(p.tend)} kg`;
    dica.hidden = false;
    const w = dica.offsetWidth;
    dica.style.left = `${Math.max(0, Math.min(e.W - w, x + 12 + w > e.W ? x - w - 12 : x + 12))}px`;
  }

  // ------------------------------------------------------------------ ações
  const falhou = (e) => A.toast('Não consegui guardar: ' + e.message + '.', 5000);

  async function registrar(ev) {
    ev.preventDefault();
    const data = $('#peso-data').value, campo = $('#peso-kg'), kg = lerKg(campo.value), erro = $('#peso-erro');
    erro.textContent = !lerData(data) || data > hoje() ? 'Escolha uma data até hoje.' : kg === null ? `Digite o peso em quilos, entre ${KG_MIN} e ${KG_MAX}. Ex.: 72,4` : '';
    campo.setAttribute('aria-invalid', String(kg === null));
    if (erro.textContent) { campo.focus(); return; }
    const perto = UI.pontos.filter((p) => p.data !== data).sort((a, b) => Math.abs(dia(a.data) - dia(data)) - Math.abs(dia(b.data) - dia(data)))[0];
    if (perto && Math.abs(perto.tend - kg) > 6 && !confirm(`${num(kg)} kg está ${num(Math.abs(perto.tend - kg))} kg longe da sua tendência perto desse dia. Salvar assim mesmo?`)) return;
    try {
      await R.salvar({ id: 'peso:' + data, tipo: 'peso', data, kg, fonte: 'manual' });
      campo.value = ''; $('#peso-data').value = hoje(); $('#peso-data').dataset.auto = '1';
      renderForm();
      A.toast(`Peso de ${quando(data)} salvo: ${num(kg)} kg.`);
    } catch (e) { falhou(e); }
  }

  async function definirMeta() {
    const campo = $('#peso-meta-campo'), txt = campo.value.trim(), kg = lerKg(txt);
    if (txt && kg === null) { A.toast(`A meta precisa ser um peso em quilos, entre ${KG_MIN} e ${KG_MAX}.`, 4000); renderFormMeta(); return; }
    const perfil = R.um('perfil') || {};
    if ((perfil.pesoMeta || null) === kg) return;
    try { await R.salvar({ ...perfil, id: 'perfil', tipo: 'perfil', pesoMeta: kg }); A.toast(kg ? `Meta: ${num(kg)} kg.` : 'Meta retirada.'); }
    catch (e) { falhou(e); }
  }
  const renderFormMeta = () => { const p = R.um('perfil') || {}; $('#peso-meta-campo').value = p.pesoMeta ? num(p.pesoMeta) : ''; };

  async function importar(arquivo) {
    let r;
    try { r = lerCsv(await arquivo.text()); } catch (e) { A.toast('Não consegui ler: ' + e.message + '.', 6000); return; }
    const validas = r.pesagens.filter((p) => p.data <= hoje()), novas = validas.filter((p) => !R.um('peso:' + p.data));
    const fora = r.ignoradas + r.pesagens.length - validas.length, ja = validas.length - novas.length;
    if (!novas.length) { A.toast(validas.length ? 'Todas as pesagens desse arquivo já estão aqui.' : 'Não achei nenhuma pesagem válida nesse arquivo.', 5000); return; }
    const partes = [`Importar ${novas.length} ${novas.length === 1 ? 'pesagem' : 'pesagens'}, de ${br(novas[0].data)} a ${br(novas[novas.length - 1].data)}?`];
    if (ja) partes.push(`${ja} ${ja === 1 ? 'dia já tem pesagem aqui e fica como está' : 'dias já têm pesagem aqui e ficam como estão'}.`);
    if (fora) partes.push(`${fora} ${fora === 1 ? 'linha não foi entendida e fica de fora' : 'linhas não foram entendidas e ficam de fora'}.`);
    if (!confirm(partes.join('\n\n'))) return;
    const fonte = /mfp|myfitnesspal/i.test(arquivo.name) ? 'mfp' : 'arquivo';
    try {
      await R.salvar(...novas.map((p) => ({ id: 'peso:' + p.data, tipo: 'peso', data: p.data, kg: p.kg, fonte })));
      UI.dias = 0; renderGrafico();
      A.toast(`${novas.length} ${novas.length === 1 ? 'pesagem importada' : 'pesagens importadas'}.`, 4000);
    } catch (e) { falhou(e); }
  }

  function baixarCsv() {
    const txt = 'data;peso_kg\r\n' + pesagens().map((p) => `${p.data};${num(p.kg)}`).join('\r\n') + '\r\n';
    const a = el('a', { href: URL.createObjectURL(new Blob(['\uFEFF' + txt], { type: 'text/csv' })), download: `bodyplus-peso-${hoje()}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // ------------------------------------------------------------------ pesagem automática (atalho do iPhone)
  // Durante uma publicação a página pode juntar arquivos de versões diferentes: sem a janela ou sem a nuvem, o cartão
  // continua escondido e o resto da tela funciona.
  const ultimoDoIphone = (e) => e.ultimo || R.lista('peso').filter((p) => p.fonte === 'saude').sort((a, b) => (a.data < b.data ? 1 : -1))[0];
  let autoVez = 0;
  async function renderAuto() {
    const vez = ++autoVez, N = raiz.BodyNuvem;
    if (!$('#peso-auto') || !N || !N.pesagem) return;
    const e = await N.pesagem();
    if (vez !== autoVez) return;                // já veio outra atualização
    const ult = ultimoDoIphone(e);
    const aqui = ult && R.um('peso:' + ult.data);
    $('#auto-resumo').textContent = $('#auto-estado').textContent =
      e.parou ? (e.nuvem ? 'Parada: o código da nuvem mudou. Ligue de novo e troque o endereço no atalho.' : 'Parada: a nuvem está desligada neste aparelho.')
      : !e.ligada ? 'O iPhone manda o peso da balança sozinho.'
      : e.erro ? `Ligada, mas a última busca falhou: ${e.erro}. Tento de novo sozinho.`
      : !ult ? 'Ligada. Nenhum peso recebido ainda.'
      : `Ligada. Último peso do iPhone: ${num(ult.kg)} kg, ${quando(ult.data)}.` + (aqui && aqui.kg === ult.kg ? '' : ' Nesse dia vale a sua alteração aqui.');
    $('#auto-sem-nuvem').hidden = e.nuvem;
    $('#auto-desligada').hidden = !e.nuvem || e.ligada;
    $('#auto-ligada').hidden = !e.ligada;
    $('#auto-url').textContent = e.url || '';
    $('#peso-auto-cartao').hidden = false;
  }
  async function mudarAuto(botao, acao, verbo, foco) {
    botao.disabled = true;
    try { await acao(); await renderAuto(); $(foco).focus(); }
    catch (e) { A.toast(`Não consegui ${verbo}: ${e.message}.`, 5000); }
    finally { botao.disabled = false; }
  }
  if ($('#peso-auto')) {
    $('#auto-abrir').addEventListener('click', async () => { await renderAuto(); if (!$('#peso-auto').open) $('#peso-auto').showModal(); });
    $('#auto-nuvem').addEventListener('click', () => { $('#peso-auto').close(); raiz.BodyNuvem.abrir(); });
    $('#auto-ligar').addEventListener('click', (e) => mudarAuto(e.target, raiz.BodyNuvem.ligarPesagem, 'ligar', '#auto-copiar'));
    $('#auto-desligar').addEventListener('click', (e) => {
      if (confirm('Desligar a pesagem automática? As pesagens já recebidas ficam. Apague também a automação no app Atalhos do iPhone.')) mudarAuto(e.target, raiz.BodyNuvem.desligarPesagem, 'desligar', '#auto-ligar');
    });
    $('#auto-copiar').addEventListener('click', () => A.copiarTexto($('#auto-url').textContent, 'Endereço copiado.'));
    $('#auto-verificar').addEventListener('click', async (ev) => {
      const b = ev.target;
      b.disabled = true;
      try {
        const antes = (await raiz.BodyNuvem.pesagem()).recebidos;
        const erro = await raiz.BodyNuvem.buscarAgora();
        if (erro) { A.toast(`Não consegui verificar: ${erro}.`, 5000); return; }
        const e = await raiz.BodyNuvem.pesagem(), ultimo = ultimoDoIphone(e);
        if (e.recebidos !== antes) return;      // o aviso de peso recebido já apareceu
        A.toast(ultimo ? `Nada novo. O último peso que chegou foi ${num(ultimo.kg)} kg, ${quando(ultimo.data)}.` : 'Ainda não chegou nenhum peso. Rode o atalho no iPhone e veja a resposta dele.', 5000);
      } finally { b.disabled = false; }
    });
  }

  // ------------------------------------------------------------------ eventos
  $('#peso-form').addEventListener('submit', registrar);
  $('#peso-kg').addEventListener('input', () => { $('#peso-erro').textContent = ''; $('#peso-kg').removeAttribute('aria-invalid'); });
  $('#peso-data').addEventListener('change', (e) => { e.target.dataset.auto = e.target.value === hoje() ? '1' : '0'; renderForm(); });
  $('#peso-meta-campo').addEventListener('change', definirMeta);
  $('#peso-meta-form').addEventListener('submit', (e) => { e.preventDefault(); $('#peso-meta-campo').blur(); });
  $('#peso-periodo').addEventListener('click', (e) => { const b = e.target.closest('button[data-dias]'); if (b) { UI.dias = Number(b.dataset.dias); renderGrafico(); } });
  $('#peso-todas').addEventListener('click', () => { UI.todas = !UI.todas; renderTabela(pesagens()); });
  document.querySelectorAll('[data-peso-importar]').forEach((b) => b.addEventListener('click', () => $('#peso-arquivo').click()));
  $('#peso-arquivo').addEventListener('change', async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) await importar(f); });
  $('#peso-baixar').addEventListener('click', baixarCsv);
  $('#peso-linhas').addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-editar]'), ap = e.target.closest('[data-apagar]');
    if (ed) {
      const p = R.um('peso:' + ed.dataset.editar);
      $('#peso-data').value = p.data; $('#peso-data').dataset.auto = '0'; $('#peso-kg').value = num(p.kg);
      renderForm(); $('#peso-kg').focus(); $('#peso-kg').select();
    } else if (ap && confirm(`Apagar a pesagem de ${br(ap.dataset.apagar)}?`)) {
      try {
        await R.apagar('peso:' + ap.dataset.apagar);
        if ($('#peso-data').value === ap.dataset.apagar) $('#peso-kg').value = '';   // estava em edição
        A.toast('Pesagem apagada.');
      } catch (err) { falhou(err); }
    }
  });
  const caixa = $('#peso-grafico');
  const maisPerto = (e) => {
    if (!UI.escala) return;
    const x = e.clientX - caixa.getBoundingClientRect().left, ds = UI.escala.pts.map((p) => Math.abs(UI.escala.X(dia(p.data)) - x));
    focar(ds.indexOf(Math.min(...ds)));
  };
  caixa.addEventListener('pointermove', maisPerto);
  caixa.addEventListener('pointerdown', maisPerto);
  caixa.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') esconderFoco(); });
  caixa.addEventListener('focusin', () => { if (UI.escala && UI.foco === null) focar(UI.escala.pts.length - 1); });
  caixa.addEventListener('focusout', esconderFoco);
  caixa.addEventListener('keydown', (e) => {
    if (!UI.escala || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const n = UI.escala.pts.length;
    focar(e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (UI.foco === null ? n - 1 : UI.foco) + (e.key === 'ArrowLeft' ? -1 : 1));
  });
  let larguraAntes = 0;
  new ResizeObserver(() => { if (caixa.clientWidth !== larguraAntes) { larguraAntes = caixa.clientWidth; renderGrafico(); } }).observe(caixa);

  document.addEventListener('bodyplus:registros', render);
  document.addEventListener('bodyplus:nuvem', renderAuto);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') render(); });
  R.pronto.then(() => {
    render();
    $('#peso-sem-guardar').hidden = R.guardando();
  });
})(typeof window !== 'undefined' ? window : globalThis);
