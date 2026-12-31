/**
 * Body+ · nutrição
 * ================
 * O diário: o que foi comido em cada refeição do dia, contra a meta. Registros usados:
 *   diario    {data, refeicao: 'r1'…'r6', alimento, nome, marca, base, qtd, medida, g, por100}   ou, na adição rápida, {nutri}
 *   alimento  o que a pessoa criou, ou trouxe do Open Food Facts     medidas   {alimento, nome, g}: medida própria num alimento da tabela
 *   refeicao  {nome, itens}: a marmita de sempre                     meta      {desde, kcal, proteina, carbo, gordura}
 *             com `treino` (1, 0.75 ou 0.5) a meta é a do dia SEM treino, e o gasto do treino do dia entra por cima (web/gasto.js)
 * Item com fonte 'ia' (web/alimentos.js, itensDaIA) não tem alimento por trás: os valores por 100 são estimativa do modelo.
 * `aprox`: a quantidade é palpite que a pessoa não mexeu; não vale como costume dela no próximo pedido, e editar o item tira a marca.
 *   corpo     dados do cálculo da meta                               refeicoes os nomes das seis refeições
 * O item guarda uma cópia dos valores: corrigir um alimento não muda os dias que já passaram.
 */
(function () {
  'use strict';
  const A = window.BodyApp, R = window.BodyRegistros, C = window.BodyAlimentos, K = window.BodyCamera, G = window.BodyGasto;
  const $ = (s) => document.querySelector(s);
  const MACROS = ['proteina', 'carbo', 'gordura'];
  const NOMES_PADRAO = ['Café da manhã', 'Almoço', 'Jantar', 'Lanches', '', ''];
  const SLOTS = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'];
  const FONTE = { taco: 'TACO', usda: 'USDA', off: 'Open Food Facts', meu: 'Meu alimento', ia: 'Estimativa da IA' };
  const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const PRINCIPAIS = C.NUTRIENTES.slice(0, 4), OUTROS = C.NUTRIENTES.slice(4);

  const hoje = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const UI = { data: hoje(), seguirHoje: true, refeicao: 'r1', aba: 'recentes', passo: 'lista', postos: 0, off: null, vezOff: 0, foto: null };
  let tabela = [], porId = new Map(), erroTabela = '';

  // ------------------------------------------------------------------ utilidades
  const el = (tag, attrs, ...filhos) => {
    const e = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => { if (v !== false && v !== undefined) e.setAttribute(k, v === true ? '' : v); });
    e.append(...filhos);
    return e;
  };
  const icone = (id) => { const t = document.createElement('template'); t.innerHTML = `<svg class="ic" aria-hidden="true"><use href="#${id}"/></svg>`; return t.content.firstChild; };
  const num = (v, casas = 1) => v.toLocaleString('pt-BR', { maximumFractionDigits: casas });
  const kcal = (v) => num(Math.round(v), 0);
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const br = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  const nomeDoDia = (iso) => {
    const n = C.dia(iso) - C.dia(hoje()), sem = DIAS[new Date(C.dia(iso) * 864e5).getUTCDay()];
    return `${n === 0 ? 'Hoje' : n === -1 ? 'Ontem' : n === 1 ? 'Amanhã' : sem[0].toUpperCase() + sem.slice(1)}, ${iso.slice(8, 10)}/${iso.slice(5, 7)}${iso.slice(0, 4) === hoje().slice(0, 4) ? '' : '/' + iso.slice(0, 4)}`;
  };
  const falhou = (e) => A.toast('Não consegui guardar: ' + e.message + '.', 5000);
  const campoNum = (id) => { const e = $(id), txt = e.value.trim(), v = C.lerNum(txt); return { txt, v, ruim: txt !== '' && v === null }; };

  // ------------------------------------------------------------------ dados
  const nomes = () => { const r = R.um('refeicoes'); return SLOTS.map((_, i) => (r && r.nomes ? r.nomes[i] || '' : NOMES_PADRAO[i])); };
  const nomeRef = (slot) => nomes()[SLOTS.indexOf(slot)] || 'Refeição ' + (SLOTS.indexOf(slot) + 1);
  const doDia = (data) => R.lista('diario').filter((i) => i.data === data).sort((a, b) => ((a.criado || '') < (b.criado || '') ? -1 : 1));
  /** A meta escolhida (`metaBase`) e a que vale no dia, com o treino dentro (`meta`). */
  const metaBase = (data) => C.metaDoDia(R.lista('meta'), data);
  const meta = (data) => G.meta(metaBase(data), data);
  let medidasPor = null;                       // refeito a cada mudança nos registros
  function medidasDe(id) {
    if (!medidasPor) { medidasPor = new Map(); for (const m of R.lista('medidas')) medidasPor.set(m.alimento, [...(medidasPor.get(m.alimento) || []), { nome: m.nome, g: m.g }]); }
    return medidasPor.get(id) || [];
  }
  /** Alimento atual pelo id, com as medidas que a pessoa criou para os da tabela. */
  function alimento(id) {
    const a = porId.get(id) || R.um(id);
    if (!a || !a.por100) return null;
    const minhas = medidasDe(id);
    return minhas.length ? { ...a, medidas: [...(a.medidas || []).filter((x) => !minhas.some((y) => y.nome === x.nome)), ...minhas] } : a;
  }
  /** O alimento por trás de um item: o atual, ou a cópia do item se ele foi apagado (ou a tabela não carregou). */
  const alimentoDo = (item) => alimento(item.alimento) || { id: item.alimento, nome: item.nome, marca: item.marca || '', fonte: item.fonte, base: item.base || 'g', por100: item.por100,
    medidas: item.medida && item.qtd ? [{ nome: item.medida, g: item.g / item.qtd }] : [] };
  const itemDe = (a, qtd, medida) => ({ alimento: a.id, nome: a.nome, marca: a.marca || '', fonte: a.fonte, base: a.base, qtd, medida: medida ? medida.nome : '', g: C.arred(qtd * (medida ? medida.g : 1), 3), por100: a.por100 });
  const quanto = (i) => (!C.ehNum(i.g) ? '' : i.medida ? `${num(i.qtd, 2)}${i.qtd === 1 ? '' : ' ×'} ${i.medida} (${num(i.g)} ${i.base || 'g'})` : `${num(i.g)} ${i.base || 'g'}`);
  const kcalDe = (itens) => C.somar(itens).kcal.v;
  let ordem = 0;
  /** Item → registro novo no diário. `criado` mantém a ordem em que foram postos. */
  const registro = (item, data, refeicao) => {
    const { id, tipo, alterado, criado, ...resto } = item;
    return { ...resto, id: `diario:${data}:${A.novoId()}${(ordem += 1).toString(36)}`, tipo: 'diario', data, refeicao, criado: new Date().toISOString() + String(ordem).padStart(4, '0') };
  };
  /** Quantidade sugerida: a última usada deste alimento, senão uma medida caseira, senão 100. */
  function sugestao(a, ultimo) {
    if (ultimo && C.ehNum(ultimo.g) && ultimo.qtd) {
      if (!ultimo.medida) return { qtd: ultimo.g, medida: null };
      const m = (a.medidas || []).find((x) => x.nome === ultimo.medida);
      return m ? { qtd: ultimo.qtd, medida: m } : { qtd: ultimo.g, medida: null };
    }
    return a.medidas && a.medidas.length ? { qtd: 1, medida: a.medidas[0] } : { qtd: 100, medida: null };
  }
  const ultimoUso = (diario = R.lista('diario')) => { const m = new Map(); for (const i of C.recentes(diario, '', hoje(), 1e6)) m.set(i.alimento, i); return m; };

  async function carregarTabela() {
    if (tabela.length) return;
    try { tabela = await C.tabela(); porId = new Map(tabela.map((a) => [a.id, a])); erroTabela = ''; }
    catch (e) { erroTabela = 'Não consegui carregar a tabela de alimentos. Confira a conexão e abra de novo.'; }
  }

  // ------------------------------------------------------------------ o dia
  function render() {
    if (UI.seguirHoje && UI.data !== hoje() && !document.querySelector('dialog[open]')) UI.data = hoje();   // virou o dia: não troca no meio de um uso
    const itens = doDia(UI.data);
    $('#nutri-dia-nome').textContent = nomeDoDia(UI.data);
    $('#nutri-data').value = UI.data;
    $('#nutri-hoje').hidden = UI.data === hoje();
    renderResumo(itens);
    renderTreino();
    renderRefeicoes(itens);
  }

  // ------------------------------------------------------------------ treino do dia
  const sinal = (v) => (v > 0 ? '+' : '') + kcal(v);
  function linhaTreino(i, parte, fechado) {
    const real = i.fonte === 'garmin', nao = i.fonte === 'naofiz', zero = nao || i.fonte === 'faltou';
    const como = nao ? 'não feito' : zero ? 'não apareceu no Garmin' : real ? ['Garmin', i.min && `${num(i.min, 0)} min`, i.km && `${num(i.km)} km`, i.estimado && 'calorias estimadas'].filter(Boolean).join(' · ')
      : `previsto${parte < 1 ? `, gasto de uns ${kcal(i.kcal)} kcal` : ''}`;
    const li = el('li', { class: zero && 'nao-feito' }, el('span', {}, i.nome, el('small', {}, como)), el('b', {}, zero ? '0' : sinal(i.kcal * parte)));
    if (!real && !fechado && UI.data <= hoje()) {   // dia fechado: vale o que o Garmin mostrou
      const b = el('button', { type: 'button', class: 'btn-mini', 'data-treino': i.chave, 'aria-label': nao ? `Contar ${i.nome} de novo` : `Não fiz ${i.nome}` }, nao ? 'Contar de novo' : 'Não fiz');
      b.addEventListener('click', async () => {
        try { await G.marcar(UI.data, i.chave, nao); } catch (e) { falhou(e); }
      });
      li.append(b);
    }
    return li;
  }
  function renderTreino() {
    const m = metaBase(UI.data), caixa = $('#nutri-treino'), l = G.leitura;
    caixa.hidden = !(m && m.treino);
    if (caixa.hidden) return;
    const d = G.doDia(UI.data), cheia = G.metaComTreino(m, d.kcal);
    const foco = document.activeElement && document.activeElement.dataset.treino;
    $('#nutri-treino-lista').replaceChildren(...d.itens.map((i) => linhaTreino(i, m.treino, d.fechado)));
    if (foco) { const f = document.querySelector(`[data-treino="${CSS.escape(foco)}"]`); if (f) f.focus(); }
    $('#nutri-treino-soma').textContent = !d.itens.length ? 'Sem treino neste dia: vale a meta de base.'
      : cheia.mais ? `Meta: ${kcal(m.kcal)} do dia sem treino e ${kcal(cheia.mais)} do treino.` : `Meta: ${kcal(m.kcal)}, a do dia sem treino.`;
    const amanha = C.isoDoDia(C.dia(hoje()) + 1), ma = metaBase(amanha), da = UI.data === hoje() && ma && ma.treino ? G.doDia(amanha) : null;
    $('#nutri-amanha').textContent = !da ? '' : da.itens.length ? `Amanhã: ${da.itens.map((i) => i.nome).join(' e ')}. Meta de ${kcal(G.metaComTreino(ma, da.kcal).kcal)} kcal.` : `Amanhã: sem treino. Meta de ${kcal(ma.kcal)} kcal.`;
    const b = $('#nutri-garmin'), ocupado = l.estado === 'lendo' || l.estado === 'login';
    b.hidden = G.extensao !== 'sim';
    b.toggleAttribute('aria-disabled', l.estado === 'lendo');   // e não disabled: quem usa o teclado perderia o lugar
    b.textContent = l.estado === 'lendo' ? 'Lendo o Garmin…' : 'Buscar treinos no Garmin';
    $('#nutri-garmin-nota').textContent = G.extensao === 'velha' ? 'Para ler as calorias do Garmin, recarregue a extensão do Body+ na página de extensões do navegador e depois esta página.' : l.texto;
    $('#nutri-garmin-nota').classList.toggle('aviso-txt', !ocupado && l.estado === 'erro');
  }

  function renderResumo(itens) {
    const s = C.somar(itens), m = meta(UI.data), comi = Math.round(s.kcal.v);
    const resta = m ? Math.round(m.kcal) - comi : 0;
    $('#nutri-rotulo').textContent = !m ? 'Consumidas' : resta >= 0 ? 'Restam' : 'Passou';
    $('#nutri-kcal').textContent = kcal(m ? Math.abs(resta) : comi);
    $('#nutri-de').textContent = m ? `kcal (${kcal(comi)} de ${kcal(m.kcal)})` : 'kcal, sem meta para este dia';
    $('#nutri-macros').replaceChildren(...MACROS.map((k) => {
      const [, nome] = C.NUTRIENTES.find((n) => n[0] === k), v = s[k].v, alvo = m && m[k];
      const linha = el('div', { class: 'macro' }, el('span', {}, nome), el('b', {}, alvo ? `${num(v, 0)} de ${num(alvo, 0)} g` : `${num(v, 0)} g`));
      if (alvo) {
        const barra = el('i', { class: 'macro-barra', 'aria-hidden': 'true' }, el('i'));
        barra.firstChild.style.width = Math.min(100, v / alvo * 100) + '%';
        linha.append(barra);
        if (v > alvo * 1.005 && Math.round(v) > Math.round(alvo)) linha.append(el('small', {}, `${num(Math.round(v) - Math.round(alvo), 0)} g acima`));
      }
      return linha;
    }));
    const n = itens.filter((i) => { const v = C.nutriDe(i); return MACROS.some((k) => !C.ehNum(v[k])); }).length;
    $('#nutri-incompleto').textContent = n ? `Os macros podem ser maiores: ${plural(n, 'item não diz', 'itens não dizem')} todos os valores.` : '';
    $('#nutri-outros').replaceChildren(...OUTROS.map(([k, nome, un, casas]) => {
      const { v, faltam } = s[k], semNada = faltam > 0 && !v;
      const dd = el('dd', {}, semNada ? '–' : `${num(v, casas)} ${un}`);
      if (faltam) dd.append(el('small', {}, `${semNada ? '' : 'ou mais '}(${plural(faltam, 'item', 'itens')} sem o dado)`));
      return el('div', {}, el('dt', {}, nome), dd);
    }));
  }

  function renderRefeicoes(itens) {
    const ns = nomes(), aberto = document.activeElement && document.activeElement.closest && document.activeElement.closest('[data-item]');
    const foco = aberto && aberto.dataset.item;
    $('#nutri-refeicoes').replaceChildren(...SLOTS.filter((slot, i) => ns[i] || itens.some((x) => x.refeicao === slot)).map((slot) => {
      const meus = itens.filter((x) => x.refeicao === slot), s = C.somar(meus);
      const topo = el('header', {}, el('h3', {}, nomeRef(slot)));
      if (meus.length) topo.append(el('p', {}, el('b', {}, kcal(s.kcal.v) + ' kcal'), el('small', {}, `P ${num(s.proteina.v, 0)} · C ${num(s.carbo.v, 0)} · G ${num(s.gordura.v, 0)}`)));
      const lista = el('ul', {}, ...meus.map((i) => el('li', {}, el('button', { type: 'button', class: 'nutri-item', 'data-item': i.id },
        el('span', {}, i.nome, el('small', {}, [quanto(i), i.marca, i.fonte === 'ia' ? 'valores estimados' : i.aprox && 'quantidade estimada'].filter(Boolean).join(' · ') || (i.nome === 'Adição rápida' ? '' : 'adição rápida'))), el('b', {}, kcal(C.nutriDe(i).kcal || 0))))));
      const menu = el('details', { class: 'menu' }, el('summary', { class: 'btn btn-claro btn-icone', 'aria-label': `Mais opções de ${nomeRef(slot)}` }, icone('i-mais-opcoes')),
        el('div', { class: 'menu-itens' }, el('button', { type: 'button', 'data-copiar': slot }, 'Copiar de outro dia…'),
          ...(meus.length ? [el('button', { type: 'button', 'data-guardar': slot }, 'Salvar como refeição…')] : [])));
      menu.querySelector('svg').classList.add('ic-cheio');
      return el('section', { class: 'nutri-ref peso-cartao', 'aria-label': nomeRef(slot) }, topo, ...(meus.length ? [lista] : []),
        el('footer', {}, el('button', { type: 'button', class: 'btn btn-claro', 'data-adicionar': slot, 'aria-label': `Adicionar em ${nomeRef(slot)}` }, '+ Adicionar'), menu));
    }));
    if (foco) { const b = document.querySelector(`[data-item="${CSS.escape(foco)}"]`); if (b) b.focus(); }
  }

  function irPara(data) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return;
    UI.data = data; UI.seguirHoje = data === hoje();
    render();
  }

  // ------------------------------------------------------------------ janela de adicionar
  const dlg = $('#comida');
  function passo(nome, titulo) {
    K.fechar(); clearTimeout(UI.demora); pararFoto(); pararDescrever();   // trocar de tela solta a câmera e desiste do que estava sendo lido
    UI.passo = nome;
    dlg.querySelectorAll('[data-passo]').forEach((p) => { p.hidden = p.dataset.passo !== nome; });
    $('#comida-titulo').textContent = titulo;
    $('#comida-voltar').hidden = nome === 'lista' || !!UI.editando;
    dlg.scrollTop = 0;
    if (dlg.open) $('#comida-titulo').focus();
  }
  const abrirDlg = (d) => { if (!d.open) d.showModal(); };
  const voltarLista = () => { passo('lista', 'Adicionar em ' + nomeRef(UI.refeicao)); renderLista(); };

  async function abrirAdicionar(slot) {
    UI.vezOff += 1;                            // uma ficha pedida antes não abre por cima desta janela
    Object.assign(UI, { refeicao: slot, editando: null, postos: 0, off: null, aba: 'recentes' });
    $('#comida-busca').value = '';
    // primeira vez, sem nada para repetir: o cursor já vai para a busca
    voltarLista(); abrirDlg(dlg);
    if (!R.lista('diario').length && !R.lista('refeicao').length) $('#comida-busca').focus();
    await carregarTabela();
    if (dlg.open && UI.passo === 'lista') renderLista();
  }

  const meusAlimentos = () => R.lista('alimento').sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const refeicoesSalvas = () => R.lista('refeicao').sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

  /** Uma linha da lista: tocar no nome abre a quantidade; o + adiciona direto com a última quantidade. */
  function linhaAlimento(a, ultimo) {
    const s = sugestao(a, ultimo), item = itemDe(a, s.qtd, s.medida);
    const abre = el('button', { type: 'button', class: 'comida-nome' }, el('span', {}, a.nome, el('small', {}, [a.marca, FONTE[a.fonte]].filter(Boolean).join(' · '))),
      el('span', { class: 'comida-kcal' }, el('b', {}, kcal(C.nutriDe(item).kcal || 0)), el('small', {}, quanto(item))));
    // industrializado que ainda não é "meu alimento": primeiro a ficha na tela, para comparar com o rótulo
    const novo = a.fonte === 'off' && a.codigo && !R.um(a.id);
    const mais = el('button', { type: 'button', class: 'btn-icone comida-mais', 'aria-label': novo ? `Ver ${a.nome}` : `Adicionar ${quanto(item)} de ${a.nome}` }, '+');
    abre.addEventListener('click', () => (novo ? abrirFicha(a, mais) : abrirQuantidade(a, ultimo)));
    mais.addEventListener('click', () => (novo ? abrirFicha(a, mais) : por(mais, [item], a)));
    return el('li', {}, abre, mais);
  }
  function linhaRefeicao(r) {
    const itens = atualizados(r.itens), abre = el('button', { type: 'button', class: 'comida-nome' }, el('span', {}, r.nome, el('small', {}, `Refeição salva · ${plural(itens.length, 'item', 'itens')}`)),
      el('span', { class: 'comida-kcal' }, el('b', {}, kcal(kcalDe(itens)))));
    const mais = el('button', { type: 'button', class: 'btn-icone comida-mais', 'aria-label': `Adicionar ${r.nome}` }, '+');
    abre.addEventListener('click', () => abrirRefeicao(r));
    mais.addEventListener('click', () => por(mais, itens));
    return el('li', {}, abre, mais);
  }
  /** Itens de uma refeição salva com os valores de hoje de cada alimento (a cópia só vale se o alimento sumiu). */
  const atualizados = (itens) => itens.map((i) => { const a = i.alimento && alimento(i.alimento); return a && C.ehNum(i.g) ? { ...i, nome: a.nome, marca: a.marca || '', fonte: a.fonte, base: a.base, por100: a.por100 } : i; });

  /** Só números na busca (digitados, ou postos pelo leitor): é um código de barras. */
  const ehCodigo = (txt) => /^\d[\d\s.-]{6,}$/.test(txt);
  const guardadoPor = (codigo) => (codigo && R.um('alimento:off-' + codigo)) || null;
  const rotuloOff = () => (ehCodigo($('#comida-busca').value.trim()) ? 'Procurar o código' : 'Buscar industrializados');

  function renderLista() {
    const txt = $('#comida-busca').value.trim(), buscando = C.semAcento(txt).length >= 2, usos = ultimoUso(), numeros = ehCodigo(txt);
    if (!$('#comida-off-buscar').disabled) $('#comida-off-buscar').textContent = rotuloOff();
    $('#comida-abas').hidden = buscando;
    $('#comida-off').hidden = !buscando;
    dlg.querySelectorAll('[data-aba]').forEach((b) => { const on = b.dataset.aba === UI.aba; b.classList.toggle('ativo', on); b.setAttribute('aria-pressed', String(on)); });
    let linhas = [], nota = '';
    if (buscando) {
      const quantas = new Map(); R.lista('diario').forEach((i) => quantas.set(i.alimento, (quantas.get(i.alimento) || 0) + 1));
      const indice = [...R.lista('alimento').filter((a) => a.por100), ...tabela].map((a) => C.indexar(a));
      const refs = C.buscar(refeicoesSalvas().map((r) => C.indexar(r)), txt), achados = numeros ? [guardadoPor(C.lerCodigo(txt).codigo)].filter(Boolean) : C.buscar(indice, txt, quantas);
      linhas = [...refs.map(linhaRefeicao), ...achados.map((a) => linhaAlimento(alimento(a.id) || a, usos.get(a.id)))];
      if (UI.off && UI.off.txt === txt && !(numeros && achados.length)) {
        const novos = UI.off.lista.filter((a) => !achados.some((b) => b.id === a.id));
        linhas.push(...novos.map((a) => linhaAlimento(R.um(a.id) || a, usos.get(a.id))));
        nota = UI.off.nota || (UI.off.erro ? `Não consegui buscar os industrializados: ${UI.off.erro}.` : novos.length ? '' : 'O Open Food Facts não trouxe nada com esse nome. Crie pelo rótulo.');
      }
      nota = nota || (numeros ? '' : erroTabela) || (linhas.length ? '' : numeros ? 'Código de barras: toque em Procurar o código.' : 'Nada com esse nome. Procure nos industrializados ou crie pelo rótulo.');
    } else if (UI.aba === 'recentes') {
      linhas = C.recentes(R.lista('diario'), UI.refeicao, hoje()).map((i) => linhaAlimento(alimentoDo(i), i));
      nota = linhas.length ? '' : 'O que você usar aparece aqui, com a última quantidade. Comece pela busca.';
    } else if (UI.aba === 'refeicoes') {
      linhas = refeicoesSalvas().map(linhaRefeicao);
      nota = linhas.length ? '' : 'Monte uma refeição no diário e use ⋯ → Salvar como refeição. Depois ela entra inteira com um toque.';
    } else {
      linhas = meusAlimentos().map((a) => linhaAlimento(a, usos.get(a.id)));
      nota = linhas.length ? '' : 'Os alimentos que você criar, e os industrializados que usar, ficam aqui.';
    }
    $('#comida-nota').textContent = nota;
    clearTimeout(UI.contar);                   // para o leitor de tela, quando a pessoa para de digitar
    UI.contar = setTimeout(() => { $('#comida-conta').textContent = buscando && linhas.length ? plural(linhas.length, 'resultado', 'resultados') : ''; }, 600);
    $('#comida-lista').replaceChildren(...linhas);
    $('#comida-pronto').hidden = !UI.postos;
    $('#comida-pronto').textContent = `Pronto (${UI.postos})`;
  }

  /** Grava no diário; um industrializado usado pela primeira vez vira também "meu alimento". */
  async function guardarItens(itens, refeicao, a, comMedida) {
    const novos = itens.map((i) => registro(i, UI.data, refeicao));
    if (a && a.fonte === 'off' && a.codigo && !R.um(a.id)) novos.push({ ...a, tipo: 'alimento', semente: `2000-01-0${comMedida ? 2 : 1}T00:00:00.000Z` });
    await R.salvar(...novos);
    UI.postos += itens.length;
  }
  async function por(botao, itens, a) {
    // aria-disabled em vez de disabled: o botão não perde o foco de quem usa o teclado
    if (botao.hasAttribute('aria-disabled')) return;
    botao.setAttribute('aria-disabled', 'true');
    try {
      await guardarItens(itens, UI.refeicao, a);
      botao.textContent = '✓';
      $('#comida-pronto').hidden = false; $('#comida-pronto').textContent = `Pronto (${UI.postos})`;
      A.toast(itens.length === 1 ? `${itens[0].nome}: ${quanto(itens[0])}.` : `${itens.length} itens em ${nomeRef(UI.refeicao)}.`);
      setTimeout(() => { botao.textContent = '+'; botao.removeAttribute('aria-disabled'); }, 900);
    } catch (e) { botao.removeAttribute('aria-disabled'); falhou(e); }
  }

  async function abrirFicha(a, botao) {
    const vez = (UI.vezOff += 1), ref = UI.refeicao, txt = $('#comida-busca').value;
    botao.disabled = true; botao.textContent = '…';
    const ficha = await C.fichaOff(a.codigo).catch(() => null);
    botao.disabled = false; botao.textContent = '+';
    if (vez === UI.vezOff && dlg.open && UI.passo === 'lista' && ref === UI.refeicao && txt === $('#comida-busca').value) {
      abrirQuantidade(ficha || a);
      if (!ficha) { $('#qtd-aviso').hidden = false; $('#qtd-aviso').textContent = 'Não consegui abrir a ficha atual: estes valores são da busca e podem estar errados. Compare com o rótulo antes de adicionar.'; }
    }
  }
  async function buscarOff() {
    const b = $('#comida-off-buscar'), txt = $('#comida-busca').value.trim();
    if (ehCodigo(txt)) { await buscarCodigo(b, txt); return; }
    const minha = UI.busca = {};               // a última busca iniciada é a dona do botão e do resultado
    b.disabled = true; b.textContent = 'Buscando…';
    let r;
    try { r = { txt, lista: await C.buscarOff(txt), erro: '' }; } catch (e) { r = { txt, lista: [], erro: e.message }; }
    if (UI.busca !== minha) return;
    b.disabled = false; b.textContent = rotuloOff();
    UI.off = r;
    if (dlg.open && UI.passo === 'lista') renderLista();
  }

  /** Código → alimento já guardado (sem pedir nada), ficha com calorias, ou o formulário do rótulo com o código anotado. */
  async function buscarCodigo(b, txt) {
    const { codigo, erro } = C.lerCodigo(txt), nota = (o) => { UI.off = { txt, lista: [], ...o }; renderLista(); };
    const minha = UI.busca = {};
    b.disabled = false; UI.off = null;         // solta o botão de uma busca por nome que ficou para trás, e esquece a falha anterior
    if (erro) { nota({ nota: erro }); return; }
    const abrir = (a) => abrirQuantidade(a, ultimoUso().get(a.id)), guardado = guardadoPor(codigo);
    if (guardado) { abrir(guardado); return; }
    const vez = (UI.vezOff += 1), ref = UI.refeicao;
    let a, falha = '';
    b.disabled = true; b.textContent = 'Procurando…';
    $('#comida-nota').textContent = `Procurando o código ${codigo}…`;
    try { a = await C.porCodigo(codigo); } catch (e) { falha = e.message; }
    if (UI.busca !== minha) return;
    b.disabled = false; b.textContent = rotuloOff();
    if (vez !== UI.vezOff || !dlg.open || UI.passo !== 'lista' || ref !== UI.refeicao || txt !== $('#comida-busca').value.trim()) return;
    if (falha) nota({ nota: `Não consegui procurar o código: ${falha}. Tente de novo ou crie pelo rótulo.` });
    else if (a.fonte === 'off') abrir(a);
    else abrirCriar(a, 'O Open Food Facts não tem a ficha completa deste código. Preencha pelo rótulo uma vez; na próxima, ele já aparece.');
  }

  // ------------------------------------------------------------------ refeição por texto ou foto
  /** O que está sendo conferido: fica até adicionar ou descartar, mesmo que a janela feche. */
  const vazia = () => ({ itens: [], textos: [], foto: null, url: '', preparando: null });
  UI.desc = vazia();
  const notaDesc = (txt) => { $('#desc-nota').textContent = txt; };
  const refeicaoDaHora = () => { const h = new Date().getHours(), s = h < 10 ? 'r1' : h < 15 ? 'r2' : h < 18 ? 'r4' : 'r3'; return nomes()[SLOTS.indexOf(s)] ? s : SLOTS.find((x, i) => nomes()[i]) || 'r1'; };

  async function abrirDescrever(slot) {
    const D = UI.desc;
    UI.vezOff += 1; UI.editando = null; UI.refeicao = slot;
    if (!D.itens.length) $('#desc-data').value = UI.data;
    passo('descrever', 'Descrever refeição');
    $('#comida-voltar').hidden = false;
    notaDesc('');
    renderDesc();
    abrirDlg(dlg);
    $(D.itens.length ? '#desc-confira' : '#desc-texto').focus();
    await carregarTabela();
  }
  function pararDescrever() {
    if (UI.pedido) UI.pedido.abort();
    UI.pedido = null;
    $('#desc-ok').textContent = UI.desc.itens.length ? 'Corrigir' : 'Montar a lista';
  }
  function limparDescrever() {
    if (UI.desc.url) URL.revokeObjectURL(UI.desc.url);
    UI.desc = vazia();
    $('#desc-texto').value = ''; $('#desc-erro').textContent = ''; $('#desc-data').value = UI.data;
  }
  function porFoto(foto) {
    const D = UI.desc;
    if (D.url) URL.revokeObjectURL(D.url);
    D.foto = foto; D.url = foto ? URL.createObjectURL(foto) : '';
    renderDesc();
  }
  /** A pessoa mexeu na lista: a correção que estava a caminho foi pedida com a lista de antes, e desfaria a mudança. */
  function mexeu() {
    if (UI.pedido) { pararDescrever(); notaDesc('Parei a correção: valem as suas mudanças.'); }
    $('#desc-erro').textContent = '';
  }
  async function escolherFoto(e) {
    const arquivo = e.target.files[0], D = UI.desc;
    e.target.value = '';
    if (!arquivo) return;
    if (UI.pedido) pararDescrever();
    notaDesc('Preparando a foto…');
    const minha = D.preparando = K.encolher(arquivo, 1024);          // pedirLista espera por ela
    let foto = null, erro = '';
    try { foto = await minha; } catch (x) { erro = x.message; }
    if (D.preparando !== minha) return;
    D.preparando = null;
    if (UI.desc !== D) return;
    if (erro && UI.pedido) pararDescrever();
    if (foto) porFoto(foto);
    if (!UI.pedido) notaDesc(erro || 'Se puder, escreva também o que não dá para ver: óleo, molho, recheio, o peso de algum item, o que sobrou no prato.');
  }

  /** Os alimentos da pessoa, com as medidas dela, e as refeições salvas, para o modelo escolher. */
  function listaParaIA(cru) {
    const usos = ultimoUso(R.lista('diario').filter((i) => !i.aprox)), naLista = new Set(UI.desc.itens.map((i) => i.a && i.a.id)), recentes = [...usos.keys()], ordem = (a) => { const i = recentes.indexOf(a.id); return i < 0 ? 1e6 : i; };
    const meus = new Map(meusAlimentos().filter((a) => a.por100).sort((a, b) => ordem(a) - ordem(b)).slice(0, 300).map((a) => [a.id, a]));
    for (const { a } of UI.desc.itens) if (a && a.id && !porId.has(a.id) && !meus.has(a.id)) meus.set(a.id, a);   // já apagado, mas vivo na refeição salva
    return C.listaIA({ usos, tabela: tabela.filter((a) => cru || naLista.has(a.id) || !C.vaiCru(a.nome)).map((a) => alimento(a.id)), meus: [...meus.values()],
      salvas: refeicoesSalvas().slice(0, 40).map((r) => ({ nome: r.nome, itens: atualizados(r.itens).map((item) => ({ item, a: item.por100 ? alimentoDo(item) : null })) })) });
  }
  const emBase64 = (blob) => new Promise((ok, ruim) => { const f = new FileReader(); f.onload = () => ok(String(f.result).split(',')[1]); f.onerror = () => ruim(new Error('Não consegui ler a foto.')); f.readAsDataURL(blob); });

  async function pedirLista() {
    if (UI.pedido) { pararDescrever(); notaDesc('Parei.'); return; }
    const D = UI.desc, texto = $('#desc-texto').value.trim(), corrigindo = D.itens.length > 0;
    if (!texto && !((D.foto || D.preparando) && !corrigindo)) { notaDesc(corrigindo ? 'Escreva o que mudar.' : 'Escreva o que você comeu ou use uma foto.'); $('#desc-texto').focus(); return; }
    const meu = UI.pedido = new AbortController(), aviso = (txt) => { if (UI.pedido === meu) { pararDescrever(); notaDesc(txt); } };
    $('#desc-ok').textContent = 'Parar'; notaDesc('Montando a lista…');
    let r = {}, L, prazo, erro = '', foto = '';
    const foraDoPedido = (i) => i.pronto && !C.idNoPedido(L.mapa, i);   // adição rápida cuja refeição salva foi apagada no meio: o modelo não tem como citar
    try {
      while (D.preparando && !corrigindo) await D.preparando.catch(() => {});   // escolherFoto termina antes daqui
      if (UI.pedido !== meu) return;
      await carregarTabela();
      if (!tabela.length) { aviso(erroTabela); return; }
      L = listaParaIA(C.falaCru([...D.textos, texto].join(' ')));
      const naMedida = (i) => { if (i.pronto) return { medida: 'porção', qtd: i.parte }; const [medida, n] = i.medida ? C.nomeIA(i.a.medidas, i.medida) : [i.a ? i.a.base : 'g', 1]; return { medida, qtd: i.qtd && C.arred(i.qtd * n, 3) }; };
      const atual = corrigindo ? D.itens.filter((i) => !foraDoPedido(i)).map((i) => ({ id: C.idNoPedido(L.mapa, i), dito: i.pronto ? i.pronto.nome : i.a ? i.a.nome : i.dito, ...naMedida(i), gramas: i.pronto ? 0 : i.g, origem: i.origem, refeicao: i.refeicao,
        ...(!i.pronto && i.a && i.a.fonte === 'ia' ? Object.fromEntries(PRINCIPAIS.map(([k]) => [k, i.a.por100[k]])) : {}) })) : [];
      foto = D.foto && !corrigindo ? await emBase64(D.foto) : '';
      if (UI.pedido !== meu) return;
      prazo = setTimeout(() => meu.abort(), 35000);
      const resp = await fetch(A.WORKER + '/comida', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: meu.signal,
        body: JSON.stringify({ texto, foto, atual, alimentos: L.alimentos, salvas: L.salvas, refeicoes: SLOTS.map((id, i) => ({ id, nome: nomes()[i] })).filter((x) => x.nome) }) });
      r = await resp.json().catch(() => ({}));
      if (!resp.ok || !Array.isArray(r.itens)) erro = `Não deu certo: ${r.erro || 'o servidor respondeu ' + resp.status}.`;
    } catch (x) {
      erro = meu.signal.aborted ? 'Demorou demais. Tente de novo.' : x instanceof TypeError ? 'Sem conexão. Tente de novo ou adicione pela busca.' : x.message;
    } finally { clearTimeout(prazo); }
    if (UI.pedido !== meu || UI.desc !== D) return;
    if (erro) { aviso(erro); return; }
    D.textos.push(texto);
    const ns = nomes(), ficam = D.itens.filter(foraDoPedido), velhos = D.itens.filter((i) => !ficam.includes(i)), padrao = (corrigindo && D.itens[0].refeicao) || UI.refeicao;
    const lidos = C.itensDaIA(r, L.mapa, [...D.textos, ...velhos.map((i) => i.g)].join(' '));
    const par = corrigindo ? C.casar(velhos, lidos, texto) : { itens: lidos, saiu: [] }, novos = par.itens;
    const saiu = corrigindo ? par.saiu.map((v) => (v.pronto ? v.pronto.nome : v.a ? v.a.nome : v.dito)) : C.faltouDaSalva(r, L.mapa);
    D.itens = [...novos, ...ficam.map((i) => ({ ...i, mudou: false }))].map((i) => ({ ...i, refeicao: ns[SLOTS.indexOf(i.refeicao)] ? i.refeicao : padrao, opcoes: opcoesPara(i) }));
    const atras = C.diaDaIA(r.dia, texto);
    if (atras !== null) $('#desc-data').value = C.isoDoDia(C.dia(hoje()) - atras);
    $('#desc-aviso').textContent = [
      r.dia === 'outro' && 'Você falou de outro dia, ou de mais de um: confira a data. A lista inteira vai para um dia só.',
      saiu.length && `${corrigindo ? 'Saiu da lista' : 'Da refeição salva, ficou de fora'}: ${saiu.join('; ')}.`,
      corrigindo && !saiu.length && !novos.some((i) => i.mudou) && atras === null && 'Nada mudou na lista. Diga de outro jeito ou ajuste direto na linha.',
      ficam.length && `${ficam.map((i) => i.pronto.nome).join('; ')}: adição rápida, ficou como estava. Se precisar, tire na linha.`,
      foto && 'Pela foto, a quantidade é um palpite: errar um terço é comum, e prato cheio costuma sair com menos do que tem. Óleo e molho não aparecem. Confira os gramas.',
    ].filter(Boolean).join(' ');
    $('#desc-texto').value = ''; $('#desc-erro').textContent = '';
    pararDescrever(); notaDesc('');
    renderDesc();
    $('#desc-confira').focus();
  }

  /** O escolhido e os parecidos com o que a pessoa disse. */
  function opcoesPara(i) {
    const indice = [...meusAlimentos().filter((a) => a.por100), ...tabela].map((a) => C.indexar(a)), usos = new Map();
    const achados = [i.dito, ...i.dito.split(' ').filter((w) => w.length > 3)].flatMap((q) => C.buscar(indice, q, usos, 12)).map((a) => alimento(a.id) || a);
    return [...new Map([i.a, ...achados].filter(Boolean).map((a) => [a.id, a])).values()].slice(0, 14);
  }
  const itemDesc = (i) => i.pronto || (i.a && i.g ? { ...itemDe(i.a, i.qtd, i.medida), ...(i.origem === 'estimada' ? { aprox: true } : {}) } : null);
  function somaDesc() {
    const { itens } = UI.desc, prontos = itens.map(itemDesc).filter(Boolean);
    $('#desc-adicionar').textContent = `Adicionar ${plural(itens.length, 'item', 'itens')} (${kcal(kcalDe(prontos))} kcal)`;
  }
  function linhaDesc(i) {
    const nome = i.a ? i.a.nome : i.dito, li = el('li', {}), valor = el('b', {});
    const refaz = (foco) => { mexeu(); const nova = linhaDesc(i); li.replaceWith(nova); somaDesc(); nova.querySelector(foco).focus(); };
    const tirar = el('button', { type: 'button', class: 'btn-icone', 'aria-label': `Tirar ${nome}` }, '×');
    tirar.addEventListener('click', () => {
      const n = UI.desc.itens.indexOf(i);
      UI.desc.itens.splice(n, 1);
      mexeu();
      if (!UI.desc.itens.length) { UI.desc.textos = []; $('#desc-data').value = UI.data; }   // a próxima lista não herda o dia desta
      renderDesc();
      const outros = document.querySelectorAll('#desc-itens .btn-icone');
      (outros[Math.min(n, outros.length - 1)] || $('#desc-texto')).focus();
    });
    if (i.pronto) { valor.textContent = kcal(C.nutriDe(i.pronto).kcal || 0) + ' kcal'; li.append(el('strong', {}, i.pronto.nome), tirar, el('span', {}, (i.parte !== 1 ? `${num(i.parte, 2)} × porção` : 'porção') + (i.mudou ? ' · mudou agora' : '')), valor); return li; }

    const qual = el('select', { 'aria-label': `Alimento para ${i.dito || nome}` }, ...(i.a ? [] : [el('option', { value: '' }, `${i.dito}: escolha o alimento`)]),
      ...i.opcoes.map((a) => el('option', { value: a.id || 'ia' }, [a.nome, a.marca || (a.fonte === 'ia' && 'estimativa')].filter(Boolean).join(' · '))));
    qual.value = i.a ? i.a.id || 'ia' : '';
    qual.addEventListener('change', () => {
      i.a = i.opcoes.find((a) => (a.id || 'ia') === qual.value) || null;
      const m = i.a && i.medida && C.acharMedida(i.a.medidas, i.medida.nome);   // a fatia de outro pão pesa outra coisa
      if (m) { i.qtd = i.qtd && C.arred(i.qtd * C.unidadesDe(i.medida.nome) / C.unidadesDe(m.nome), 3); i.medida = m; i.g = C.arred(i.qtd * m.g, 3); } else { i.medida = null; i.qtd = i.g; }
      refaz('select');
    });
    const n = el('input', { inputmode: 'decimal', autocomplete: 'off', 'aria-label': `Quantidade de ${nome}` }), medidas = (i.a && i.a.medidas) || [];
    n.value = paraCampo(i.qtd);
    const un = el('select', { 'aria-label': `Medida de ${nome}` }, el('option', { value: '' }, i.a && i.a.base === 'ml' ? 'ml' : 'g'), ...medidas.map((m, k) => el('option', { value: String(k) }, `${m.nome} (${num(m.g)} ${i.a.base})`)));
    un.value = i.medida ? String(medidas.findIndex((m) => m.nome === i.medida.nome)) : '';
    un.addEventListener('change', () => {              // muda a medida, não o que foi comido
      i.medida = un.value ? medidas[Number(un.value)] : null;
      if (i.g) i.qtd = i.medida ? C.arred(i.g / i.medida.g, 3) || 0.001 : i.g;
      else { i.qtd = i.medida ? 1 : null; i.g = i.medida ? i.medida.g : null; }
      refaz('.desc-qtd select');
    });
    const nota = el('small', {});
    const mostrar = () => {
      const item = itemDesc(i), partes = [i.a ? FONTE[i.a.fonte] : '', i.dito && C.semAcento(i.dito) !== C.semAcento(nome) ? `${UI.desc.textos.join('') ? 'você disse' : 'na foto'}: “${i.dito}”` : '', i.antes ? `na refeição salva, ${num(i.antes)} g` : i.origem === 'costume' ? 'quantidade de costume' : '', i.mudou ? 'mudou agora' : ''].filter(Boolean);
      valor.textContent = item ? kcal(C.nutriDe(item).kcal || 0) + ' kcal' : '–';
      nota.replaceChildren(partes.join(' · '), ...(i.origem === 'estimada' && i.g ? [partes.length ? ' · ' : '', el('b', {}, 'quantidade estimada, confira')] : []),
        ...(i.a && C.estranho(i.a.por100) ? [' · ', el('b', {}, 'calorias não batem com os macros')] : []));
    };
    n.addEventListener('input', () => {
      const q = C.lerNum(n.value);
      i.qtd = q || null; i.g = q ? C.arred(q * (i.medida ? i.medida.g : 1), 3) : null; i.origem = 'dita';
      mexeu();
      mostrar(); somaDesc();
    });
    li.append(qual, tirar, el('div', { class: 'desc-qtd' }, n, un), valor, nota);
    mostrar();
    return li;
  }
  function renderDesc() {
    const D = UI.desc, tem = D.itens.length > 0;
    $('#desc-lista').hidden = !tem;
    $('#desc-rotulo').textContent = tem ? 'Faltou ou sobrou algo?' : 'O que você comeu?';
    $('#desc-texto').placeholder = tem ? 'Ex.: o arroz foi 200 g, tira o tomate' : 'Ex.: 3 colheres de arroz, uma concha de feijão, um bife de patinho e salada de alface';
    if (!UI.pedido) $('#desc-ok').textContent = tem ? 'Corrigir' : 'Montar a lista';
    $('#desc-foto').hidden = tem; $('#desc-foto').textContent = D.foto ? 'Trocar a foto' : 'Usar uma foto';
    $('#desc-img').hidden = tem || !D.foto; $('#desc-sem-foto').hidden = tem || !D.foto;
    if (D.url) $('#desc-img').src = D.url; else $('#desc-img').removeAttribute('src');
    $('#desc-itens').replaceChildren(...SLOTS.filter((s) => D.itens.some((i) => i.refeicao === s)).map((s) => {
      const sel = el('select');
      opcoesRefeicao(sel, s);
      sel.addEventListener('change', () => { const para = sel.value; D.itens.forEach((i) => { if (i.refeicao === s) i.refeicao = para; }); mexeu(); renderDesc(); const f = document.querySelector(`#desc-itens [data-ref="${para}"] select`); if (f) f.focus(); });
      return el('div', { class: 'desc-ref', 'data-ref': s }, el('label', { class: 'campo' }, el('span', {}, 'Refeição'), sel), el('ul', {}, ...D.itens.filter((i) => i.refeicao === s).map(linhaDesc)));
    }));
    if (tem) somaDesc();
  }
  async function adicionarDesc() {
    const D = UI.desc, data = $('#desc-data').value, erro = $('#desc-erro'), ruim = D.itens.findIndex((i) => !itemDesc(i)), linha = document.querySelectorAll('#desc-itens li');
    const ordenados = SLOTS.flatMap((s) => D.itens.filter((i) => i.refeicao === s)), pos = ordenados.indexOf(D.itens[ruim]);
    erro.textContent = !/^\d{4}-\d{2}-\d{2}$/.test(data) ? 'Escolha o dia.' : ruim >= 0 ? (D.itens[ruim].a ? `Diga a quantidade de ${D.itens[ruim].a.nome}.` : `Escolha um alimento para “${D.itens[ruim].dito}” ou tire o item.`)
      : D.itens.some((i) => i.g > 20000) ? 'Uma quantidade passa de 20 kg. Confira o número e a medida.' : '';
    if (erro.textContent) { (pos >= 0 ? linha[pos].querySelector(D.itens[ruim].a ? 'input' : 'select') : $('#desc-data')).focus(); return; }
    pararDescrever();
    const refs = [...new Set(ordenados.map((i) => i.refeicao))];
    await R.salvar(...ordenados.map((i) => registro(itemDesc(i), data, i.refeicao)));
    limparDescrever();
    dlg.close();
    irPara(data);
    A.toast(`${plural(ordenados.length, 'item', 'itens')} em ${refs.map(nomeRef).join(' e ')}.`);
  }

  // ------------------------------------------------------------------ ler o código de barras
  const instalado = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ERROS_CAMERA = {
    negada: () => (instalado() ? 'O Body+ está sem acesso à câmera. Toque em Tentar de novo e em Permitir. Se a pergunta não aparecer, feche o app por completo e abra de novo.'
      : 'A câmera está bloqueada para este site. Libere nas permissões do site e tente de novo.') + ' Você também pode usar uma foto.',
    semCamera: () => 'Não encontrei uma câmera neste aparelho. Escolha uma foto ou digite o número.',
    ocupada: () => 'A câmera não respondeu. Feche outros apps que a usam e tente de novo.',
    semLeitor: () => 'O leitor não baixou. Confira a conexão e tente de novo, ou digite o número.',
    outro: () => 'Não consegui abrir a câmera. Use uma foto ou digite o número.',
  };
  const notaCodigo = (txt) => { $('#codigo-nota').textContent = txt; };
  function abrirCodigo() {
    $('#codigo-n').value = ''; $('#codigo-erro').textContent = '';
    passo('codigo', 'Ler código de barras');
    ligarCamera();
  }
  /** O que a tela mostra em cada estado da câmera (os de web/camera.js). */
  function estadoCamera(estado, detalhe) {
    const luz = $('#codigo-luz'), denovo = $('#codigo-denovo');
    clearTimeout(UI.demora);
    $('#codigo-palco').dataset.estado = estado;
    denovo.hidden = estado === 'pedindo' || estado === 'lendo' || detalhe === 'semCamera';
    denovo.textContent = estado === 'parada' ? 'Ligar a câmera de novo' : 'Tentar de novo';
    luz.hidden = estado !== 'lendo' || !detalhe;
    luz.setAttribute('aria-pressed', 'false');
    notaCodigo(detalhe === 'baixando' ? 'Preparando o leitor…' : estado === 'pedindo' ? 'Permita o uso da câmera. A imagem do código não sai do aparelho.'
      : estado === 'lendo' ? 'Aponte para o código de barras, a uns 25 cm. Se embaçar, afaste um pouco.'
      : estado === 'parada' ? 'A câmera foi pausada.' : ERROS_CAMERA[detalhe]());
    if (estado === 'lendo') UI.demora = setTimeout(() => notaCodigo('Ainda não consegui ler. Tente com mais luz, use uma foto ou digite o número.'), 10000);
  }
  const ligarCamera = () => { UI.fotoCodigo = null; K.abrir($('#codigo-palco'), acheiCodigo, estadoCamera); };   // uma foto ainda em leitura não vale mais
  const pausarCamera = () => { if (K.fechar()) estadoCamera('parada'); };
  /** O código vai para o campo de busca: se nada for achado, ele continua à vista e Criar alimento já o aproveita. */
  function acheiCodigo(codigo) {
    if (!dlg.open || UI.passo !== 'codigo') return;
    $('#comida-busca').value = codigo;
    voltarLista();
    buscarOff();
  }
  async function codigoDaFoto(e) {
    const arquivo = e.target.files[0];
    e.target.value = '';
    if (!arquivo) return;
    pausarCamera();
    UI.fotoCodigo = arquivo;
    let codigo = null, erro = 'Não achei o código nessa foto. Aproxime o código, evite reflexo e tente de novo.';
    notaCodigo('Lendo a foto…');
    try { codigo = await K.lerFoto(arquivo); } catch (x) { erro = x.message; }
    if (UI.fotoCodigo !== arquivo || !dlg.open || UI.passo !== 'codigo') return;
    if (codigo) acheiCodigo(codigo); else notaCodigo(erro);
  }
  function codigoDigitado() {
    const txt = $('#codigo-n').value.trim(), { erro } = C.lerCodigo(txt);
    $('#codigo-erro').textContent = erro || '';
    if (erro) $('#codigo-n').focus(); else acheiCodigo(txt);
  }

  const opcoesRefeicao = (sel, valor) => {
    const ns = nomes();
    sel.replaceChildren(...SLOTS.filter((s, i) => ns[i] || s === valor).map((s) => el('option', { value: s }, nomeRef(s))));
    sel.value = valor;
  };

  // ------------------------------------------------------------------ quantidade
  function abrirQuantidade(a, ultimo) {
    UI.alimento = a;
    const s = UI.editando ? { qtd: UI.editando.medida ? UI.editando.qtd : UI.editando.g, medida: UI.editando.medida ? { nome: UI.editando.medida } : null } : sugestao(a, ultimo);
    montarMedidas(s.medida ? s.medida.nome : '');
    $('#qtd-n').value = num(s.qtd, 3).replace(/\./g, '');
    $('#qtd-nova-nome').value = ''; $('#qtd-nova-g').value = '';
    $('#qtd-nova-base').textContent = a.base;
    $('#qtd-erro').textContent = '';
    $('#qtd-fonte').textContent = [a.marca, FONTE[a.fonte], a.codigo && 'código ' + a.codigo].filter(Boolean).join(' · ');
    opcoesRefeicao($('#qtd-refeicao'), UI.editando ? UI.editando.refeicao : UI.refeicao);
    $('#qtd-apagar').hidden = !UI.editando;
    $('#qtd-editar').hidden = !!UI.editando || !(a.codigo || R.um(a.id));
    $('#qtd-salvar').textContent = UI.editando ? 'Salvar' : 'Adicionar';
    const ruim = C.estranho(a.por100), off = a.fonte === 'off';
    $('#qtd-aviso').hidden = !ruim && !off;
    $('#qtd-aviso').textContent = ruim ? 'As calorias desta ficha não batem com os macros. Confira no rótulo.' : off ? 'Ficha preenchida por voluntários: na primeira vez, compare com o rótulo.' : '';
    passo('quantidade', a.nome);
    previa();
    abrirDlg(dlg);
    $('#qtd-n').focus(); $('#qtd-n').select();
  }
  function montarMedidas(escolhida) {
    const a = UI.alimento, sel = $('#qtd-medida');
    sel.replaceChildren(el('option', { value: '' }, a.base === 'ml' ? 'ml' : 'gramas'),
      ...(a.medidas || []).map((m, i) => el('option', { value: 'm' + i }, `${m.nome} (${num(m.g)} ${a.base})`)), el('option', { value: 'nova' }, 'Nova medida…'));
    const i = (a.medidas || []).findIndex((m) => m.nome === escolhida);
    sel.value = i >= 0 ? 'm' + i : '';
    $('#qtd-nova').hidden = true;
  }
  /** O que está no formulário: {qtd, medida} ou {erro, campo}. */
  function lerQuantidade() {
    const q = C.lerNum($('#qtd-n').value), v = $('#qtd-medida').value, a = UI.alimento;
    if (!q) return { erro: 'Digite uma quantidade maior que zero.', campo: '#qtd-n' };
    let medida = null;
    if (v === 'nova') {
      const nome = $('#qtd-nova-nome').value.trim().replace(/^1\s+/, ''), g = C.lerNum($('#qtd-nova-g').value);
      if (!nome) return { erro: 'Dê um nome para a medida.', campo: '#qtd-nova-nome' };
      if (!g) return { erro: `Diga quanto pesa 1 ${nome}, em ${a.base}.`, campo: '#qtd-nova-g' };
      medida = { nome, g, nova: true };
    } else if (v) medida = a.medidas[Number(v.slice(1))];
    if (q * (medida ? medida.g : 1) > 20000) return { erro: 'Essa quantidade passa de 20 kg. Confira o número e a medida.', campo: '#qtd-n' };
    return { qtd: q, medida };
  }
  function previa() {
    const l = lerQuantidade(), v = l.erro ? {} : C.nutriDe(itemDe(UI.alimento, l.qtd, l.medida));
    $('#qtd-previa').replaceChildren(...PRINCIPAIS.map(([k, nome, un]) => el('div', {}, el('dt', {}, nome), el('dd', {}, C.ehNum(v[k]) ? `${num(v[k], k === 'kcal' ? 0 : 1)} ${un}` : '–'))));
  }
  async function salvarQuantidade() {
    const l = lerQuantidade(), a = UI.alimento, erro = $('#qtd-erro');
    erro.textContent = l.erro || '';
    if (l.erro) { $(l.campo).focus(); return; }
    const botao = $('#qtd-salvar'), refeicao = $('#qtd-refeicao').value;
    botao.disabled = true;
    try {
      if (l.medida && l.medida.nova) await guardarMedida(a, { nome: l.medida.nome, g: l.medida.g });
      const item = itemDe(a, l.qtd, l.medida);
      if (UI.editando) {
        const { id } = UI.editando, atual = R.um(id);
        if (!atual) { A.toast('Este item foi apagado em outro aparelho.', 4000); dlg.close(); return; }
        const { aprox, ...velho } = atual;
        await R.salvar({ ...velho, ...item, refeicao });
        dlg.close();
        A.toast('Item atualizado.');
      } else {
        await guardarItens([item], refeicao, a, !!(l.medida && l.medida.nova));
        A.toast(`${a.nome}: ${quanto(item)} em ${nomeRef(refeicao)}.`);
        $('#comida-busca').value = '';
        UI.surdoAte = Date.now() + 400;
        voltarLista(); $('#comida-pronto').focus();
      }
    } catch (e) { falhou(e); } finally { botao.disabled = false; }
  }
  /** Medida nova: no alimento da pessoa vai junto dele; no da tabela, num registro à parte. */
  async function guardarMedida(a, m) {
    const junta = (lista) => [...(lista || []).filter((x) => x.nome !== m.nome), m], meu = R.um(a.id);
    if (meu) await R.salvar({ ...meu, medidas: junta(meu.medidas) });
    else if (/^(taco|usda):/.test(a.id)) await R.salvar({ id: `medidas:${a.id}:${C.semAcento(m.nome)}`, tipo: 'medidas', alimento: a.id, nome: m.nome, g: m.g });
    else UI.alimento.medidas = junta(a.medidas);   // industrializado ainda não guardado: vai com ele
  }

  async function abrirItem(id) {
    const vez = (UI.vezOff += 1);
    if ((R.um(id) || {}).por100) await carregarTabela();   // as medidas vêm da tabela
    if (vez !== UI.vezOff || location.hash !== '#nutricao' || document.querySelector('dialog[open]')) return;   // abriu outra coisa enquanto a tabela vinha
    const item = R.um(id);
    if (!item) return;
    UI.editando = item;
    UI.surdoAte = Date.now() + 400;            // o segundo toque de um toque duplo cairia em Tirar do diário
    if (!C.ehNum(item.g) || !item.por100) { abrirRapida(item); return; }
    // os valores são os da cópia do dia; do alimento atual vêm só as medidas
    const atual = alimento(item.alimento), medidas = [...((atual && atual.medidas) || [])];
    if (item.medida) {
      const g = item.g / item.qtd, i = medidas.findIndex((m) => m.nome === item.medida);
      if (i < 0) medidas.unshift({ nome: item.medida, g }); else medidas[i] = { nome: item.medida, g };
    }
    abrirQuantidade({ id: item.alimento, nome: item.nome, marca: item.marca, fonte: item.fonte, base: item.base || 'g', por100: item.por100, medidas });
  }
  async function tirarItem() {
    if (Date.now() < (UI.surdoAte || 0)) return;
    try { await R.apagar(UI.editando.id); dlg.close(); A.toast('Item tirado do diário.'); } catch (e) { falhou(e); }
  }

  // ------------------------------------------------------------------ adição rápida e criar alimento
  const montarCampos = (caixa, prefixo, lista) => $(caixa).replaceChildren(...lista.map(([k, nome, un]) => el('label', { class: 'campo' }, el('span', {}, nome),
    el('span', { class: 'com-sufixo' }, el('input', { id: prefixo + k, inputmode: 'decimal', autocomplete: 'off' }), el('i', {}, un)))));
  /** Lê os campos de nutrientes; vazio fica de fora. */
  function lerCampos(prefixo, lista) {
    const v = {};
    for (const [k, nome] of lista) {
      const c = campoNum('#' + prefixo + k);
      if (c.ruim) return { erro: `${nome}: digite um número, como 12,5.`, campo: '#' + prefixo + k };
      if (c.v !== null) v[k] = c.v;
    }
    if (!C.ehNum(v.kcal)) return { erro: 'As calorias são obrigatórias.', campo: '#' + prefixo + 'kcal' };
    return { v };
  }
  const paraCampo = (v) => (C.ehNum(v) ? num(v, 2).replace(/\./g, '') : '');

  function abrirRapida(item) {
    $('#rapida-nome').value = item ? item.nome : '';
    PRINCIPAIS.forEach(([k]) => { $('#rapida-' + k).value = item ? paraCampo((item.nutri || {})[k]) : ''; });
    opcoesRefeicao($('#rapida-refeicao'), item ? item.refeicao : UI.refeicao);
    $('#rapida-erro').textContent = '';
    $('#rapida-apagar').hidden = !item;
    $('#rapida-salvar').textContent = item ? 'Salvar' : 'Adicionar';
    passo('rapida', item ? 'Editar item' : 'Adição rápida');
    abrirDlg(dlg);
    $(item ? '#rapida-kcal' : '#rapida-nome').focus();
  }
  async function salvarRapida() {
    const l = lerCampos('rapida-', PRINCIPAIS), erro = $('#rapida-erro');
    erro.textContent = l.erro || '';
    if (l.erro) { $(l.campo).focus(); return; }
    const refeicao = $('#rapida-refeicao').value, nome = $('#rapida-nome').value.trim() || 'Adição rápida';
    try {
      if (UI.editando) {
        const atual = R.um(UI.editando.id);
        if (!atual) { A.toast('Este item foi apagado em outro aparelho.', 4000); dlg.close(); return; }
        await R.salvar({ ...atual, nome, refeicao, nutri: { ...atual.nutri, ...Object.fromEntries(PRINCIPAIS.map(([k]) => [k, l.v[k]])) } });
        dlg.close();
        A.toast('Item atualizado.');
      } else {
        await guardarItens([{ nome, nutri: l.v }], refeicao);
        A.toast(`${nome}: ${kcal(l.v.kcal)} kcal em ${nomeRef(refeicao)}.`);
        UI.surdoAte = Date.now() + 400;
        voltarLista(); $('#comida-pronto').focus();
      }
    } catch (e) { falhou(e); }
  }

  // ------------------------------------------------------------------ foto do rótulo
  /** Desiste da foto em leitura: trocou de tela, ou começou a digitar os valores. */
  function pararFoto() {
    if (UI.foto) UI.foto.abort();
    UI.foto = null;
    $('#criar-foto').disabled = false; $('#criar-foto').textContent = 'Preencher com uma foto da tabela';
  }
  const marcarDuvidas = (ks) => C.NUTRIENTES.forEach(([k]) => $('#criar-' + k).closest('.campo').classList.toggle('duvida', ks.includes(k)));
  /** A foto reduzida vai para o Worker, que pergunta ao Gemini e confere as contas. Nada é salvo aqui: a pessoa confere os campos. */
  async function lerRotulo(e) {
    const arquivo = e.target.files[0], nota = (txt) => { $('#criar-foto-nota').textContent = txt; };
    e.target.value = '';
    if (!arquivo) return;
    pararFoto();
    const minha = UI.foto = new AbortController();
    $('#criar-foto').disabled = true; $('#criar-foto').textContent = 'Lendo a foto…';
    nota('Costuma levar alguns segundos.');
    let r = {}, erro = '', prazo;
    try {
      const foto = await K.encolher(arquivo);
      if (UI.foto !== minha) return;
      prazo = setTimeout(() => minha.abort(), 35000);
      const resp = await fetch(A.WORKER + '/rotulo', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: foto, signal: minha.signal });
      r = await resp.json().catch(() => ({}));
      if (!resp.ok || !r.alimento) erro = `Não deu para usar a foto: ${r.erro || 'o servidor respondeu ' + resp.status}.`;
    } catch (x) {
      erro = minha.signal.aborted ? 'A leitura demorou demais. Tente de novo ou digite os valores.' : x instanceof TypeError ? 'Sem conexão para ler a foto. Digite os valores ou tente de novo.' : x.message;
    } finally { clearTimeout(prazo); }
    if (UI.foto !== minha) return;
    pararFoto();
    if (erro) { nota(erro); return; }
    const a = r.alimento, duvidas = r.duvidas || [];
    if (!$('#criar-nome').value.trim()) $('#criar-nome').value = a.nome || '';
    if (!$('#criar-marca').value.trim()) $('#criar-marca').value = a.marca || '';
    $('#criar-porcao').value = paraCampo(a.porcao);
    $('#criar-base').value = a.base === 'ml' ? 'ml' : 'g';
    $('#criar-medida').value = a.medida || '';
    // a porção pode ser outra: manter o número antigo erraria a conta. Esvazia, e diz
    const sairam = C.NUTRIENTES.filter(([k]) => $('#criar-' + k).value.trim() && !C.ehNum(a.valores[k])).map(([, nome]) => nome.toLowerCase());
    C.NUTRIENTES.forEach(([k]) => { $('#criar-' + k).value = paraCampo(a.valores[k]); });
    marcarDuvidas(duvidas);
    $('#criar-erro').textContent = '';
    nota(['Confira cada número com o rótulo antes de salvar.', duvidas.length ? 'Comece pelos marcados com "confira".' : '', ...(r.avisos || []),
      sairam.length ? `Ficaram vazios, porque não vieram da foto: ${sairam.join(', ')}.` : ''].filter(Boolean).join(' '));
  }

  /** Editar um alimento guardado, ou criar: do zero ou a partir de `a`, que ainda não foi guardado (ficha ou rascunho de um código). */
  function abrirCriar(a, aviso) {
    const existe = !!a && !!R.um(a.id);
    UI.criando = a || null;
    $('#criar-aviso').textContent = [aviso, a && a.codigo ? `Código ${a.codigo}.` : ''].filter(Boolean).join(' ');
    const busca = $('#comida-busca').value.trim();
    $('#criar-nome').value = a ? a.nome : ehCodigo(busca) ? '' : busca;   // código recusado não é nome
    $('#criar-marca').value = a ? a.marca || '' : '';
    $('#criar-porcao').value = '100';
    $('#criar-base').value = a ? a.base : 'g';
    $('#criar-medida').value = '';
    C.NUTRIENTES.forEach(([k]) => { $('#criar-' + k).value = a ? paraCampo(a.por100[k]) : ''; });
    $('#criar-erro').textContent = '';
    $('#criar-foto-nota').textContent = '';
    marcarDuvidas([]);
    $('#criar-apagar').hidden = !existe;
    passo('criar', existe ? 'Editar alimento' : 'Criar alimento');
    $('#criar-nome').focus();
  }
  async function salvarCriar() {
    const erro = $('#criar-erro'), nome = $('#criar-nome').value.trim(), porcao = C.lerNum($('#criar-porcao').value), l = lerCampos('criar-', C.NUTRIENTES), base = $('#criar-base').value;
    const macros = l.v ? MACROS.reduce((s, k) => s + (l.v[k] || 0), 0) : 0;
    const ruim = !nome ? ['Dê um nome ao alimento.', '#criar-nome'] : !porcao ? ['Diga de quantos gramas ou ml são os valores.', '#criar-porcao'] : l.erro ? [l.erro, l.campo]
      : base === 'g' && macros > porcao * 1.03 ? [`Os macros somam ${num(macros)} g numa porção de ${num(porcao)} g. Confira a porção.`, '#criar-porcao']
      : l.v.kcal * 100 / porcao > 930 ? ['Nenhum alimento passa de 900 kcal por 100. Confira a porção e as calorias.', '#criar-kcal'] : null;
    erro.textContent = ruim ? ruim[0] : '';
    if (ruim) { $(ruim[1]).focus(); return; }
    const antes = UI.criando && R.um(UI.criando.id), de = antes || UI.criando || {}, por100 = C.por100DoRotulo(l.v, porcao);
    if (C.estranho(por100) && !confirm(`Os macros somam ${kcal(C.kcalDosMacros(l.v))} kcal, e você digitou ${kcal(l.v.kcal)}. Salvar assim mesmo?`)) return;
    // "2 fatias" numa porção de 50 g → medida "fatia" de 25 g não dá para adivinhar no plural: guarda como está escrito
    // a do rótulo vem primeiro, para ser a sugerida; sem nome, corrige a "porção" que a ficha trazia
    const velhas = de.medidas || [], m = $('#criar-medida').value.trim().replace(/^1\s+/, '') || (de.codigo && porcao !== 100 && velhas.some((x) => x.nome === 'porção') ? 'porção' : '');
    const medidas = m ? [{ nome: m, g: porcao }, ...velhas.filter((x) => x.nome !== m)] : velhas;
    const a = { ...de, id: de.id || 'alimento:' + A.novoId(), tipo: 'alimento', nome, marca: $('#criar-marca').value.trim(), fonte: 'meu', base, por100, medidas };
    try {
      await R.salvar(a);
      A.toast(antes ? 'Alimento atualizado. Os dias que já passaram não mudam.' : 'Alimento criado.', 4000);
      abrirQuantidade(a, ultimoUso().get(a.id));
    } catch (e) { falhou(e); }
  }
  async function apagarAlimento() {
    if (!confirm(`Apagar "${UI.criando.nome}" dos seus alimentos? O que já está no diário continua.`)) return;
    try { await R.apagar(UI.criando.id); A.toast('Alimento apagado.'); voltarLista(); } catch (e) { falhou(e); }
  }

  // ------------------------------------------------------------------ refeições salvas e copiar
  function abrirRefeicao(r) {
    UI.salva = r;
    const itens = atualizados(r.itens);
    $('#refeicao-itens').replaceChildren(...itens.map((i) => el('li', { class: 'comida-fixa' }, el('span', {}, i.nome, el('small', {}, quanto(i))), el('b', {}, kcal(C.nutriDe(i).kcal || 0)))));
    $('#refeicao-adicionar').textContent = `Adicionar (${kcal(kcalDe(itens))} kcal)`;
    passo('refeicao', r.nome);
  }
  function abrirGuardar(slot) {
    UI.refeicao = slot;
    const itens = doDia(UI.data).filter((i) => i.refeicao === slot);
    $('#guardar-dica').textContent = `${plural(itens.length, 'item', 'itens')}, ${kcal(kcalDe(itens))} kcal. Depois ela entra inteira com um toque.`;
    $('#guardar-nome').value = ''; $('#guardar-erro').textContent = '';
    abrirDlg($('#guardar-refeicao'));
  }
  async function guardarRefeicao() {
    const nome = $('#guardar-nome').value.trim(), itens = doDia(UI.data).filter((i) => i.refeicao === UI.refeicao);
    $('#guardar-erro').textContent = !nome ? 'Dê um nome à refeição.' : '';
    if (!nome || !itens.length) { $('#guardar-nome').focus(); return; }
    const ja = R.lista('refeicao').find((r) => C.semAcento(r.nome) === C.semAcento(nome));
    if (ja && !confirm(`Já existe "${ja.nome}". Trocar pelos itens de agora?`)) return;
    try {
      await R.salvar({ id: ja ? ja.id : 'refeicao:' + A.novoId(), tipo: 'refeicao', nome, itens: itens.map(({ id, tipo, data, refeicao, criado, alterado, ...i }) => i) });
      $('#guardar-refeicao').close();
      A.toast(`"${nome}" salva. Ela aparece em Adicionar → Refeições.`, 4000);
    } catch (e) { falhou(e); }
  }
  function abrirCopiar(slot) {
    UI.refeicao = slot;
    $('#copiar-titulo').textContent = 'Copiar para ' + nomeRef(slot);
    $('#copiar-data').value = C.isoDoDia(C.dia(UI.data) - 1);
    opcoesRefeicao($('#copiar-refeicao'), slot);
    previaCopia();
    abrirDlg($('#copiar'));
  }
  const paraCopiar = () => doDia($('#copiar-data').value).filter((i) => i.refeicao === $('#copiar-refeicao').value);
  function previaCopia() {
    const itens = paraCopiar();
    $('#copiar-previa').textContent = itens.length ? `${plural(itens.length, 'item', 'itens')}, ${kcal(kcalDe(itens))} kcal: ${itens.map((i) => i.nome).join('; ')}.` : 'Nada registrado nessa refeição, nesse dia.';
    $('#copiar-ok').disabled = !itens.length;
  }
  async function copiar() {
    const itens = paraCopiar();
    if (!itens.length) return;
    try {
      await R.salvar(...itens.map((i) => registro(i, UI.data, UI.refeicao)));
      $('#copiar').close();
      A.toast(`${plural(itens.length, 'item copiado', 'itens copiados')} para ${nomeRef(UI.refeicao)}.`);
    } catch (e) { falhou(e); }
  }

  // ------------------------------------------------------------------ metas
  const METAS = ['kcal', ...MACROS];
  /** Os quatro campos num texto só, no formato em que a janela os escreve: "160.5" e "160,50" são o mesmo número. */
  const textoMetas = () => METAS.map((k) => { const c = campoNum('#meta-' + k); return c.ruim ? c.txt : c.v ? paraCampo(c.v) : ''; }).join('|');
  const parteTreino = () => ($('#meta-treino').checked ? Number($('#meta-parte').value) : 0);
  /**
   * Ligar "acompanhar o treino" tira da meta a média dos treinos, que passa a entrar só no dia em que há treino: a semana soma o mesmo.
   * Desligar devolve. A proteína fica; muda o carboidrato, e a gordura só quando ele acabaria.
   * A meta guarda a média usada (`media`) e os números de antes (`antes`): quando a pessoa desligar, o plano pode já ser outro.
   * Se a base saiu da calculadora (`calculada`), nada foi tirado dela: vale sempre a média de agora.
   */
  function trocarParte() {
    const parte = parteTreino(), antes = UI.parte, eram = campoNum('#meta-kcal').v || 0, igual = !!UI.antesDoTreino && textoMetas() === UI.antesDoTreino.depois;
    if (!antes && textoMetas() !== UI.desligou) UI.calculada = false;   // desligou e escreveu outra meta: ela já não é a da calculadora
    const media = UI.mediaTreino || (!UI.calculada && (antes || igual) ? UI.mediaUsada : 0);   // o plano acabou: só serve para desfazer o que ela tirou
    UI.parte = parte;
    // sem edição no meio, a conta parte sempre dos números de antes de ligar: ir e voltar não perde nada no arredondamento
    if (!igual) UI.antesDoTreino = antes || UI.calculada ? null : { valores: Object.fromEntries(METAS.map((k) => [k, $('#meta-' + k).value])) };
    const o = UI.antesDoTreino;
    if (o) METAS.forEach((k) => { $('#meta-' + k).value = o.valores[k]; });
    const muda = (o ? 0 : Math.round((UI.calculada ? media : UI.mediaUsada) * antes)) - Math.round(media * parte), v = campoNum('#meta-kcal').v, c = campoNum('#meta-carbo').v, g = campoNum('#meta-gordura').v;
    let daGordura = 0;
    if (muda && v) {
      $('#meta-kcal').value = paraCampo(Math.max(0, Math.round(v + muda)));
      const novo = c ? Math.max(Math.min(c, 50), Math.round(c + muda / 4)) : 0;   // com pouco carboidrato, para em 50 g e o resto sai da gordura
      if (c) $('#meta-carbo').value = paraCampo(novo);
      daGordura = c && g ? Math.round(((c - novo) * 4 + muda) / -9) : 0;
      if (daGordura > 0) $('#meta-gordura').value = paraCampo(Math.max(Math.min(g, 30), Math.round(g - daGordura)));
    }
    if (o) o.depois = textoMetas();
    if (parte) UI.mediaUsada = media;
    const foi = (campoNum('#meta-kcal').v || 0) - eram;
    UI.nota = { campos: textoMetas(), texto: parte && !antes && foi < 0 ? `Tirei ${kcal(-foi)} kcal da meta de cima: é o que os seus treinos somam por dia, em média, e agora entra só quando você treina. A semana soma o mesmo.${daGordura > 0 ? ' Parte saiu da gordura, para não acabar com o carboidrato.' : ''}`
      : parte && antes && foi ? `Refiz a meta de cima para essa parte, com a média dos seus treinos: ${kcal(media)} kcal por dia.`
        : !parte && foi > 0 ? `Devolvi ${kcal(foi)} kcal, o que os treinos somavam por dia, em média. A meta de cima volta a ser a mesma todos os dias.`
          : !parte && !o && v ? 'A meta de cima é a do dia sem treino. Para incluir os treinos, calcule de novo aqui embaixo.' : '' };
    if (!parte) { UI.desligou = textoMetas(); if (foi > 0) UI.calculada = false; }   // os treinos voltaram para dentro: é uma meta comum
    $('#calc-resultado').hidden = true;        // cita o número antigo
    if (!antes !== !parte) { UI.dia[antes ? 'rotina' : 'atividade'] = $('#calc-atividade').value; opcoesAtividade(); }
    somaMetas();
  }
  function opcoesAtividade() {
    const com = parteTreino() > 0;
    $('#calc-atividade-nome').replaceChildren(com ? 'Seu dia ' : 'Atividade ', el('small', {}, com ? '(fora dos treinos)' : '(contando os treinos)'));
    $('#calc-atividade').replaceChildren(...(com ? C.ROTINAS : C.ATIVIDADES).map(([v, nome]) => el('option', { value: v }, nome)));
    $('#calc-atividade').value = com ? UI.dia.rotina : UI.dia.atividade;
  }
  function previaTreino(v) {
    const parte = parteTreino(), media = UI.mediaTreino, tirou = Math.round(media * parte);
    $('#meta-kcal-nome').textContent = parte ? 'Calorias sem treino' : 'Calorias por dia';
    $('#meta-treino-mais').hidden = !parte;
    $('#meta-treino-nota').textContent = UI.nota && UI.nota.texto && UI.nota.campos === textoMetas() ? UI.nota.texto
      : !parte ? 'A meta sobe no dia de treino e desce no de descanso, pelo seu plano. No computador, com a extensão do Body+, o botão “Buscar treinos no Garmin” troca o previsto pelo gasto real.'
      : !media && A.exemplo() ? 'Os treinos que estão na página são só um exemplo e não entram na meta. Monte ou importe o seu plano em Treinos.'
      : !media ? 'Não achei treinos com data no plano desta semana em diante. A meta só muda quando houver um. Se a meta de cima já contava os treinos, calcule de novo aqui embaixo.'
        : `Seus treinos dão, em média, ${kcal(tirou)} kcal por dia, somadas só no dia em que acontecem.`;
    if (G.semPeso() && parte) $('#meta-treino-nota').textContent += ' Sem pesagem registrada, estimo o gasto para 70 kg.';
    $('#meta-semana').replaceChildren(...(parte ? Array.from({ length: 7 }, (_, i) => C.isoDoDia(C.dia(hoje()) + i)).map((d) => {
      const x = G.doDia(d).kcal, nome = DIAS[new Date(C.dia(d) * 864e5).getUTCDay()];
      return el('li', { class: [x ? 'com-treino' : '', d === hoje() ? 'e-hoje' : ''].join(' ').trim() || false }, el('span', { 'aria-hidden': 'true' }, nome.slice(0, 3)), el('span', { class: 'sr' }, nome + (x ? ', com treino: ' : ': ')), el('b', {}, v.kcal ? kcal(v.kcal + Math.round(x * parte)) : '–'));
    }) : []));
  }
  function abrirMetas() {
    const m = metaBase(hoje()) || {}, corpo = R.um('corpo') || {}, pesos = R.lista('peso').sort((a, b) => (a.data < b.data ? -1 : 1));
    UI.corpo = null;
    METAS.forEach((k) => { $('#meta-' + k).value = paraCampo(m[k]); });
    UI.metasAntes = { texto: textoMetas(), nomes: nomes(), parte: m.treino || 0, media: m.media || 0, calculada: !!m.calculada };
    $('#meta-treino').checked = !!m.treino; $('#meta-parte').value = String(m.treino || 1);
    UI.parte = parteTreino(); UI.mediaTreino = G.media(); UI.mediaUsada = m.media || 0; UI.calculada = !!m.calculada; UI.nota = null; UI.antesDoTreino = m.treino && m.antes ? { ...m.antes } : null;
    UI.dia = { atividade: corpo.atividade || 'moderado', rotina: corpo.rotina || 'sentado' };
    $('#calc-sexo').value = corpo.sexo || ''; $('#calc-nascimento').value = corpo.nascimento || ''; $('#calc-altura').value = paraCampo(corpo.altura);
    opcoesAtividade(); $('#calc-ritmo').value = String(corpo.ritmo || 0);
    const tend = pesos.length && window.BodyPeso ? window.BodyPeso.tendencia(pesos).pop().tend : 0;
    $('#calc-kg').value = tend ? num(tend, 1) : '';
    $('#calc-erro').textContent = $('#metas-erro').textContent = ''; $('#calc-resultado').hidden = true;
    $('#calculo').open = !m.kcal;
    nomes().forEach((n, i) => { $('#nome-r' + (i + 1)).value = n; });
    somaMetas();
    abrirDlg($('#metas'));
  }
  function somaMetas() {
    const v = Object.fromEntries(METAS.map((k) => [k, campoNum('#meta-' + k).v])), soma = C.kcalDosMacros(v), algum = MACROS.some((k) => v[k]);
    MACROS.forEach((k) => { $(`#meta-${k}-pct`).textContent = v.kcal && v[k] ? `(${num(v[k] * (k === 'gordura' ? 9 : 4) / v.kcal * 100, 0)}%)` : ''; });
    $('#meta-soma').textContent = !algum ? 'Os macros são opcionais.' : `Os macros somam ${kcal(soma)} kcal` + (v.kcal && Math.abs(soma - v.kcal) > v.kcal * 0.05 ? `, ${kcal(Math.abs(soma - v.kcal))} ${soma > v.kcal ? 'acima' : 'abaixo'} da meta.` : '.');
    const sexo = $('#calc-sexo').value, piso = sexo ? C.PISO[sexo] : C.PISO.f, baixo = v.kcal && v.kcal < piso;
    $('#meta-piso').hidden = !baixo;
    $('#meta-piso').textContent = baixo ? `Abaixo de ${kcal(piso)} kcal por dia é difícil comer tudo de que o corpo precisa. Vale combinar com nutricionista ou médico.` : '';
    previaTreino(v);
  }
  function lerCorpo() {
    const sexo = $('#calc-sexo').value, nascimento = $('#calc-nascimento').value, altura = C.lerNum($('#calc-altura').value), kg = C.lerNum($('#calc-kg').value);
    const anos = /^\d{4}-\d{2}-\d{2}$/.test(nascimento) ? C.idade(nascimento, hoje()) : -1;
    const erro = !sexo ? ['Escolha o sexo usado na fórmula.', '#calc-sexo'] : anos < 0 || anos > 110 ? ['Confira a data de nascimento.', '#calc-nascimento']
      : anos < 18 ? ['Este cálculo é só para adultos. Para menores de 18, a meta precisa vir de um profissional.', '#calc-nascimento']
      : !altura || altura < 120 || altura > 230 ? ['Digite a altura em centímetros, como 170.', '#calc-altura'] : !kg || kg < 30 || kg > 300 ? ['Digite o peso em quilos, como 72,5.', '#calc-kg'] : null;
    return erro ? { erro } : { sexo, nascimento, altura, kg, atividade: $('#calc-atividade').value, ritmo: Number($('#calc-ritmo').value) };
  }
  function calcular() {
    const c = lerCorpo(), saida = $('#calc-resultado');
    UI.corpo = null;
    $('#calc-erro').textContent = c.erro ? c.erro[0] : '';
    saida.hidden = !!c.erro;
    if (c.erro) { $(c.erro[1]).focus(); return; }
    const parte = parteTreino(), extra = parte ? UI.mediaTreino * (1 - parte) : 0;   // a parte do treino que não entra no dia dele fica na meta de base
    const r = C.calcularMeta({ ...c, extra }, hoje());
    if (r.imc < 18.5 && c.ritmo < 0) {
      $('#calc-erro').textContent = 'Com essa altura e esse peso, você já está abaixo da faixa considerada saudável. Não calculo meta para emagrecer; fale com um profissional.';
      saida.hidden = true;
      return;
    }
    METAS.forEach((k) => { $('#meta-' + k).value = String(r[k]); });
    UI.corpo = c;
    UI.nota = null; UI.antesDoTreino = null;   // os números agora vêm da conta, não da média tirada
    UI.calculada = parte > 0;
    if (parte) UI.mediaUsada = UI.mediaTreino;
    UI.dia[parte ? 'rotina' : 'atividade'] = c.atividade;
    const semana = Math.abs(r.ritmoReal) < 0.03 ? 'manter o peso' : `${r.ritmoReal < 0 ? 'perder' : 'ganhar'} cerca de ${num(Math.abs(r.ritmoReal), 2)} kg por semana no começo`;
    saida.textContent = `Gasto estimado${extra ? ', com a parte dos treinos que não entra no dia' : parte ? ', sem os treinos' : ''}: ${kcal(r.gasto)} kcal por dia. Com ${kcal(r.kcal)}, a conta é ${semana}.` + (r.noPiso ? ` O ritmo pedido daria ${kcal(r.pedida)} kcal; parei no mínimo de ${kcal(C.PISO[c.sexo])}.` : '')
      + (r.rapido ? ' Esse ritmo passa de 1% do seu peso por semana: rápido demais para preservar músculo.' : '');
    somaMetas();
    saida.focus();                             // e não um campo: no celular o teclado cobriria o resultado
  }
  async function salvarMetas() {
    const erro = $('#metas-erro'), v = {}, novos = [];
    erro.textContent = '';
    for (const k of METAS) {
      const c = campoNum('#meta-' + k);
      if (c.ruim) { erro.textContent = 'Use só números nas metas, como 2000.'; $('#meta-' + k).focus(); return; }
      if (c.v) v[k] = c.v;
    }
    if (!v.kcal && MACROS.some((k) => v[k])) { erro.textContent = 'Defina também as calorias.'; $('#meta-kcal').focus(); return; }
    if (v.kcal && (v.kcal < 500 || v.kcal > 10000)) { erro.textContent = 'A meta de calorias precisa ficar entre 500 e 10.000.'; $('#meta-kcal').focus(); return; }
    // só o que a pessoa mexeu nesta janela: a meta ou os nomes podem ter mudado em outro aparelho enquanto ela estava aberta
    const antes = metaBase(hoje()) || {}, atuais = nomes(), parte = v.kcal ? parteTreino() : 0;
    if (parteTreino() && !v.kcal) { erro.textContent = 'Para acompanhar o treino, defina as calorias do dia sem treino.'; $('#meta-kcal').focus(); return; }
    const media = parte ? UI.mediaUsada : 0, mexeu = textoMetas() !== UI.metasAntes.texto || parte !== UI.metasAntes.parte || (parte && (media !== UI.metasAntes.media || UI.calculada !== UI.metasAntes.calculada));
    if (mexeu && ((antes.treino || 0) !== parte || (antes.media || 0) !== media || (parte && !!antes.calculada !== UI.calculada) || METAS.some((k) => (antes[k] || 0) !== (v[k] || 0)))) novos.push({ id: 'meta:' + hoje(), tipo: 'meta', desde: hoje(), ...v, ...(parte ? { treino: parte, media, ...(UI.calculada ? { calculada: true } : {}), ...(UI.antesDoTreino && UI.antesDoTreino.depois === textoMetas() ? { antes: UI.antesDoTreino } : {}) } : {}) });
    const ns = SLOTS.map((s, i) => { const n = $('#nome-' + s).value.trim(); return n === UI.metasAntes.nomes[i] ? atuais[i] : n; });
    if (!ns.some(Boolean)) { erro.textContent = 'Deixe pelo menos uma refeição com nome.'; $('#nome-r1').closest('details').open = true; $('#nome-r1').focus(); return; }
    if (ns.some((n, i) => n !== atuais[i])) novos.push({ id: 'refeicoes', tipo: 'refeicoes', nomes: ns });
    if (UI.corpo) {
      const { kg, atividade, ...corpo } = UI.corpo;
      novos.push({ id: 'corpo', tipo: 'corpo', ...corpo, ...UI.dia });
    }
    try {
      if (novos.length) await R.salvar(...novos);
      UI.corpo = null;
      $('#metas').close();
      A.toast(novos.length ? 'Salvo.' : 'Nada mudou.');
    } catch (e) { falhou(e); }
  }

  // ------------------------------------------------------------------ eventos
  montarCampos('#rapida-campos', 'rapida-', PRINCIPAIS);
  montarCampos('#criar-campos', 'criar-', C.NUTRIENTES);
  $('#nomes-refeicoes').replaceChildren(...SLOTS.map((s, i) => el('label', { class: 'campo' }, el('span', {}, `${i + 1}ª refeição`), el('input', { id: 'nome-' + s, maxlength: 30, autocomplete: 'off' }))));
  $('#calc-nota').textContent = 'Estimativa pela fórmula de Mifflin-St Jeor, para adultos. Não serve na gravidez, na amamentação nem para quem tem ou teve transtorno alimentar: nesses casos, fale com um profissional. Confira em 3 ou 4 semanas com a tendência do peso.';

  /** Envio de formulário: um de cada vez, para o toque duplo não gravar em dobro. */
  const umaVez = (fn) => { let on = false; return async (ev) => { ev.preventDefault(); if (on) return; on = true; try { await fn(ev); } finally { on = false; } }; };
  $('#nutri-antes').addEventListener('click', () => irPara(C.isoDoDia(C.dia(UI.data) - 1)));
  $('#nutri-depois').addEventListener('click', () => irPara(C.isoDoDia(C.dia(UI.data) + 1)));
  $('#nutri-hoje').addEventListener('click', () => irPara(hoje()));
  $('#nutri-data').addEventListener('change', (e) => { if (e.target.value) irPara(e.target.value); else e.target.value = UI.data; });
  $('#nutri-data').addEventListener('click', (e) => { try { e.target.showPicker(); } catch (x) { /* o navegador abre do jeito dele */ } });
  $('#nutri-metas').addEventListener('click', abrirMetas);
  $('#nutri-refeicoes').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    UI.volta = { item: b.dataset.item, slot: b.dataset.adicionar || b.dataset.copiar || b.dataset.guardar || (R.um(b.dataset.item) || {}).refeicao };
    const menu = b.closest('.menu');
    if (menu) menu.open = false;
    if (b.dataset.item) abrirItem(b.dataset.item);
    else if (b.dataset.adicionar) abrirAdicionar(b.dataset.adicionar);
    else if (b.dataset.copiar) abrirCopiar(b.dataset.copiar);
    else if (b.dataset.guardar) abrirGuardar(b.dataset.guardar);
  });
  document.addEventListener('click', (e) => document.querySelectorAll('#nutri-refeicoes .menu[open]').forEach((m) => { if (!m.contains(e.target)) m.open = false; }));

  // o segundo toque de um toque duplo em Adicionar cairia no + que aparece no mesmo lugar
  $('#comida-lista').addEventListener('click', (e) => { if (Date.now() < (UI.surdoAte || 0)) e.stopPropagation(); }, true);
  // ao fechar, o botão de origem pode ter sido refeito: devolve o foco para ele
  for (const d of [dlg, $('#copiar'), $('#guardar-refeicao')]) {
    d.addEventListener('close', () => {
      const e = document.activeElement, v = UI.volta || {};
      if (e && e !== document.body && !e.closest('dialog')) return;
      const alvo = (v.item && document.querySelector(`[data-item="${CSS.escape(v.item)}"]`)) || (v.slot && document.querySelector(`[data-adicionar="${v.slot}"]`));
      if (alvo) alvo.focus({ preventScroll: true });
    });
  }
  document.addEventListener('close', () => { if (UI.seguirHoje && UI.data !== hoje()) render(); }, true);
  $('#comida-busca').addEventListener('input', renderLista);
  $('#comida-busca').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (ehCodigo(e.target.value.trim()) && !$('#comida-off-buscar').disabled) buscarOff();
  });
  $('#comida-abas').addEventListener('click', (e) => { const b = e.target.closest('[data-aba]'); if (b) { UI.aba = b.dataset.aba; renderLista(); } });
  $('#comida-off-buscar').addEventListener('click', buscarOff);
  $('#comida-voltar').addEventListener('click', voltarLista);
  $('#comida-rapida').addEventListener('click', () => abrirRapida());
  $('#comida-criar').addEventListener('click', () => {
    const txt = $('#comida-busca').value.trim(), { codigo } = ehCodigo(txt) ? C.lerCodigo(txt) : {};
    if (codigo) abrirCriar(guardadoPor(codigo) || C.rascunhoOff(codigo)); else abrirCriar();
  });
  $('#comida-codigo').addEventListener('click', abrirCodigo);
  $('#comida-descrever').addEventListener('click', () => {
    if (!UI.desc.itens.length && !ehCodigo($('#comida-busca').value.trim())) $('#desc-texto').value = $('#desc-texto').value || $('#comida-busca').value;   // já tinha escrito a refeição na busca
    abrirDescrever(UI.refeicao);
  });
  $('#nutri-descrever').addEventListener('click', () => { UI.volta = {}; abrirDescrever(refeicaoDaHora()); });
  $('#desc-form').addEventListener('submit', (e) => { e.preventDefault(); pedirLista(); });
  $('#desc-foto').addEventListener('click', () => $('#desc-arquivo').click());
  $('#desc-arquivo').addEventListener('change', escolherFoto);
  $('#desc-data').addEventListener('change', () => { $('#desc-erro').textContent = ''; });
  $('#desc-sem-foto').addEventListener('click', () => { if (UI.pedido) pararDescrever(); UI.desc.preparando = null; porFoto(null); notaDesc(''); $('#desc-foto').focus(); });
  $('#desc-descartar').addEventListener('click', () => { pararDescrever(); limparDescrever(); renderDesc(); notaDesc(''); $('#desc-texto').focus(); });
  $('#desc-adicionar').addEventListener('click', umaVez(() => adicionarDesc().catch(falhou)));
  $('#codigo-denovo').addEventListener('click', () => { $('#comida-titulo').focus(); ligarCamera(); });
  $('#codigo-luz').addEventListener('click', async (e) => {
    const b = e.currentTarget, ligar = b.getAttribute('aria-pressed') !== 'true';
    if (await K.ajustar({ torch: ligar })) b.setAttribute('aria-pressed', String(ligar));
  });
  $('#codigo-foto').addEventListener('click', () => { pausarCamera(); $('#codigo-arquivo').click(); });   // a câmera do aparelho pode precisar da mesma lente
  $('#codigo-arquivo').addEventListener('change', codigoDaFoto);
  $('#codigo-form').addEventListener('submit', (e) => { e.preventDefault(); codigoDigitado(); });
  $('#codigo-n').addEventListener('input', () => { $('#codigo-erro').textContent = ''; });
  dlg.addEventListener('close', () => { K.fechar(); clearTimeout(UI.demora); pararFoto(); pararDescrever(); });
  addEventListener('pagehide', pausarCamera);
  $('#comida-pronto').addEventListener('click', () => dlg.close());
  $('#qtd-form').addEventListener('submit', umaVez(salvarQuantidade));
  $('#qtd-form').addEventListener('input', () => { $('#qtd-erro').textContent = ''; previa(); });
  $('#qtd-medida').addEventListener('change', (e) => {
    $('#qtd-nova').hidden = e.target.value !== 'nova';
    // de "150 gramas" para "unidade", o 150 não faz sentido: volta para 1
    const q = C.lerNum($('#qtd-n').value);
    if (e.target.value && q > 20) $('#qtd-n').value = '1';
    if (e.target.value === 'nova') $('#qtd-nova-nome').focus();
    previa();
  });
  $('#qtd-editar').addEventListener('click', () => abrirCriar(R.um(UI.alimento.id) || UI.alimento));
  $('#qtd-apagar').addEventListener('click', tirarItem);
  $('#rapida-form').addEventListener('submit', umaVez(salvarRapida));
  $('#rapida-apagar').addEventListener('click', tirarItem);
  $('#criar-form').addEventListener('submit', umaVez(salvarCriar));
  $('#criar-foto').addEventListener('click', () => $('#criar-arquivo').click());
  $('#criar-arquivo').addEventListener('change', lerRotulo);
  $('#criar-form').addEventListener('input', (e) => {
    if (e.target.matches('#criar-nome, #criar-marca, #criar-arquivo')) return;
    const campo = e.target.closest('.duvida');
    if (campo) campo.classList.remove('duvida');
    if (UI.foto) { pararFoto(); $('#criar-foto-nota').textContent = 'Parei de ler a foto: valem os números que você digitar.'; }
  });
  $('#criar-apagar').addEventListener('click', apagarAlimento);
  $('#refeicao-adicionar').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      const itens = atualizados(UI.salva.itens);
      await guardarItens(itens, UI.refeicao);
      A.toast(`${UI.salva.nome} em ${nomeRef(UI.refeicao)}.`);
      dlg.close();
    } catch (x) { falhou(x); } finally { e.target.disabled = false; }
  });
  $('#refeicao-apagar').addEventListener('click', async () => {
    if (!confirm(`Apagar a refeição salva "${UI.salva.nome}"? O que já está no diário continua.`)) return;
    try { await R.apagar(UI.salva.id); A.toast('Refeição apagada.'); UI.aba = 'refeicoes'; voltarLista(); } catch (e) { falhou(e); }
  });
  $('#copiar-form').addEventListener('submit', umaVez(copiar));
  $('#copiar-form').addEventListener('input', previaCopia);
  $('#guardar-form').addEventListener('submit', umaVez(guardarRefeicao));
  document.querySelectorAll('[data-cancelar]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  $('#metas-form').addEventListener('submit', umaVez(salvarMetas));
  // os dois mudam a conta inteira: `change`, e não `input`, para não rodar duas vezes no mesmo toque
  $('#metas-form').addEventListener('input', (e) => { if (e.target.id !== 'meta-treino' && e.target.id !== 'meta-parte') somaMetas(); });
  $('#meta-treino').addEventListener('change', trocarParte);
  $('#meta-parte').addEventListener('change', trocarParte);
  $('#nutri-garmin').addEventListener('click', () => G.buscar());
  $('#calc-ok').addEventListener('click', calcular);
  // Enter dentro do cálculo calcula; sem isto ele salvaria as metas
  $('#calculo').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); calcular(); } });

  // espera a nuvem trazer o plano e os registros de outro aparelho: o que for guardado aqui não muda mais
  let demoraCongelar = 0;
  const congelar = () => { clearTimeout(demoraCongelar); demoraCongelar = setTimeout(() => G.congelar(metaBase).catch((e) => console.error('Body+ treino:', e)), 10000); };
  document.addEventListener('bodyplus:registros', () => { medidasPor = null; render(); });
  document.addEventListener('bodyplus:gasto', () => render());   // o plano mudou
  document.addEventListener('bodyplus:garmin', renderTreino);    // a leitura do Garmin andou: o resto da tela é o mesmo
  document.addEventListener('bodyplus:nuvem', () => congelar());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { render(); congelar(); } else pausarCamera(); });
  R.pronto.then(() => { render(); congelar(); $('#nutri-sem-guardar').hidden = R.guardando(); });
})();
