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

  // ---------------------------------------------------------------------
  // Refeição por texto ou foto (worker/comida.js escolhe na lista; as contas ficam aqui)
  // ---------------------------------------------------------------------
  const celula = (s) => String(s || '').replace(/[|\s]+/g, ' ').trim();
  /**
   * O que vai para o modelo: linhas "id|nome|medidas|costume", com ids curtos, e o mapa para voltar deles.
   * `usos` = último item de cada alimento; `salvas` = [{nome, itens: [{item, a}]}].
   */
  function listaIA({ tabela, meus, salvas, usos }) {
    const mapa = new Map();
    const linha = (id, a) => {
      mapa.set(id, { a });
      const u = usos.get(a.id), medidas = (a.medidas || []).map((m) => { const [nome, n] = nomeIA(a.medidas, m); return `${nome}=${arred(m.g / n, 1)} ${a.base}`; }).join('; ');
      const [un, vezes] = u && u.medida ? nomeIA(a.medidas, { nome: u.medida }) : [];
      const costume = !u || !ehNum(u.g) ? '' : `costume ${un ? `${arred(u.qtd * vezes)} ${un} = ` : ''}${arred(u.g, 1)} ${a.base}`;
      return [id, celula(a.nome) + (a.marca ? `, ${celula(a.marca)}` : ''), medidas, costume].join('|').replace(/\|+$/, '');
    };
    let extra = 0;
    const alimentos = [...meus.map((a, i) => linha('m' + (i + 1), a)), ...tabela.map((a) => linha(a.id.startsWith('taco:') ? 't' + a.id.slice(5) : 'x' + (extra += 1), a))];
    const refs = salvas.map((s, i) => {
      const id = 's' + (i + 1);
      mapa.set(id, { salva: s.itens });
      return [`${id}|${celula(s.nome)}`, ...s.itens.map(({ item, a }, j) => { mapa.set(`${id}.${j + 1}`, { item, a }); return `${id}.${j + 1}|${celula(item.nome)}|${ehNum(item.g) ? arred(item.g, 1) + ' ' + (item.base || 'g') : 'porção'}`; })].join('\n');
    });
    return { alimentos: alimentos.join('\n'), salvas: refs.join('\n'), mapa };
  }

  // o cru que ninguém come cru: 200 g de macarrão no prato viram 740 kcal se a linha for a do pacote. Fruta, salada, ovo e aveia ficam.
  const COZINHA = /^(arroz|macarrao|feijao|grao-de-bico|guandu|tremoco|carne|frango|peru|porco|toucinho|hamburguer|quibe|croquete|pastel|pao|abadejo|atum|bacalhau|camarao|corimba|lambari|merluza|pescada|pintado|porquinho|salmao|tucunare),/;
  const vaiCru = (nome) => { const n = semAcento(nome); return /\bcr[ua]\b/.test(n) && COZINHA.test(n) && !n.startsWith('feijao, broto'); };
  const SECO_PRONTO = /\b(carnes?|frutas?|vinhos?(?: (?:branco|tinto|rose))?|espumantes?|damascos?|cocos?|uvas?|tomates?|ameixas?)[ -]sec[oa]s?\b/g;      // "seco" aqui não é o do pacote
  const falaCru = (txt) => /\b(cr[ua]s?|sec[oa]s?|sashimis?|sushis?|carpaccio|tartare?|ceviche)\b/.test(semAcento(txt).replace(SECO_PRONTO, ''));

  /** Itens da refeição salva que o modelo deixou de fora: "sem o feijão" ou esquecimento, a pessoa precisa saber. */
  function faltouDaSalva(saida, mapa) {
    const ids = new Set(saida.itens.map((i) => i.id)), postos = new Set([...ids].map((id) => mapa.get(id)).filter((e) => e && e.a).map((e) => e.a.id));
    const usadas = new Set([...ids].map((id) => (/^(s\d+)\./.exec(id) || [])[1]).filter((s) => s && !ids.has(s)));
    return [...mapa].filter(([id, e]) => e.item && usadas.has(id.split('.')[0]) && !ids.has(id) && !(e.a && postos.has(e.a.id))).map(([, e]) => e.item.nome);
  }

  /**
   * A medida da lista que a pessoa quis dizer: "fatias" → "fatia média", "colher de sopa" → "colher de sopa cheia".
   * Tamanho dito precisa bater: "copo de 300 ml" não é o "copo de 200 ml".
   */
  function acharMedida(todas, dita) {
    const chave = (s) => semAcento(celula(s)), exata = [celula, porUnidade].map((f) => (todas || []).find((m) => chave(f(m.nome)) === chave(dita))).find(Boolean);
    if (exata) return exata;
    const tamanhos = (s) => [...chave(s).matchAll(/(\d+(?:[.,]\d+)?) ?(?:g|ml)\b/g)].map((x) => lerNum(x[1])), quer = tamanhos(dita);
    const medidas = (todas || []).filter((m) => quer.every((n) => arred(m.g / unidadesDe(m.nome) * unidadesDe(dita), 1) === n || tamanhos(m.nome).includes(n)));
    const q = palavras(dita).filter((w) => !LIGACOES.has(w) && !/^\d+(g|ml)?$/.test(w) && !(quer.length && /^(g|ml)$/.test(w))).map(raizDe);
    return (q.length && medidas.map((m) => [m, palavras(m.nome).map(raizDe)]).filter(([, p]) => q.every((w) => p.includes(w))).sort((x, y) => x[1].length - y[1].length).map((x) => x[0])[0]) || null;
  }
  const MISTO = /^(\d+)(?: ?(?:e )?½| e mei[ao]\b| (?:e )?(\d+) ?\/ ?([1-9]\d*))\s*/i;
  /** Quantas unidades cabem na medida, pelo nome: "2 fatias" → 2, "2 1/2 biscoitos" → 2,5, "meia unidade" → 0,5, "fatia" e "200 ml" → 1. */
  function unidadesDe(nome) {
    const x = MISTO.exec(String(nome).trim());
    if (x) return Number(x[1]) + (x[2] ? Number(x[2]) / Number(x[3]) : 0.5) || 1;
    const n = semAcento(nome).trim(), m = /^(\d+ ?\/ ?\d+|\d+(?:[.,]\d+)?) ?([a-z]*)/.exec(n);
    if (/^(mei[ao]\b|½)/.test(String(nome).trim().toLowerCase())) return 0.5;
    return (m && !['g', 'kg', 'ml', 'l'].includes(m[2]) && lerNum(m[1].replace(/ /g, ''))) || 1;
  }
  /** O nome que vai para o modelo, sempre de uma unidade: "2 fatias" de 50 g vai como "fatias", 25 g. Com o número junto ele erra a conta. */
  const porUnidade = (nome) => (unidadesDe(nome) === 1 ? celula(nome) : celula(nome).replace(MISTO, '').replace(/^(mei[ao]\b|½|[\d.,/ ]+)\s*/i, '') || celula(nome));
  /** [nome, unidades] da medida para o modelo. Se outra medida do alimento ficaria com o mesmo nome, vai o nome inteiro, como uma unidade. */
  const nomeIA = (medidas, m) => { const c = (x) => semAcento(porUnidade(x.nome)); return (medidas || []).some((x) => x.nome !== m.nome && c(x) === c(m)) ? [celula(m.nome), 1] : [porUnidade(m.nome), unidadesDe(m.nome)]; };
  /** Os números que a pessoa escreveu, também em quilos e litros: "1,5 kg" vale 1,5 e 1500. */
  const numerosDe = (txt) => new Set((String(txt).match(/\d+(?:[.,]\d+)*/g) || []).map(lerNum).filter((n) => n !== null).flatMap((n) => [n, n * 1000]));

  const POR_EXTENSO = { dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6 };
  /** Os totais que a pessoa disse por unidade: "2 bifes de 150 g" → 300, "duas latas de 350 ml" → 700. */
  const totaisDe = (txt) => [...semAcento(txt).matchAll(/\b(\d+|dois|duas|tres|quatro|cinco|seis)(?: ?x ?| (?:[a-z]+ ){1,4}?(?:de|com) )(\d+(?:[.,]\d+)?) ?(?:g|gr|gramas|ml)\b/g)]
    .map(([, n, p]) => arred((POR_EXTENSO[n] || Number(n)) * lerNum(p), 3));

  /**
   * A lista do modelo → itens para conferir: {a, qtd, medida, g, origem, refeicao, dito}. `a` nulo = nada serve, a pessoa escolhe.
   * As gramas vêm da medida do alimento quando ela existe. "Dita" sem medida na tabela só vale se o peso está no texto: os 120 g de
   * "um bife" são palpite do modelo.
   */
  function itensDaIA(saida, mapa, texto) {
    const ditos = new Set([...numerosDe(texto), ...totaisDe(texto)]), out = [];
    for (const i of saida.itens) {
      const e = mapa.get(i.id) || {}, comum = { refeicao: i.refeicao, dito: i.dito };
      const nome = i.dito.replace(/^./, (c) => c.toUpperCase()), peso = ['g', 'ml'].includes(i.medida);
      const parte = !peso && i.qtd && i.qtd <= 10 ? i.qtd : 1;      // "metade da marmita", na refeição inteira ou na adição rápida, que não tem peso
      const rapida = ({ item, a }) => ({ ...comum, a, orig: item, parte, qtd: null, medida: null, g: null, origem: 'costume', dito: item.nome,
        pronto: parte === 1 || !item.nutri ? item : { ...item, nutri: Object.fromEntries(Object.entries(item.nutri).map(([k, v]) => [k, ehNum(v) ? arred(v * parte) : v])) } });
      if (e.salva) {
        out.push(...e.salva.map((s) => { const g = ehNum(s.item.g) ? arred(s.item.g * parte, 1) : null; return g === null ? rapida(s) : { ...comum, a: s.a, qtd: g, medida: null, g, origem: parte === 1 ? 'costume' : 'dita', dito: s.item.nome, ...(parte === 1 ? {} : { antes: s.item.g }) }; }));
        continue;
      }
      if (e.item && !ehNum(e.item.g)) { out.push(rapida(e)); continue; }
      const a = e.a || (i.por100 ? { id: '', nome, marca: '', fonte: 'ia', base: i.medida === 'ml' ? 'ml' : 'g', por100: i.por100, medidas: [] } : null);
      const medida = !peso && a && i.qtd ? acharMedida(a.medidas, i.medida) : null;
      let qtd = medida ? i.qtd / unidadesDe(medida.nome) : 0;       // 2 na medida "2 fatias" é uma vez a medida…
      if (medida && i.gramas && unidadesDe(i.medida) !== 1 && Math.abs(i.qtd * medida.g - i.gramas) <= Math.abs(qtd * medida.g - i.gramas)) qtd = i.qtd;   // …ou duas, se ele repetiu o nome com o número: quem diz são as gramas
      const g = medida ? arred(qtd * medida.g, 3) : i.gramas;
      const palpite = i.origem === 'dita' && !medida && !ditos.has(g) && (peso || !i.qtd || !ditos.has(arred(g / i.qtd, 3)));   // "2 latas de 350 ml" foi dito
      const origem = e.item ? (g === arred(e.item.g, 1) ? 'costume' : 'dita') : palpite ? 'estimada' : i.origem;
      out.push({ ...comum, a, qtd: medida ? arred(qtd, 3) : g, medida, g, origem, ...(e.item && g !== arred(e.item.g, 1) ? { antes: e.item.g } : {}) });
    }
    return out;
  }
  /** A mesma adição rápida? O nome não basta: quem não preenche o nome grava todas como "Adição rápida". */
  const mesmaRapida = (x, y) => x.nome === y.nome && CAMPOS.every((k) => ((x.nutri || {})[k] ?? null) === ((y.nutri || {})[k] ?? null));
  /**
   * Correção: casa cada item novo com um antigo, um a um. O que não mudou volta como estava (medida, origem, o que a pessoa disse);
   * refeição vazia herda a do par. O alimento é sempre o de agora: a pessoa pode ter corrigido a ficha no meio. `texto` é só o desta
   * correção: "pesei o bife: 120 g" tira a dúvida do palpite de 120 g. Devolve {itens, saiu}: `mudou` marca os alterados e os novos.
   */
  function casar(velhos, novos, texto = '') {
    const agora = numerosDe(texto), mesmo = (i, v) => (i.pronto || v.pronto ? Boolean(i.pronto && v.pronto) && mesmaRapida(i.orig, v.orig) : i.a && v.a ? i.a.id === v.a.id && (i.a.id || semAcento(i.a.nome) === semAcento(v.a.nome)) : !i.a && !v.a && semAcento(i.dito) === semAcento(v.dito));
    const livres = new Set(velhos), par = new Map();
    for (const serve of [(i, v) => i.refeicao === v.refeicao, (i) => !i.refeicao, () => true])
      for (const i of novos) if (!par.has(i)) for (const v of livres) if (mesmo(i, v) && serve(i, v)) { par.set(i, v); livres.delete(v); break; }
    const itens = novos.map((i) => {
      const v = par.get(i);
      if (!v) return { ...i, mudou: true };
      if (i.pronto) return i.parte === v.parte ? { ...v, refeicao: i.refeicao || v.refeicao, mudou: Boolean(i.refeicao) && i.refeicao !== v.refeicao } : { ...i, refeicao: i.refeicao || v.refeicao, mudou: true };
      const refeicao = i.refeicao || v.refeicao, g = v.g || 0;
      const valores = !i.a || i.a.id || CAMPOS.every((k) => (i.a.por100[k] ?? null) === (v.a.por100[k] ?? null));   // a estimativa da IA também pode ser corrigida
      const igual = valores && Math.abs(g - (i.g || 0)) <= Math.min(0.5, g * 0.02);
      const a = i.a && i.a.id ? i.a : v.a, medida = (v.medida && a && (a.medidas || []).find((m) => m.nome === v.medida.nome && m.g === v.medida.g)) || null;
      const disse = igual && v.origem === 'estimada' && i.origem === 'dita' && agora.has(i.g);
      return igual ? { ...v, a, medida, qtd: v.medida && !medida ? v.g : v.qtd, refeicao, origem: disse ? 'dita' : v.origem, mudou: disse || refeicao !== v.refeicao } : { ...i, refeicao, dito: v.dito, mudou: true };
    });
    return { itens, saiu: [...livres] };
  }
  /** O id de um item da lista neste pedido, ou '': alimento pela linha dele, adição rápida pela da refeição salva de onde veio. */
  function idNoPedido(mapa, i) {
    const acha = (serve) => ([...mapa].find(([, e]) => serve(e)) || [''])[0];
    return i.pronto ? acha((e) => e.item && !ehNum(e.item.g) && mesmaRapida(e.item, i.orig)) : i.a && i.a.id ? acha((e) => e.a && !e.item && e.a.id === i.a.id) : '';
  }
  /** Quantos dias atrás a pessoa disse que foi (0, 1, 2), ou null. Só vale se a palavra está mesmo no texto. */
  function diaDaIA(dia, texto) {
    const n = ['hoje', 'ontem', 'anteontem'].indexOf(dia);
    return n >= 0 && palavras(texto).includes(dia) ? n : null;
  }

  const CONTAS = { NUTRIENTES, CAMPOS, ATIVIDADES, ROTINAS, PISO, dia, isoDoDia, semAcento, arred, ehNum, lerNum, porGramas, nutriDe, somar, kcalDosMacros, por100DoRotulo,
    metaDoDia, idade, calcularMeta, indexar, buscar, chaveDe, recentes, expandir, consultaOff, doOff, rascunhoOff, lerCodigo, estranho, listaIA, acharMedida, itensDaIA, diaDaIA, vaiCru, falaCru, faltouDaSalva, unidadesDe, porUnidade, nomeIA, casar, idNoPedido };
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
