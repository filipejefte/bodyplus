/**
 * Body+ · gasto do treino
 * =======================
 * Quanto o treino do dia soma na meta de calorias. Duas fontes, nunca as duas para o mesmo treino:
 *   - o plano (window.BodyApp.treinos()), estimado antes de acontecer;
 *   - o Garmin, lido no computador pela extensão (extensao/leitor.js), que entra no lugar do previsto.
 *
 * Só conta o gasto A MAIS que o repouso: as calorias que o corpo gastaria parado já estão na meta do dia sem treino.
 * Registros usados:
 *   gasto     {data, treinos: [{nome, familia, hora, min, km, kcal, estimado, multi}], fechado}   lido do Garmin; fechado = o que não está lá não aconteceu
 *   previsto  {data, itens: [{chave, nome, familia, kcal}]}   o que o plano dizia num dia que já passou: trocar o plano não muda a meta de ontem
 *   naofiz    {data, chaves}                                  treinos do plano que a pessoa marcou como não feitos
 */
(function (raiz) {
  'use strict';
  const NODE = typeof module !== 'undefined' && module.exports;
  const C = NODE ? require('./alimentos.js') : raiz.BodyAlimentos;

  // ---------------------------------------------------------------------
  // Contas (também rodam no Node: web/teste.js)
  // ---------------------------------------------------------------------
  /**
   * kcal por kg acima do repouso, por hora e, onde a distância diz mais que o tempo, por km.
   * Do Compendium of Physical Activities 2024 (MET − 1; 1 MET ≈ 1 kcal/kg/h): corrida a 8 km/h 8,5; musculação com
   * vários exercícios 3,5; bicicleta 7; natação leve 5,8; caminhada 3,8; trilha 5,3 a 6; circuito 5; HIIT 7; ioga e alongamento 2,3; pilates 2,8.
   */
  const GASTO = {
    corrida: { hora: 7.5, km: 0.9 }, bike: { hora: 6, km: 0.3 }, natacao: { hora: 4.8, km: 1.6 }, caminhada: { hora: 2.8, km: 0.55 }, trilha: { hora: 4.6, km: 1.15 },
    musculacao: { hora: 2.5 }, cardio: { hora: 4 }, hiit: { hora: 6 }, yoga: { hora: 1.3 }, pilates: { hora: 1.8 }, mobilidade: { hora: 1.3 }, outro: { hora: 3 },
  };
  /** O mesmo treino às vezes muda de nome entre o plano e o relógio: as modalidades parecidas formam um grupo. */
  const GRUPO = { caminhada: 'andar', trilha: 'andar', cardio: 'cardio', hiit: 'cardio', yoga: 'leve', pilates: 'leve', mobilidade: 'leve' };
  const grupo = (familia) => GRUPO[familia] || familia;
  const KG_PADRAO = 70;

  /** activityType.typeKey do Garmin → modalidade do Body+. */
  function familiaGarmin(chave) {
    const k = String(chave || '').toLowerCase();
    const regra = [[/swim/, 'natacao'], [/running|(^|_)run$/, 'corrida'], [/cycling|biking|bmx|virtual_ride|e_bike/, 'bike'], [/hiking|rucking|mountaineering/, 'trilha'], [/walking/, 'caminhada'],
      [/strength/, 'musculacao'], [/hiit/, 'hiit'], [/yoga/, 'yoga'], [/pilates/, 'pilates'], [/mobility|stretch/, 'mobilidade'], [/cardio|elliptical|stair|indoor_rowing|jump_rope/, 'cardio']].find(([re]) => re.test(k));
    return regra ? regra[1] : 'outro';
  }

  /** Passos do treino → {seg, metros}. Série conta 3 s por repetição; passo "até o Lap", 45 s. */
  function medir(payload) {
    let seg = 0, metros = 0;
    const passo = (s, vezes) => {
      if (s.type === 'RepeatGroupDTO') { (s.workoutSteps || []).forEach((x) => passo(x, vezes * (s.numberOfIterations || 1))); return; }
      const k = s.endCondition && s.endCondition.conditionTypeKey, v = Number(s.endConditionValue) || 0;
      if (k === 'distance') metros += v * vezes;
      else seg += (k === 'time' ? v : k === 'reps' ? v * 3 : 45) * vezes;
    };
    for (const sg of (payload && payload.workoutSegments) || []) (sg.workoutSteps || []).forEach((s) => passo(s, 1));
    return { seg, metros };
  }

  /** kcal previstas de um treino do plano. `medias`: o que o Garmin mostrou nos treinos da própria pessoa (veja abaixo), que vale mais que a tabela. */
  function estimar(treino, kg, medias = {}) {
    if (!treino.payload) return 0;
    const f = treino.tipo === 'musculacao' ? 'musculacao' : treino.esporte, g = GASTO[f] || GASTO.outro, meu = medias[f] || {}, { seg, metros } = medir(treino.payload);
    if (f === 'musculacao') {                  // a duração sai de uma conta grosseira: a média das sessões da pessoa diz mais
      const horas = Math.min(1.5, Math.max(1 / 3, seg / 3600));
      return Math.round((meu.sessao || g.hora * kg * horas) / 10) * 10;
    }
    const porHora = meu.hora || g.hora * kg, porKm = meu.km || (g.km ? g.km * kg : porHora / 10);   // remo ou elíptico por distância: 6 min por km
    return Math.round((metros / 1000 * porKm + seg / 3600 * porHora) / 10) * 10;
  }

  /** Médias da pessoa por modalidade, com pelo menos 3 treinos do Garmin nos últimos 90 dias. */
  function medias(gastos, hoje) {
    const soma = {}, ate = C.dia(hoje);
    for (const r of gastos) {
      if (ate - C.dia(r.data) > 90 || r.data > hoje) continue;
      for (const t of r.treinos || []) {
        if (t.estimado || t.multi || !(t.min >= 10) || !(t.kcal > 0)) continue;
        const s = soma[t.familia] = soma[t.familia] || { n: 0, kcal: 0, min: 0, comKm: 0, kcalKm: 0, km: 0 };
        s.n += 1; s.kcal += t.kcal; s.min += t.min;
        if (t.km >= 0.5) { s.comKm += 1; s.kcalKm += t.kcal; s.km += t.km; }
      }
    }
    const out = {};
    for (const [f, s] of Object.entries(soma)) if (s.n >= 3) out[f] = { sessao: s.kcal / s.n, hora: s.kcal / s.min * 60, ...(s.comKm >= 3 ? { km: s.kcalKm / s.km } : {}) };
    return out;
  }

  /**
   * Atividades do Garmin → registros "gasto", um por dia do intervalo (dia sem treino também: é a prova de que não houve).
   * Ontem só fecha se já houver atividade de hoje: o relógio pode ainda não ter mandado o treino da noite.
   * `calories` do Garmin já inclui o repouso daquele tempo (`bmrCalories`); aqui fica só a diferença.
   */
  function registrosDoGarmin(atividades, { desde, ate, hoje, kg }) {
    const dias = new Map(), ids = new Set(atividades.map((a) => a.id)), n = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
    for (let d = C.dia(desde); d <= C.dia(ate); d += 1) dias.set(C.isoDoDia(d), []);
    for (const a of [...atividades].sort((x, y) => (String(x.inicio) < String(y.inicio) ? -1 : 1))) {
      const dia = String(a.inicio || '').slice(0, 10);
      if (!dias.has(dia) || (a.pai && ids.has(a.pai))) continue;       // parte de um triatlo: o total já vem na atividade inteira
      const seg = n(a.seg), familia = familiaGarmin(a.tipo), horas = seg / 3600, km = n(a.metros) / 1000;
      const total = n(a.kcal), parado = typeof a.repouso === 'number' && a.repouso >= 0 ? a.repouso : horas * kg;
      const kcal = total ? Math.max(0, total - parado) : (GASTO[familia].km && km ? GASTO[familia].km * km : GASTO[familia].hora * horas) * kg;
      dias.get(dia).push({ nome: String(a.nome || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Treino', familia, hora: String(a.inicio).slice(11, 16), min: Math.round(seg / 60), km: C.arred(km, 1), kcal: Math.round(kcal), ...(total ? {} : { estimado: true }), ...(/multi_?sport/i.test(a.tipo) ? { multi: true } : {}) });
    }
    const ontem = C.isoDoDia(C.dia(hoje) - 1), ultima = atividades.reduce((m, a) => { const d = String(a.inicio || '').slice(0, 10); return d > m ? d : m; }, '');
    return [...dias].map(([data, treinos]) => ({ id: 'gasto:' + data, tipo: 'gasto', data, treinos, fechado: data < ontem || (data === ontem && ultima > data) }));
  }
  /** Mudou alguma coisa que a pessoa veria? */
  const igual = (a, b) => !!a && JSON.stringify([a.treinos, !!a.fechado]) === JSON.stringify([b.treinos, !!b.fechado]);

  /**
   * O treino que vale num dia. O que o Garmin mostrou entra sempre; o do plano só enquanto não aparecer lá,
   * e deixa de valer quando o dia está fechado (não houve) ou a pessoa disse que não fez.
   */
  function juntar({ plano = [], gasto = null, naofiz = [] }) {
    const reais = ((gasto && gasto.treinos) || []).map((t) => ({ ...t, fonte: 'garmin' })), fechado = !!(gasto && gasto.fechado);
    let sobra = plano.filter((p) => !naofiz.includes(p.chave)), soltos = reais;
    // triatlo gravado inteiro ocupa todas as partes que o plano tinha separadas
    const parte = (p) => ['natacao', 'bike', 'corrida'].includes(p.familia);
    if (soltos.some((r) => r.multi) && sobra.some(parte)) { sobra = sobra.filter((p) => !parte(p)); soltos = soltos.filter((r) => !r.multi); }
    // cada etapa passa por todos os treinos antes da seguinte: a mais certa primeiro. Entre dois iguais, o de gasto mais próximo
    const casar = (serve, perto) => {
      soltos = soltos.filter((r) => {
        const c = sobra.filter((p) => serve(r, p));
        if (!c.length) return true;
        const par = perto ? c.reduce((a, p) => (Math.abs(p.kcal - r.kcal) < Math.abs(a.kcal - r.kcal) ? p : a)) : c[0];
        sobra = sobra.filter((p) => p !== par);
        return false;
      });
    };
    casar((r, p) => r.familia === p.familia, true);
    casar((r, p) => grupo(r.familia) === grupo(p.familia), true);
    casar((r, p) => r.familia === 'outro' || p.familia === 'outro', false);
    const itens = [...reais, ...sobra.map((p) => ({ ...p, fonte: fechado ? 'faltou' : 'plano' })), ...plano.filter((p) => naofiz.includes(p.chave)).map((p) => ({ ...p, fonte: 'naofiz' }))];
    return { itens, fechado, kcal: itens.reduce((s, i) => s + (i.fonte === 'garmin' || i.fonte === 'plano' ? i.kcal : 0), 0) };
  }

  /** A meta do dia com o treino dentro. Proteína e gordura não mudam: o que o treino gasta volta como carboidrato. */
  function metaComTreino(m, kcalTreino) {
    if (!m || !m.treino) return m;
    const mais = Math.round(kcalTreino * m.treino);
    return { ...m, kcal: m.kcal + mais, ...(m.carbo ? { carbo: m.carbo + mais / 4 } : {}), base: m.kcal, mais };
  }

  /** Média por dia de `kcalDe(data)`, só nas semanas com treino e sem dia desconhecido (null): `semanas` a partir da segunda-feira desta (negativo = para trás). */
  function mediaPorDia(kcalDe, hoje, semanas) {
    const d = C.dia(hoje), segunda = d - ((d + 3) % 7);                // 1970-01-01 foi quinta
    let soma = 0, com = 0;
    for (let s = 0; s < Math.abs(semanas); s += 1) {
      const ini = segunda + 7 * (semanas < 0 ? -1 - s : s);
      let semana = 0;
      for (let i = 0; i < 7; i += 1) { const v = kcalDe(C.isoDoDia(ini + i)); semana += v === null ? NaN : v; }
      if (semana > 0) { soma += semana; com += 1; }
    }
    return com ? Math.round(soma / com / 7 / 10) * 10 : 0;
  }

  const CONTAS = { GASTO, familiaGarmin, medir, estimar, medias, registrosDoGarmin, igual, juntar, metaComTreino, mediaPorDia };
  if (NODE) { module.exports = CONTAS; return; }

  // ---------------------------------------------------------------------
  // Navegador
  // ---------------------------------------------------------------------
  const A = raiz.BodyApp, R = raiz.BodyRegistros;
  const agora = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  let cache = null;                            // contas que servem para todos os dias: refeitas quando o plano ou os registros mudam
  function base() {
    if (cache && cache.hoje === agora()) return cache;
    const pesos = R.lista('peso').sort((a, b) => (a.data < b.data ? -1 : 1)), hoje = agora();
    const kg = pesos.length && raiz.BodyPeso ? raiz.BodyPeso.tendencia(pesos).pop().tend : 0, porDia = new Map(), ms = medias(R.lista('gasto'), hoje);
    for (const t of A.exemplo() ? [] : A.treinos()) {   // o plano de exemplo não é da pessoa: não mexe na meta
      if (!t.data || !t.payload) continue;
      const item = { chave: t.chave, nome: t.nome, familia: t.tipo === 'musculacao' ? 'musculacao' : t.esporte, kcal: estimar(t, kg || KG_PADRAO, ms) };
      porDia.set(t.data, [...(porDia.get(t.data) || []), item]);
    }
    cache = { hoje, kg, porDia };
    return cache;
  }
  const doPlano = (data) => { const p = data < agora() && R.um('previsto:' + data); return p ? p.itens : base().porDia.get(data) || []; };
  const doDia = (data) => juntar({ plano: doPlano(data), gasto: R.um('gasto:' + data), naofiz: (R.um('naofiz:' + data) || {}).chaves });

  // ------------------------------------------------------------------ leitura pela extensão
  const DIAS = 14, MARCA = document.documentElement.dataset;
  const leitura = { estado: '', texto: '' };   // '' | 'lendo' | 'login' | 'erro' | 'ok'
  let prazo = 0;
  const mudar = (estado, texto) => { Object.assign(leitura, { estado, texto }); document.dispatchEvent(new Event('bodyplus:garmin')); };
  function buscar() {
    if (leitura.estado === 'lendo') return;
    const ate = agora();
    mudar('lendo', 'Lendo os treinos no Garmin, numa aba ao lado…');
    clearTimeout(prazo);
    prazo = setTimeout(() => mudar('erro', 'O Garmin não respondeu. Abra o Garmin Connect nesse navegador, confira se está na sua conta e tente de novo.'), 60000);
    raiz.postMessage({ tipo: 'bodyplus:ler', desde: C.isoDoDia(C.dia(ate) - DIAS), ate }, location.origin);
  }
  raiz.addEventListener('message', async (e) => {
    const d = e.data;
    if (e.source !== raiz || e.origin !== location.origin || !d || d.tipo !== 'bodyplus:leitura') return;
    clearTimeout(prazo);
    if (d.estado === 'login') { mudar('login', 'Entre na sua conta do Garmin na aba que abri. Depois eu leio sozinho e volto para cá.'); return; }
    if (!d.ok || !Array.isArray(d.atividades) || !/^\d{4}-\d\d-\d\d$/.test(d.desde) || !/^\d{4}-\d\d-\d\d$/.test(d.ate)) { mudar('erro', `Não consegui ler o Garmin: ${String(d.erro || 'resposta estranha').slice(0, 160)}.`); return; }
    try {
      await R.pronto;
      const regs = registrosDoGarmin(d.atividades, { desde: d.desde, ate: d.ate, hoje: agora(), kg: base().kg || KG_PADRAO }).filter((r) => !igual(R.um(r.id), r));
      if (regs.length) await R.salvar(...regs);
      const n = d.atividades.length;
      mudar('ok', `Garmin lido às ${new Date().toTimeString().slice(0, 5)}: ${n ? `${n} ${n === 1 ? 'atividade' : 'atividades'}` : 'nenhuma atividade'} nos últimos ${DIAS} dias.`);
    } catch (x) { mudar('erro', 'Li o Garmin, mas não consegui guardar: ' + x.message + '.'); }
  });

  const limpar = () => { cache = null; };
  document.addEventListener('bodyplus:registros', limpar);
  document.addEventListener('bodyplus:salvo', () => { limpar(); setTimeout(() => { limpar(); document.dispatchEvent(new Event('bodyplus:gasto')); }); });   // o aviso sai antes de a página remontar os treinos

  raiz.BodyGasto = {
    ...CONTAS, doDia, buscar, leitura,
    /** A extensão deste navegador sabe ler? 'velha' = instalada, mas sem o leitor. */
    extensao: MARCA.bodyplusLeitura ? 'sim' : MARCA.bodyplusExtensao ? 'velha' : '',
    semPeso: () => !base().kg,
    meta: (m, data) => (m && m.treino ? metaComTreino(m, doDia(data).kcal) : m),
    /** Média dos treinos por dia: pelo plano, desta semana em diante; sem plano, pelo que o Garmin mostrou nas quatro últimas. */
    media() {
      const plano = (d) => (base().porDia.get(d) || []).reduce((s, i) => s + i.kcal, 0);
      return mediaPorDia(plano, agora(), 4) || mediaPorDia((d) => { const g = R.um('gasto:' + d); return g && g.fechado ? g.treinos.reduce((s, i) => s + i.kcal, 0) : null; }, agora(), -4);
    },
    async marcar(data, chave, fez) {
      const atual = (R.um('naofiz:' + data) || {}).chaves || [], chaves = atual.filter((c) => c !== chave);
      if (!fez) chaves.push(chave);
      if (chaves.length) await R.salvar({ id: 'naofiz:' + data, tipo: 'naofiz', data, chaves }); else await R.apagar('naofiz:' + data);
    },
    /**
     * Guarda o que o plano dizia nos dias recentes com diário (sem treino também): uma vez por dia, e nunca por cima do que já foi guardado.
     * Com a nuvem ligada, só depois de conferir com ela: um aparelho com o plano velho gravaria o dia errado para os dois.
     * Sem nuvem, a cópia leva uma data antiga: se este aparelho entrar numa nuvem depois, vale o que já está lá.
     */
    async congelar(metaDe) {
      const N = raiz.BodyNuvem;
      if (!N.emDia()) return;
      const hoje = agora(), dias = new Set(R.lista('diario').map((i) => i.data).filter((d) => d < hoje && C.dia(hoje) - C.dia(d) <= 14));
      const faltam = () => [...dias].filter((d) => { const m = metaDe(d); return m && m.treino && !R.um('previsto:' + d); });
      if (!faltam().length || !(await N.conferirAgora())) return;
      const novos = faltam().map((d) => ({ id: 'previsto:' + d, tipo: 'previsto', data: d, itens: base().porDia.get(d) || [], ...(N.ligada() ? {} : { semente: d + 'T00:00:00.000Z' }) }));
      if (novos.length) await R.salvar(...novos);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
