/**
 * Body+ · alimentos
 * =================
 * As contas do diário de nutrição e de onde vêm os alimentos: a TACO (data/alimentos.json), os da
 * pessoa (registros "alimento") e o Open Food Facts, só quando ela pede.
 *
 * Um alimento é {id, nome, marca, fonte: taco|usda|off|meu, base: 'g'|'ml', por100: {kcal, proteina, …}, medidas: [{nome, g}]}.
 * Nutriente desconhecido não entra em por100: nunca vira zero, e o total avisa que está incompleto.
 */
(function (raiz) {
  'use strict';

  /** [campo, nome, unidade, casas] */
  const NUTRIENTES = [
    ['kcal', 'Calorias', 'kcal', 0], ['proteina', 'Proteínas', 'g', 1], ['carbo', 'Carboidratos', 'g', 1], ['gordura', 'Gorduras', 'g', 1],
    ['saturada', 'Gorduras saturadas', 'g', 1], ['fibra', 'Fibras', 'g', 1], ['acucar', 'Açúcares', 'g', 1], ['sodio', 'Sódio', 'mg', 0],
    ['colesterol', 'Colesterol', 'mg', 0], ['potassio', 'Potássio', 'mg', 0], ['calcio', 'Cálcio', 'mg', 0], ['ferro', 'Ferro', 'mg', 1],
  ];
  const CAMPOS = NUTRIENTES.map((n) => n[0]);
  const MAX_QTD = 100000;

  const dia = (iso) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5);
  const isoDoDia = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
  const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const arred = (v, casas = 2) => Math.round((v + Number.EPSILON) * 10 ** casas) / 10 ** casas;
  const ehNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

  /** "1,5", "1.5", "1.200" (mil e duzentos), "1/2" → número; vazio, negativo ou texto → null. */
  function lerNum(v) {
    let s = String(v === null || v === undefined ? '' : v).trim();
    const f = s.match(/^(\d+)\s*\/\s*(\d+)$/);
    if (f) return +f[2] ? +f[1] / +f[2] : null;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return null;
    const n = Number(s);
    return n <= MAX_QTD ? n : null;
  }

  // ---------------------------------------------------------------------
  // Contas
  // ---------------------------------------------------------------------
  /** Valores por 100 → valores de `g` gramas (ou ml). */
  function porGramas(por100, g) {
    const out = {};
    for (const k of CAMPOS) if (ehNum(por100[k])) out[k] = por100[k] * g / 100;
    return out;
  }
  /** Um item do diário guarda a cópia por 100 g e a quantidade; a adição rápida guarda os valores prontos. */
  const nutriDe = (item) => (ehNum(item.g) && item.por100 ? porGramas(item.por100, item.g) : item.nutri || {});

  /** Soma por nutriente: {v, faltam}. `faltam` = itens que não dizem esse valor (o total é "pelo menos"). */
  function somar(itens) {
    const out = Object.fromEntries(CAMPOS.map((k) => [k, { v: 0, faltam: 0 }]));
    for (const item of itens) {
      const n = nutriDe(item);
      for (const k of CAMPOS) if (ehNum(n[k])) out[k].v += n[k]; else out[k].faltam += 1;
    }
    return out;
  }
  const kcalDosMacros = (m) => 4 * (m.proteina || 0) + 4 * (m.carbo || 0) + 9 * (m.gordura || 0);

  /** Valores do rótulo (por porção de `porcao` g) → por 100. */
  function por100DoRotulo(valores, porcao) {
    const out = {};
    for (const k of CAMPOS) if (ehNum(valores[k])) out[k] = arred(valores[k] * 100 / porcao);
    return out;
  }

  /** A meta que vale numa data: a última definida até ela. Uma meta sem calorias marca o dia em que a pessoa parou de ter meta. */
  function metaDoDia(metas, data) {
    const m = metas.filter((x) => x.desde <= data).sort((a, b) => (a.desde < b.desde ? 1 : -1))[0];
    return m && m.kcal ? m : null;
  }

  // ---------------------------------------------------------------------
  // Metas calculadas
  // ---------------------------------------------------------------------
  const KCAL_POR_KG = 7700;
  const PISO = { m: 1500, f: 1200 };
  const ATIVIDADES = [
    ['sedentario', 'Quase sem exercício', 1.2], ['leve', 'Leve: 1 a 3 treinos por semana', 1.375],
    ['moderado', 'Moderada: 3 a 5 treinos por semana', 1.55], ['intenso', 'Intensa: 6 a 7 treinos por semana', 1.725],
  ];
  /** Para a meta que acompanha o treino: o dia fora dos treinos, porque eles entram à parte. */
  const ROTINAS = [
    ['sentado', 'Sentado quase o dia todo', 1.25], ['em-pe', 'Boa parte do dia em pé', 1.4],
    ['andando', 'Andando quase o dia todo', 1.6], ['pesado', 'Trabalho físico pesado', 1.8],
  ];
  const idade = (nascimento, hoje) => +hoje.slice(0, 4) - +nascimento.slice(0, 4) - (hoje.slice(5) < nascimento.slice(5) ? 1 : 0);

  /** Gasto por Mifflin-St Jeor × atividade, menos o déficit do ritmo (kg por semana; negativo = perder). `extra`: treino por dia que não entra em outro lugar. */
  function calcularMeta({ sexo, nascimento, altura, kg, atividade, ritmo, extra = 0 }, hoje) {
    const anos = idade(nascimento, hoje), fator = [...ATIVIDADES, ...ROTINAS].find((a) => a[0] === atividade)[2];
    const repouso = 10 * kg + 6.25 * altura - 5 * anos + (sexo === 'm' ? 5 : -161), gasto = repouso * fator + extra;
    const pedida = gasto + ritmo * KCAL_POR_KG / 7, piso = PISO[sexo], kcal = Math.round(Math.max(pedida, piso) / 10) * 10;
    const proteina = Math.round(Math.min(1.8 * kg, kcal * 0.35 / 4)), gordura = Math.round(kcal * 0.27 / 9);
    const imc = kg / (altura / 100) ** 2;
    return { anos, imc, rapido: (gasto - kcal) * 7 / KCAL_POR_KG > kg * 0.0101, repouso: Math.round(repouso), gasto: Math.round(gasto), kcal, noPiso: pedida < piso, pedida: Math.round(pedida),
      proteina, gordura, carbo: Math.round((kcal - 4 * proteina - 9 * gordura) / 4), ritmoReal: (kcal - gasto) * 7 / KCAL_POR_KG };
  }

  // ---------------------------------------------------------------------
  // Busca e recentes
  // ---------------------------------------------------------------------
  /** Como a pessoa escreve → como a TACO escreve. */
  const SINONIMOS = { mussarela: 'mozarela', mucarela: 'mozarela', muzarela: 'mozarela', aipim: 'mandioca', macaxeira: 'mandioca', bergamota: 'mexerica',
    jerimum: 'abobora', mandioquinha: 'baroa', bife: 'bovina',
    bolacha: 'biscoito', cachaca: 'aguardente', branco: 'tipo', para: 'brasil', preto: 'infusao', carne: 'porco' };
  /** "bananas", "pães", "moída" → o começo comum ao singular e ao masculino. */
  const raizDe = (w) => (w.length < 4 ? w : w.replace(/[oa]es$/, 'ao').replace(/(.{2}[rz])es$/, '$1').replace(/eses$/, 'es').replace(/eis$/, 'el').replace(/(.{3})ns$/, '$1').replace(/^(.{2,})ais$/, '$1al').replace(/s$/, '').replace(/([ai]d)[ao]$/, '$1'));
  const LIGACOES = new Set(['de', 'do', 'da', 'com', 'e', 'em', 'a', 'o', 'ao']);
  const palavras = (s) => semAcento(s).replace(/contraf/g, 'contra f').split(/[^a-z0-9%]+/).filter(Boolean);
  const indexar = (a) => ({ a, p: palavras(`${a.nome} ${a.marca || ''}`) });

  /** Todas as palavras digitadas precisam começar alguma palavra do alimento, em qualquer ordem. */
  function buscar(indice, texto, usos = new Map(), limite = 40) {
    const q = palavras(texto).filter((w, i, l) => !LIGACOES.has(w) || l.length === 1).map((w) => [w, raizDe(w)]);
    if (!q.length) return [];
    const achados = [];
    for (const { a, p } of indice) {
      let pontos = 0;
      const todas = q.every(([w, r], i) => {   // primeiro como foi digitado; só depois pela raiz e pelo sinônimo
        let onde = p.findIndex((x) => x.startsWith(w));
        if (onde < 0) onde = p.findIndex((x) => x.startsWith(r));
        if (onde < 0 && SINONIMOS[r]) onde = p.indexOf(SINONIMOS[r]);
        if (onde < 0) return false;
        pontos += (onde === 0 ? 4 : 1) + (p[onde] === w || p[onde] === r ? 2 : 0) - i * 0.1;
        return true;
      });
      if (todas) achados.push([pontos + Math.min(6, 2 * (usos.get(a.id) || 0)) + (a.fonte === 'meu' ? 3 : 0) + (p.includes('inteiro') ? 1 : 0) + (a.medidas && a.medidas.length ? 1 : 0) - p.length * 0.15, a]);
    }
    return achados.sort((x, y) => y[0] - x[0] || x[1].nome.localeCompare(y[1].nome, 'pt-BR')).slice(0, limite).map((x) => x[1]);
  }

  /** De qual alimento é o item (a adição rápida não tem alimento, então não volta nos recentes). */
  const chaveDe = (item) => item.alimento || '';
  /** Usados nos últimos 90 dias, os desta refeição e os mais repetidos primeiro. Devolve o último item de cada um. */
  function recentes(diario, refeicao, hoje, limite = 40) {
    const m = new Map(), ate = dia(hoje);
    for (const item of diario) {
      const k = chaveDe(item), faz = ate - dia(item.data);
      if (!k || faz > 90) continue;
      const r = m.get(k) || { item, pontos: 0 };
      if (item.data > r.item.data || (item.data === r.item.data && (item.criado || '') > (r.item.criado || ''))) r.item = item;
      r.pontos += (item.refeicao === refeicao ? 3 : 1) * Math.exp(-Math.max(0, faz) / 21);
      m.set(k, r);
    }
    return [...m.values()].sort((a, b) => b.pontos - a.pontos).slice(0, limite).map((r) => r.item);
  }

  // ---------------------------------------------------------------------
  // Tabela e Open Food Facts
  // ---------------------------------------------------------------------
  /** data/alimentos.json → lista de alimentos. */
  function expandir(t) {
    const taco = t.taco.map(([id, nome, ...v]) => ({
      id: 'taco:' + id, nome, marca: '', fonte: 'taco', base: 'g',
      por100: Object.fromEntries(t.campos.map((c, i) => [c, v[i]]).filter(([, x]) => x !== null)),
      medidas: (t.medidas[id] || []).map(([m, g]) => ({ nome: m, g })),
    }));
    return [...taco, ...t.extras.map((e) => ({ marca: '', base: 'g', medidas: [], ...e }))];
  }

  const texto = (v, max) => String(Array.isArray(v) ? v[0] || '' : v || '').replace(/^[a-z]{2}:/, '').replace(/\s+/g, ' ').trim().slice(0, max);
  /** Só palavras (a busca de lá entende operadores) e só produtos vendidos no Brasil. */
  const consultaOff = (txt) => `${semAcento(txt).split(/[^a-z0-9]+/).filter((w) => w && !['and', 'or', 'not'].includes(w)).join(' ')} countries:"en:brazil"`;
  const marcaOff = (p) => texto(p.brands, 60).split(',')[0].replace(/-/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());
  /** Sem ficha que sirva: o começo de um alimento da pessoa, com o id que a ficha teria (quem decide a origem é `fonte`). */
  const rascunhoOff = (codigo, p) => ({ id: 'alimento:off-' + codigo, nome: p ? texto(p.product_name_pt || p.product_name, 90) : '', marca: p ? marcaOff(p) : '', fonte: 'meu', codigo, base: 'g', por100: {}, medidas: [] });
  /** Produto do Open Food Facts → alimento, ou null se faltam as calorias ou os números não fazem sentido. */
  function doOff(p) {
    const n = (p && p.nutriments) || {}, codigo = String((p && p.code) || '');
    const g = (k) => (ehNum(n[k + '_100g']) ? n[k + '_100g'] : null), mg = (k) => (g(k) === null ? null : g(k) * 1000);
    const nome = texto(p && (p.product_name_pt || p.product_name), 90);
    if (!nome || !/^\d{4,14}$/.test(codigo)) return null;
    const bruto = { kcal: ehNum(n['energy-kcal_100g']) ? n['energy-kcal_100g'] : ehNum(n['energy-kj_100g']) ? n['energy-kj_100g'] / 4.184 : null,
      proteina: g('proteins'), carbo: g('carbohydrates'), gordura: g('fat'), saturada: g('saturated-fat'), fibra: g('fiber'), acucar: g('sugars'),
      sodio: mg('sodium'), colesterol: mg('cholesterol'), potassio: mg('potassium'), calcio: mg('calcium'), ferro: mg('iron') };
    if (bruto.kcal === null || bruto.kcal > 950 || ['proteina', 'carbo', 'gordura'].some((k) => bruto[k] > 101)) return null;
    if (bruto.sodio >= 25000 && bruto.kcal > 50) bruto.sodio = null;   // miligramas digitados no campo de gramas
    const por100 = Object.fromEntries(Object.entries(bruto).filter(([, v]) => v !== null).map(([k, v]) => [k, arred(v)]));
    const porcao = Number(p.serving_quantity);
    const base = p.nutrition_data_per === '100ml' || p.serving_quantity_unit === 'ml' ? 'ml' : 'g';
    return { id: 'alimento:off-' + codigo, nome, marca: marcaOff(p), fonte: 'off', codigo, base, por100,
      medidas: porcao > 0 && porcao <= 2000 && (p.serving_quantity_unit || base) === base ? [{ nome: 'porção', g: arred(porcao, 1) }] : [] };
  }
  /** Dígito verificador GS1. */
  const digito = (s) => (10 - [...s].reverse().reduce((t, d, i) => t + d * (i % 2 ? 1 : 3), 0) % 10) % 10;
  /** Código lido ou digitado, do jeito que o Open Food Facts guarda (o id depende disso): {codigo} ou {erro}. */
  function lerCodigo(txt) {
    let s = String(txt || '').replace(/[\s.-]/g, '');
    if (!/^(\d{8}|\d{12,14})$/.test(s) || digito(s.slice(0, -1)) !== +s.slice(-1)) return { erro: 'Código incompleto ou com número trocado. Confira os números embaixo das barras.' };
    if (/^[1-8]\d{13}$/.test(s)) s = s.slice(1, 13) + digito(s.slice(1, 13));   // caixa fechada → o produto de dentro
    s = s.replace(/^0+/, '');
    s = s.padStart(s.length <= 8 ? 8 : 13, '0');
    if (/^(2\d|02)\d{11}$/.test(s)) return { erro: 'Etiqueta da própria loja: esse número não identifica o produto fora dela. Procure pelo nome ou crie o alimento.' };
    return s.length > 13 ? { erro: 'Este código não é de um produto. Procure pelo nome.' } : { codigo: s };
  }
  /** Os macros explicam as calorias? Ficha da comunidade com erro de digitação costuma falhar aqui. */
  function estranho(por100) {
    if (!['proteina', 'carbo', 'gordura'].every((k) => ehNum(por100[k]))) return false;
    const m = kcalDosMacros(por100);
    return Math.abs(m - por100.kcal) > Math.max(40, 0.3 * Math.max(m, por100.kcal));
  }

  const CONTAS = { NUTRIENTES, CAMPOS, ATIVIDADES, ROTINAS, PISO, dia, isoDoDia, semAcento, arred, ehNum, lerNum, porGramas, nutriDe, somar, kcalDosMacros, por100DoRotulo,
    metaDoDia, idade, calcularMeta, indexar, buscar, chaveDe, recentes, expandir, consultaOff, doOff, rascunhoOff, lerCodigo, estranho };
  if (typeof module !== 'undefined' && module.exports) { module.exports = CONTAS; return; }

  // ---------------------------------------------------------------------
  // Navegador
  // ---------------------------------------------------------------------
  let tabela = null;
  const CAMPOS_OFF = 'code,product_name,product_name_pt,brands,nutriments,nutrition_data_per,serving_quantity,serving_quantity_unit';
  async function pedirOff(url, ms) {
    let r;
    try { r = await fetch(url, { signal: AbortSignal.timeout(ms), credentials: 'omit', referrerPolicy: 'no-referrer' }); }
    catch (e) { throw new Error('sem resposta do Open Food Facts'); }
    if (r.status === 429) throw new Error('muitas buscas seguidas, espere um minuto');
    if (r.status === 404) { const j = await r.json().catch(() => null); if (j && j.status === 0) return j; }   // "não existe" é resposta, não falha
    if (r.status === 503) throw new Error('o Open Food Facts está sobrecarregado, tente daqui a pouco');
    if (!r.ok) throw new Error('o Open Food Facts respondeu ' + r.status);
    const j = await r.json().catch(() => null);
    if (!j) throw new Error('o Open Food Facts deu uma resposta estranha');
    return j;
  }
  Object.assign(CONTAS, {
    /** A tabela, carregada na primeira vez que alguém precisa. Falhou (sem rede)? A próxima chamada tenta de novo. */
    tabela() {
      tabela = tabela || fetch('data/alimentos.json').then((r) => { if (!r.ok) throw new Error('erro ' + r.status); return r.json(); }).then(expandir);
      tabela.catch(() => { tabela = null; });
      return tabela;
    },
    /** Produtos do Open Food Facts. Só roda quando a pessoa toca no botão: o texto digitado vai para lá. */
    async buscarOff(txt) {
      const q = new URLSearchParams({ q: consultaOff(txt), langs: 'pt', page_size: '24', boost_phrase: 'true',
        fields: CAMPOS_OFF });
      return ((await pedirOff('https://search.openfoodfacts.org/search?' + q, 12000)).hits || []).map(doOff).filter(Boolean);
    },
    /** Pelo código: a ficha, ou um rascunho (fonte 'meu', sem valores) se ela não existe ou não tem calorias. Lança se não deu para saber. */
    async porCodigo(codigo) {
      const { product: p, status } = await pedirOff(`https://world.openfoodfacts.org/api/v2/product/${codigo}?fields=${CAMPOS_OFF}`, 10000);
      if (!p && status !== 0) throw new Error('o Open Food Facts deu uma resposta estranha');
      return doOff(p) || rascunhoOff(codigo, p);
    },
    /** A ficha atual de um produto: a busca às vezes traz valores antigos. */
    async fichaOff(codigo) {
      return doOff((await pedirOff(`https://world.openfoodfacts.org/api/v2/product/${codigo}?fields=${CAMPOS_OFF}`, 10000)).product);
    },
  });
  raiz.BodyAlimentos = CONTAS;
})(typeof window !== 'undefined' ? window : globalThis);
