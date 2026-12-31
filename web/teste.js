// Conferência rápida do montador: node web/teste.js  (sem saída = tudo certo)
const assert = require('assert');
const B = require('./builder.js');

// plano por semanas → datas (Time Híbrido: semana 1 na segunda 31/08; A=Sáb … C=Seg da semana seguinte)
const plano = {
  cardio: [{ semana: 1, dia: '3ª', tipo: 'intervalado', reps: 14, esforco_min: 1, recuperacao_min: 1, etapa: 'Base' }],
  musculacao: [
    { semana: 1, treino: 'A', grupo: 'MEMBROS INFERIORES', bloco: 1, exercicio: 'AGACHAMENTO', series: 4, reps: '12' },
    { semana: 1, treino: 'C', grupo: 'COSTAS E BÍCEPS', bloco: 1, exercicio: 'REMADA', series: 3, reps: '10' },
  ],
};
B.prepararLinhas(plano, { inicio: '2026-08-31', diasMusc: B.DIAS_MUSC_PADRAO, plano: 'Time Híbrido', lote: 'x' });
assert.strictEqual(plano.cardio[0].data, '2026-09-01');
assert.deepStrictEqual(plano.musculacao.map((r) => r.data), ['2026-09-05', '2026-09-07']);
assert.deepStrictEqual(plano.musculacao.map((r) => r.sessao), ['x|1|A', 'x|1|C']);

const depara = { AGACHAMENTO: { cat: 'SQUAT', ex: 'BARBELL_BACK_SQUAT' }, REMADA: { cat: 'ROW', ex: 'BENT_OVER_ROW' } };
const ts = B.montarPlano({ ...plano, depara });
assert.deepStrictEqual(ts.map((t) => t.nome), ['S01 · Intervalado 1:1', 'S01 A · Inferiores', 'S01 C · Costas/Bíceps']);
assert.strictEqual(ts[0].payload.description.split('\n')[0], 'Time Híbrido · Semana 01 · Etapa Base');
assert(ts.every((t) => !t.bloqueado));

// treinos seus: nome pela data, outras modalidades, zona 0 = sem alvo, prefixo e nome próprio
const meus = B.montarPlano({
  cardio: [
    { _id: 1, data: '2026-11-25', esporte: 'bike', tipo: 'contínuo', esforco_min: 60, esforco_zona: 0, aquecimento_min: 0, desaquecimento_min: 0 },
    { _id: 2, data: 46000, esporte: 'Natação', tipo: 'distância', distancia_km: 1.5, prefixo: '3K' },
    { _id: 3, data: '27/11/2026', esporte: 'yoga', tipo: 'contínuo', esforco_min: 45, nome: 'Yoga de sábado' },
    { _id: 4, data: '2026-11-28', esporte: 'remo', tipo: 'contínuo', esforco_min: 30 },
  ],
  musculacao: [{ sessao: 's1', data: '2026-11-26', grupo: 'Pernas', bloco: 1, exercicio: 'AGACHAMENTO', series: 3, reps: '12' }],
  depara,
});
const por = Object.fromEntries(meus.map((t) => [t.nome, t]));
const bike = por['25/11 · Bike 60 min'];
assert.strictEqual(bike.payload.sportType.sportTypeKey, 'cycling');
assert.strictEqual(bike.payload.workoutSegments[0].workoutSteps.length, 1);
assert.strictEqual(bike.payload.workoutSegments[0].workoutSteps[0].targetType.workoutTargetTypeKey, 'no.target');
assert.strictEqual(por['3K 09/12 · Natação 1.5 km'].payload.sportType.sportTypeId, 4);   // 46000 = 09/12/2025 no Excel
assert.strictEqual(por['Yoga de sábado'].data, '2026-11-27');
assert(por['26/11 · Pernas'].payload);
const remo = meus.find((t) => t.data === '2026-11-28');
assert(remo.bloqueado && /modalidade "remo"/.test(remo.avisos[0]));

// envio (extensão e script de colar): thEnviar vira JS válido e os dados embutidos voltam iguais
const U = require('../extensao/uploader.js');
(async () => {
  const itens = ts.map((t) => ({ k: t.chave, nome: t.nome, antigos: [], data: t.data, editado: false, payload: t.payload }));
  const r = await U.gerarScript(itens, { agendar: 'mover', existente: 'pular' });
  new Function(r.codigo);
  const txt = await new Response(new Blob([Buffer.from(r.b64, 'base64')]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  assert.deepStrictEqual(JSON.parse(txt), itens);
  assert.strictEqual(r.opcoes.total, itens.length);
})().catch((e) => { console.error(e); process.exit(1); });

// De-para: todo par aponta para um exercício que existe no catálogo do Garmin
const DEPARA = require('./depara.js');
const noCatalogo = new Set(require('../data/garmin_exercises.json').map((e) => e.category + '|' + e.key));
assert.deepStrictEqual(DEPARA.filter((d) => !noCatalogo.has(d.garmin_category + '|' + d.garmin_exercise)).map((d) => d.exercicio_pt), []);

// Nuvem: código → id + chave, e o plano só sai daqui cifrado (o Worker nunca vê o conteúdo)
const N = require('./nuvem.js');
(async () => {
  const cod = N.novoCodigo();
  assert.strictEqual(cod.length, 24);
  assert(N.valido(cod) && N.valido(N.formatar(cod).toLowerCase()), 'aceita com traços e minúsculas');
  assert.strictEqual(N.normalizar('o1 il-0'), '01110', 'O vira 0; I e L viram 1');
  assert(!N.valido(cod.slice(1)), 'curto demais');
  const a = await N.derivar(cod), b = await N.derivar(N.formatar(cod).toLowerCase());
  assert.strictEqual(a.id, b.id);
  assert.match(a.id, /^[0-9a-f]{64}$/);
  assert.notStrictEqual((await N.derivar(N.novoCodigo())).id, a.id);
  const reg = await N.derivar(cod, 'registros');
  assert.match(reg.id, /^[0-9a-f]{64}$/);
  assert.notStrictEqual(reg.id, a.id, 'peso e plano em blocos separados');
  const plano = JSON.stringify({ base: { cardio: [] }, atual: { cardio: [{ nome: 'Corrida leve' }] }, notas: 'á'.repeat(5000) });
  const cifrado = await N.cifrar(a.chave, plano);
  assert.match(cifrado, /^[A-Za-z0-9+/=]+$/);
  assert(!Buffer.from(cifrado, 'base64').toString('latin1').includes('Corrida'), 'nada em claro');
  assert(cifrado.length < plano.length / 4, 'vai comprimido');
  assert.strictEqual(await N.decifrar(b.chave, cifrado), plano);
  await assert.rejects(N.decifrar((await N.derivar(N.novoCodigo())).chave, cifrado), 'outro código não abre');
  assert.notStrictEqual(await N.cifrar(a.chave, plano), cifrado, 'cada gravação com iv novo');
})().catch((e) => { console.error(e); process.exit(1); });

// Registros: dois aparelhos se juntam sozinhos, em qualquer ordem, e o apagado não volta
const R = require('./registros.js');
{
  const t = (n) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
  const reg = (id, n, extra) => ({ id, tipo: 'peso', alterado: t(n), ...extra });
  const pc = [reg('a', 1, { kg: 80 }), reg('b', 5, { apagado: true }), reg('d', 7, { kg: 1 })];
  const cel = [reg('a', 2, { kg: 81 }), reg('b', 3, { kg: 79 }), reg('c', 4, { kg: 78 }), reg('d', 7, { kg: 2 })];
  const unir = (...listas) => { const m = new Map(); listas.forEach((l) => R.juntar(m, l)); return Object.fromEntries([...m].sort()); };
  const u = unir(pc, cel);
  assert.deepStrictEqual(u, unir(cel, pc), 'a ordem não muda o resultado, nem no empate de horário');
  assert.strictEqual(u.a.kg, 81);
  assert(u.b.apagado, 'apagado depois da edição continua apagado');
  assert.strictEqual(u.c.kg, 78);
  assert.deepStrictEqual(R.juntar(new Map(Object.entries(u)), pc), [], 'juntar de novo não traz novidade');
  assert.deepStrictEqual(R.juntar(new Map(), [null, {}, { id: 'x', tipo: 'peso', alterado: 'ontem' }]), [], 'registro quebrado fica de fora');
  assert(R.vence({ ...cel[0], alterado: R.carimbo(cel[0], 0) }, cel[0]), 'relógio atrasado não perde a edição');
}

// Peso do iPhone: entre dois envios vale o último; o que foi feito à mão no dia vale mais, em qualquer ordem
{
  const doIphone = (kg, em) => N.registroDoPeso({ data: '2026-12-24', kg, em });
  const cedo = doIphone(72.4, '2026-12-24T10:00:00.000Z'), tarde = doIphone(72.1, '2026-12-24T22:00:00.000Z'), religou = doIphone(72.4, '2027-01-22T10:00:00.000Z');
  assert(R.valido(cedo) && R.vence(tarde, cedo) && !R.vence(cedo, tarde));
  assert(!R.vence(doIphone(72.4, '2026-12-24T10:00:00.000Z'), cedo), 'receber de novo não é novidade');
  const manual = { id: cedo.id, tipo: 'peso', data: cedo.data, kg: 72, fonte: 'manual', alterado: '2026-12-23T10:00:00.000Z' };   // meia-noite do dia 24 no fuso +14
  const apagado = { id: cedo.id, tipo: 'peso', apagado: true, alterado: '2026-12-24T03:00:00.000Z' };
  for (const envio of [cedo, tarde, religou]) for (const mao of [manual, apagado]) assert(R.vence(mao, envio) && !R.vence(envio, mao));
}

// Peso: tendência, ritmo e leitura de arquivo
const P = require('./peso.js');
{
  const serie = (n, kg, pula = 1) => Array.from({ length: n }, (_, i) => ({ data: P.isoDoDia(P.dia('2026-03-01') + i * pula), kg: kg(i) }));
  assert(P.tendencia(serie(10, () => 80)).every((p) => p.tend === 80), 'peso parado, tendência parada');
  const salto = P.tendencia([...serie(10, () => 80), { data: '2026-03-11', kg: 83 }]).pop();
  assert(salto.tend > 80.2 && salto.tend < 80.8, 'um dia fora da curva mexe pouco');
  const volta = P.tendencia([{ data: '2026-03-01', kg: 80 }, { data: '2026-05-01', kg: 74 }]);
  assert.strictEqual(volta[1].tend, 74, 'depois de uma pausa longa recomeça');
  assert.notStrictEqual(volta[1].trecho, volta[0].trecho);
  const cai = serie(28, (i) => 80 - i * 0.1);
  assert(Math.abs(P.ritmo(cai, cai[27].data) + 0.7) < 1e-9, 'cai 0,1 por dia = 0,7 por semana');
  assert.strictEqual(P.ritmo(cai.slice(0, 3), cai[27].data), null);
  assert.strictEqual(P.ritmo(cai, '2026-08-01'), null, 'sem pesagem recente não há ritmo');

  assert.deepStrictEqual(['72,44', '72.4 kg', ' 70 ', '5', '724', 'abc', '', null].map(P.lerKg), [72.4, 72.4, 70, null, null, null, null, null]);
  assert.deepStrictEqual(['2026-02-28', '5/3/2026', '2026-02-30', '31/04/2026', 'x'].map(P.lerData), ['2026-02-28', '2026-03-05', null, null, null]);
  assert.deepStrictEqual(P.lerCsv('\uFEFFdata;peso_kg\r\n2026-03-02;80,5\r\n2026-03-01;81\r\n2026-03-02;80,4\r\nlixo;1\r\n'),
    { pesagens: [{ data: '2026-03-01', kg: 81 }, { data: '2026-03-02', kg: 80.4 }], ignoradas: 1 });
  assert.deepStrictEqual(P.lerCsv('Date,Weight\n2026-03-01,"80.2"').pesagens, [{ data: '2026-03-01', kg: 80.2 }]);
  assert.throws(() => P.lerCsv('Date,Weight (lbs)\n2026-03-01,180'), /libras/);
  assert.throws(() => P.lerCsv('a;b\n1;2'), /primeira linha/);
  assert.deepStrictEqual(P.marcasEixo(78.2, 81.9), [78, 79, 80, 81, 82]);
}

// Treino na meta: estimativa, leitura do Garmin e quem vale quando os dois existem
{
  const G = require('./gasto.js'), hoje = '2026-06-10';   // quarta
  const cardio = (r) => ({ ...B.montarPlano({ cardio: [{ _id: 'x', data: hoje, aquecimento_min: 0, desaquecimento_min: 0, ...r }] })[0] });
  const km10 = cardio({ tipo: 'distância', distancia_km: 10 }), h1 = cardio({ tipo: 'contínuo', esforco_min: 60 }), tiros = cardio({ tipo: 'intervalado', reps: 10, esforco_min: 4, recuperacao_min: 2 });
  assert.deepStrictEqual([km10, h1, tiros].map((t) => G.estimar(t, 70)), [630, 530, 530], '0,9 kcal/kg/km e 7,5 kcal/kg/h; a repetição conta inteira');
  assert.strictEqual(G.estimar({ ...km10, payload: null }, 70), 0, 'treino com problema não soma');
  assert.strictEqual(G.estimar(km10, 70, { corrida: { km: 60, hora: 500, sessao: 1 } }), 600, 'a média da pessoa vale mais que a tabela');
  assert(['virtual_run', 'obstacle_run', 'ultra_run', 'run'].every((k) => G.familiaGarmin(k) === 'corrida') && G.familiaGarmin('e_bike_fitness') === 'bike');
  const remo = cardio({ tipo: 'distância', distancia_km: 5, esporte: 'cardio' });
  assert.strictEqual(G.estimar(remo, 70), 140, 'por distância numa modalidade sem gasto por km: 6 min por km');
  assert.deepStrictEqual(['treadmill_running', 'open_water_swimming', 'mountain_biking', 'strength_training', 'indoor_cardio', 'walking', 'hiking', 'soccer', null, 'horseback_riding'].map(G.familiaGarmin),
    ['corrida', 'natacao', 'bike', 'musculacao', 'cardio', 'caminhada', 'trilha', 'outro', 'outro', 'outro']);
  for (const [k] of Object.entries(B.ESPORTES)) assert(G.GASTO[k], 'modalidade sem gasto: ' + k);

  const at = (id, inicio, tipo, kcal, repouso, seg = 3600, extra) => ({ id, pai: null, nome: ' Corrida  no parque ', tipo, inicio, seg, metros: 10000, kcal, repouso, ...extra });
  const regs = G.registrosDoGarmin([at(2, '2026-06-10 18:00:00', 'running', 700, 70), at(1, '2026-06-10 07:05:00', 'strength_training', 0, null, 1800, { metros: 0 }), at(3, '2026-06-09 23:59:59', 'running', 500, undefined),
    at(4, '2026-06-10 18:00:00', 'running', 100, 10, 60, { pai: 2 }), at(5, '2026-05-01 07:00:00', 'running', 100, 10)], { desde: '2026-06-08', ate: hoje, hoje, kg: 70 });
  assert.deepStrictEqual(regs.map((r) => [r.id, r.fechado, r.treinos.map((t) => t.kcal)]), [['gasto:2026-06-08', true, []], ['gasto:2026-06-09', true, [430]], ['gasto:2026-06-10', false, [88, 630]]], 'sem o repouso, sem a parte do triatlo, na ordem do dia');
  assert.deepStrictEqual(regs[2].treinos[0], { nome: 'Corrida no parque', familia: 'musculacao', hora: '07:05', min: 30, km: 0, kcal: 88, estimado: true });
  assert(G.igual(regs[0], JSON.parse(JSON.stringify(regs[0]))) && !G.igual(regs[0], { ...regs[0], fechado: false }) && !G.igual(undefined, regs[0]));

  const fecha = (h, ...l) => G.registrosDoGarmin(l, { desde: '2026-06-08', ate: h, hoje: h, kg: 70 }).map((r) => r.fechado);
  assert.deepStrictEqual(fecha(hoje), [true, false, false], 'ontem sem atividade de hoje: o relógio pode não ter sincronizado');
  assert.deepStrictEqual(fecha(hoje, at(1, '2026-06-10 07:00:00', 'running', 100, 10)), [true, true, false]);
  const p = (chave, familia, kcal) => ({ chave, nome: chave, familia, kcal }), plano = [p('a', 'corrida', 600), p('b', 'musculacao', 200)], real = (...ts) => ({ treinos: ts.map(([familia, kcal]) => ({ nome: 'g', familia, kcal })) });
  const soma = (x) => G.juntar({ plano, ...x }).kcal;
  assert.strictEqual(soma({}), 800);
  assert.strictEqual(soma({ gasto: real(['corrida', 650]) }), 850, 'o real entra no lugar do previsto; a musculação ainda vem');
  assert.strictEqual(soma({ gasto: { ...real(['corrida', 650]), fechado: true } }), 650, 'o dia acabou sem musculação');
  assert.strictEqual(soma({ gasto: real(['caminhada', 100]) }), 900, 'caminhada não é a corrida do plano');
  assert.strictEqual(soma({ gasto: real(['outro', 100]) }), 300, 'atividade sem tipo conhecido ocupa o lugar de uma do plano');
  assert.strictEqual(soma({ gasto: real(['corrida', 300], ['corrida', 300], ['musculacao', 150]) }), 750);
  assert.strictEqual(soma({ naofiz: ['a'] }), 200);
  assert.strictEqual(soma({ naofiz: ['a'], gasto: real(['corrida', 650]) }), 850, 'disse que não fez, mas o Garmin mostrou');
  assert.strictEqual(G.juntar({}).kcal, 0);
  const dia = (pl, ...ts) => G.juntar({ plano: pl.map((x, i) => p('k' + i, ...x)), gasto: real(...ts) }).kcal;
  assert.deepStrictEqual([dia([['corrida', 720], ['hiit', 280]], ['hiit', 250]), dia([['hiit', 280], ['corrida', 720]], ['hiit', 250])], [970, 970], 'a ordem do plano não muda nada');
  assert.strictEqual(dia([['corrida', 1000], ['corrida', 300]], ['corrida', 290]), 1290, 'a leve feita não apaga o longo');
  assert.strictEqual(dia([['yoga', 90], ['mobilidade', 20]], ['mobilidade', 20]), 110);
  assert.strictEqual(dia([['hiit', 280], ['corrida', 720]], ['caminhada', 80]), 1080, 'a caminhada não é o HIIT');
  assert.strictEqual(dia([['trilha', 500]], ['caminhada', 450]), 450);
  assert.strictEqual(dia([['outro', 200]], ['corrida', 300]), 300);
  assert.strictEqual(G.juntar({ plano: [p('n', 'natacao', 170), p('b', 'bike', 840), p('c', 'corrida', 630), p('f', 'musculacao', 200)], gasto: { treinos: [{ familia: 'outro', multi: true, kcal: 1640 }] } }).kcal, 1840, 'o triatlo inteiro ocupa as três partes');
  assert.deepStrictEqual(G.juntar({ plano, naofiz: ['b'], gasto: { treinos: [], fechado: true } }).itens.map((i) => i.fonte), ['faltou', 'naofiz']);

  const m = { kcal: 2000, proteina: 130, carbo: 220, gordura: 60, treino: 0.5 };
  assert.deepStrictEqual(G.metaComTreino(m, 600), { ...m, kcal: 2300, carbo: 295, base: 2000, mais: 300 });
  assert.deepStrictEqual([G.metaComTreino(null, 5), G.metaComTreino({ kcal: 1 }, 5).kcal], [null, 1]);
  assert.strictEqual(G.mediaPorDia((d) => (d >= '2026-06-08' && d <= '2026-06-14' ? 300 : 0), hoje, 4), 300, 'semana sem treino não puxa a média');
  assert.strictEqual(G.mediaPorDia((d) => (d >= '2026-06-01' && d <= '2026-06-07' ? 300 : 0), hoje, -4), 300);
  assert.strictEqual(G.mediaPorDia(() => 0, hoje, 4), 0);
  assert.strictEqual(G.mediaPorDia((d) => (d < '2026-05-31' ? null : d < '2026-06-01' ? 1000 : 300), hoje, -4), 300, 'semana lida pela metade não entra');
  const g = (data, kcal, km) => ({ data, treinos: [{ familia: 'corrida', min: 60, km, kcal }] });
  assert.deepStrictEqual(G.medias([g('2026-06-01', 600, 10), g('2026-06-02', 500, 10), g('2026-06-03', 700, 10), g('2026-01-01', 9999, 10)], hoje).corrida, { sessao: 600, hora: 600, km: 60 });
  assert.deepStrictEqual(G.medias([g('2026-06-01', 600, 10), g('2026-06-02', 500, 10)], hoje), {});
}

// Alimentos: tabela, busca, porções, somas e metas
const C = require('./alimentos.js');
{
  const t = require('../data/alimentos.json'), tab = C.expandir(t), por = (id) => tab.find((a) => a.id === id);
  assert.strictEqual(new Set(tab.map((a) => a.id)).size, tab.length, 'ids únicos');
  for (const a of tab) {
    assert(a.nome && C.ehNum(a.por100.kcal) && Object.entries(a.por100).every(([k, v]) => C.CAMPOS.includes(k) && C.ehNum(v)), a.id);
    assert(a.medidas.every((m) => m.nome && m.g > 0 && m.g < 3000), a.id);
  }
  assert.strictEqual(por('taco:3').por100.kcal, 128);
  assert(!('acucar' in por('taco:3').por100), 'a TACO não traz açúcar: fica desconhecido, não zero');

  const indice = tab.map((a) => C.indexar(a)), acha = (q, usos) => C.buscar(indice, q, usos).map((a) => a.nome);
  assert(/^Arroz, tipo 1, cozido/.test(acha('arroz cozido', new Map([['taco:3', 2]]))[0]), 'o que a pessoa usa sobe');
  assert(acha('feijao carioca').every((n) => /^Feijão, carioca/.test(n)) && acha('feijao carioca').length);
  assert(acha('mussarela').some((n) => /mozarela/.test(n)) && acha('ovo de galinha').length && acha('LEITE desn').length);
  const primeiro = { 'arroz branco': /^Arroz, tipo/, 'carne moída': /moído/, bananas: /^Banana/, tomates: /^Tomate/, morangos: /^Morango/, 'pães': /^Pão/, contrafilé: /contra.filé/, 'filé mignon': /mignon/,
    bolacha: /^Biscoito/, 'carne de porco': /^Porco/, cachaça: /aguardente/, 'café preto': /^Café, infusão/, ovos: /^Ovo, de galinha, inteiro/, ovo: /^Ovo, de galinha, inteiro/, 'castanha do pará': /^Castanha-do-Brasil/,
    limão: /^Limão/, melão: /^Melão/, 'feijão preto': /^Feijão, preto/, nozes: /^Noz/, pastéis: /^Pastel/, hambúrgueres: /^Hamb/, amendoins: /^Amendoim/, quibes: /^Quibe,/ };
  for (const [q, certo] of Object.entries(primeiro)) assert(certo.test(acha(q)[0]), `${q}: ${acha(q).slice(0, 3).join(' | ')}`);
  assert.strictEqual(acha('cereais').length, 7);
  for (const nome of ['Café 3 Corações', 'Barra de cereais Nutry', 'Contrafilé da casa', 'Pães de queijo do forno', 'Biscoitos integrais', 'Muffin de banana'])   // o nome próprio aparece a cada letra
    for (let i = 1; i <= nome.length; i++) assert(C.buscar([C.indexar({ id: 'x', nome, fonte: 'meu' })], nome.slice(0, i)).length, `${nome}: ${nome.slice(0, i)}`);
  assert.deepStrictEqual([acha(''), acha('xyzxyz'), acha(',,')], [[], [], []]);

  assert.deepStrictEqual(['1,5', '1.5', '1.200', '0.125', '1/2', '1.234,5', '.5', '0'].map(C.lerNum), [1.5, 1.5, 1200, 0.125, 0.5, 1234.5, 0.5, 0]);
  assert.deepStrictEqual(['', null, '-1', 'abc', '1,2,3', '1/0', '1e3', '9999999'].map(C.lerNum), Array(8).fill(null));

  const arroz = { por100: por('taco:3').por100, g: 150 }, rapida = { nutri: { kcal: 200 } }, s = C.somar([arroz, rapida]);
  assert(Math.abs(s.kcal.v - 392) < 1e-9 && s.kcal.faltam === 0 && s.proteina.faltam === 1, 'adição rápida sem proteína deixa o total incompleto');
  assert.deepStrictEqual(C.por100DoRotulo({ kcal: 110, proteina: 25, sodio: null }, 30), { kcal: 366.67, proteina: 83.33 });
  const metas = [{ desde: '2026-03-10', kcal: 2 }, { desde: '2026-01-01', kcal: 1 }];
  assert.deepStrictEqual(['2025-12-31', '2026-01-01', '2026-03-09', '2026-03-10', '2027-01-01'].map((d) => (C.metaDoDia(metas, d) || {}).kcal), [undefined, 1, 1, 2, 2]);
  assert.strictEqual(C.metaDoDia([...metas, { desde: '2026-04-01' }], '2026-04-02'), null, 'apagou a meta: a antiga não volta');

  // refeição por texto ou foto: ids curtos, contas da tabela e nada inventado
  {
    const meu = { id: 'alimento:z', nome: 'Pão | da casa', marca: 'Marca X', fonte: 'meu', base: 'g', por100: { kcal: 250 }, medidas: [{ nome: '2 fatias', g: 50 }] };
    const it = (id, g) => ({ item: { nome: por(id).nome, alimento: id, base: 'g', g, por100: por(id).por100 }, a: por(id) }), rapido = { item: { nome: 'Whey do pote', nutri: { kcal: 120 } }, a: null };
    const L = C.listaIA({ tabela: tab, meus: [meu], salvas: [{ nome: 'Marmita', itens: [it('taco:3', 150), it('taco:561', 100), rapido] }], usos: new Map([['taco:3', { qtd: 2, medida: 'colher de servir cheia', g: 90 }]]) });
    const linhas = L.alimentos.split('\n');
    assert.strictEqual(linhas[0], 'm1|Pão da casa, Marca X|fatias=25 g');
    assert(linhas.includes('t3|Arroz, tipo 1, cozido|colher de sopa cheia=25 g; colher de servir cheia=45 g|costume 2 colher de servir cheia = 90 g') && linhas.length === tab.length + 1);
    assert.strictEqual(L.salvas, 's1|Marmita\ns1.1|Arroz, tipo 1, cozido|150 g\ns1.2|Feijão, carioca, cozido|100 g\ns1.3|Whey do pote|porção');
    const vem = (i, txt = '') => C.itensDaIA({ itens: [{ id: '', dito: 'algo', qtd: null, medida: '', gramas: null, origem: 'dita', refeicao: '', ...i }] }, L.mapa, txt);
    const [a] = vem({ id: 't3', qtd: 3, medida: 'colheres de sopa', gramas: 999 });
    assert.deepStrictEqual([a.qtd, a.medida.nome, a.g, a.origem], [3, 'colher de sopa cheia', 75, 'dita'], 'com medida da tabela, as gramas do modelo não contam');
    assert.deepStrictEqual(vem({ id: 'm1', qtd: 4, medida: 'fatias' }).map((i) => [i.qtd, i.g])[0], [2, 100], 'a medida é de 2 fatias');
    assert.strictEqual(vem({ id: 't3', qtd: 200, medida: 'g', gramas: 200 }, 'comi arroz')[0].origem, 'estimada', 'gramas que a pessoa não escreveu');
    assert.strictEqual(vem({ id: 't3', qtd: 1500, medida: 'g', gramas: 1500 }, '1,5 kg de arroz')[0].origem, 'dita');
    assert.deepStrictEqual(vem({ id: 's1.1', qtd: 200, medida: 'g', gramas: 200 }).map((i) => [i.antes, i.origem])[0], [150, 'dita']);
    assert.strictEqual(vem({ id: 's1.1', qtd: 150, medida: 'g', gramas: 150 })[0].origem, 'costume');
    assert(vem({ id: 's1.3', qtd: 1, medida: 'porção' })[0].pronto.nutri.kcal === 120 && vem({ id: 's1' }).length === 3);
    assert.deepStrictEqual([vem({ por100: { kcal: 40 }, gramas: 350, qtd: 350, medida: 'ml' })[0].a, vem({ por100: null })[0].a], [{ id: '', nome: 'Algo', marca: '', fonte: 'ia', base: 'ml', por100: { kcal: 40 }, medidas: [] }, null]);
    assert.deepStrictEqual([[{ id: 's1.1' }], [{ id: 's1.1' }, { id: 't561' }, { id: 's1.3' }], [{ id: 't3' }], [{ id: 's1' }]].map((itens) => C.faltouDaSalva({ itens }, L.mapa)), [['Feijão, carioca, cozido', 'Whey do pote'], [], [], []]);
    assert.deepStrictEqual([['ontem', 'jantei ontem'], ['hoje', 'almocei'], ['ontem', 'anteontem'], ['anteontem', 'Anteontem'], ['outro', 'terça']].map((x) => C.diaDaIA(...x)), [1, null, null, 2, null]);
    assert(['taco:40', 'taco:4', 'taco:376', 'taco:316'].every((id) => C.vaiCru(por(id).nome)) && !['taco:3', 'taco:182', 'taco:489', 'taco:125', 'taco:7', 'usda:168928'].some((id) => C.vaiCru(por(id).nome)));
    assert.deepStrictEqual(['pesei cru', 'sushi de salmão', '80 g de espaguete seco', 'feijão preto seco', 'pesado seco', 'carne seca com espaguete seco', 'crustáceos', 'secou', 'carne seca', 'carne-seca', 'frutas secas'].map(C.falaCru), [true, true, true, true, true, true, false, false, false, false, false]);
    assert.deepStrictEqual(['2 fatias', 'fatia', 'meia unidade média', '1/2 xícara', '1,5 copo', '200 ml', '30g', '½ pão', '0 x'].map(C.unidadesDe), [2, 1, 0.5, 0.5, 1.5, 1, 1, 0.5, 1]);
    assert.deepStrictEqual(['2 fatias', 'meia unidade média', '1/2 xícara', '½ pão', '200 ml', 'fatia', '1 pote', '2'].map(C.porUnidade), ['fatias', 'unidade média', 'xícara', 'pão', '200 ml', 'fatia', '1 pote', '2']);
    assert.strictEqual(vem({ id: 'm1', qtd: 2, medida: 'fatias', gramas: 100 })[0].g, 50, 'sem o número no nome, a conta do modelo não conta');
    assert(/^t226\|[^|]*\|unidade média=310 g; /.test(linhas.find((l) => l.startsWith('t226|'))));
    assert.deepStrictEqual(['2 1/2 biscoitos', '2 e 1/2 biscoitos', '2 ½ biscoitos', '2½ biscoitos', '2 e meia fatias', '1 1/2 xícara', '12/5 x', '1 1/0 x'].map((n) => [C.unidadesDe(n), C.porUnidade(n)]),
      [[2.5, 'biscoitos'], [2.5, 'biscoitos'], [2.5, 'biscoitos'], [2.5, 'biscoitos'], [2.5, 'fatias'], [1.5, 'xícara'], [2.4, 'x'], [1, '1 1/0 x']]);
    // medidas que ficariam com o mesmo nome vão com o nome inteiro, e voltam iguais
    for (const medidas of [[{ nome: 'meia unidade média', g: 155 }, { nome: 'unidade média', g: 280 }], [{ nome: '2 fatias', g: 47 }, { nome: '3 fatias', g: 90 }]]) {
      const a = { id: 'x:1', nome: 'X', fonte: 'meu', marca: '', base: 'g', por100: { kcal: 100 }, medidas }, L2 = C.listaIA({ tabela: [], meus: [a], salvas: [], usos: new Map() });
      for (const m of medidas) for (const vezes of [0.5, 1, 2]) {
        const [medida, n] = C.nomeIA(medidas, m), r = C.itensDaIA({ itens: [{ id: 'm1', dito: 'x', qtd: vezes * n, medida, gramas: vezes * m.g, origem: 'dita', refeicao: '' }] }, L2.mapa, '')[0];
        assert.deepStrictEqual([r.medida.nome, r.qtd, r.g], [m.nome, vezes, vezes * m.g], L2.alimentos);
      }
    }
    assert.deepStrictEqual([[1, 'unidade de 155 g', 155], [1, 'meia unidade de 155 g', 155]].map(([qtd, medida, gramas]) => vem({ id: 't226', qtd, medida, gramas })[0].g), [155, 155], 'o peso dito é o de uma unidade');
    const total = (texto, g) => vem({ id: 't377', qtd: g, medida: 'g', gramas: g }, texto)[0].origem;
    assert.deepStrictEqual([total('2 bifes de 150 g', 300), total('dois bifes grelhados de 150 g', 300), total('2x150g de bife', 300), total('10 morangos e um bife', 120), total('comi um pão de 50 g e carne', 100)], ['dita', 'dita', 'dita', 'estimada', 'estimada']);
    const latas = [{ nome: 'lata 350 ml', g: 350 }, { nome: 'lata 269 ml', g: 269 }, { nome: 'pote', g: 170 }], qual = (d) => (C.acharMedida(latas, d) || {}).g;
    assert.deepStrictEqual(['lata 269 ml', 'lata de 350ml', 'latas', 'lata de 473 ml', 'pote de 170 g', 'copo', ''].map(qual), [269, 350, 350, undefined, 170, undefined, undefined]);
    // a correção devolve o item como foi mandado: "1 × 2 fatias" não encolhe
    assert.deepStrictEqual([[1, 50], [2, 50], [2, 100], [4, 100]].map(([qtd, gramas]) => vem({ id: 'm1', qtd, medida: '2 fatias', gramas })[0].g), [50, 50, 100, 100]);
    assert.deepStrictEqual([[1, 'unidade', 310], [0.5, 'unidade', 155], [1, 'meia unidade média', 155], [1, 'unidade', null]].map(([qtd, medida, gramas]) => vem({ id: 't226', qtd, medida, gramas })[0].g), [310, 155, 155, 310]);
    assert.deepStrictEqual([vem({ id: 't377', qtd: 1, medida: 'bife', gramas: 120 }, 'um bife')[0].origem, vem({ id: 't377', qtd: 2, medida: 'bifes', gramas: 300 }, '2 bifes de 150 g')[0].origem], ['estimada', 'dita']);
    assert.deepStrictEqual([vem({ id: 's1.3', qtd: 0.5, medida: 'porção' })[0].pronto.nutri.kcal, vem({ id: 's1.3', qtd: 30, medida: 'g' })[0].pronto.nutri.kcal, rapido.item.nutri.kcal], [60, 120, 120], 'metade não mexe na refeição salva');
    const pizza = vem({ id: '', dito: rapido.item.nome, qtd: 2, medida: 'fatias', gramas: 200, por100: { kcal: 270 } })[0], semId = vem({ id: '', dito: rapido.item.nome, qtd: 1, medida: 'porção', gramas: null, por100: { kcal: 400 } })[0];
    assert.deepStrictEqual([pizza.pronto, pizza.g, pizza.a.fonte, semId.pronto, semId.g], [undefined, 200, 'ia', undefined, null], 'só o id leva à adição rápida; sem ele, a pessoa confere');
    assert.deepStrictEqual(vem({ id: 's1', qtd: 0.5, medida: 'marmita' }).map((i) => i.g || i.pronto.nutri.kcal), [75, 50, 60]);
    // correção: par a par
    const li = (id, g, refeicao, mais) => ({ a: por(id), qtd: g, medida: null, g, refeicao, origem: 'dita', dito: id, ...mais }), antes = [li('taco:3', 100, 'r2', { origem: 'estimada', dito: 'arroz' }), li('taco:3', 50, 'r3'), li('taco:182', 75, 'r3')];
    const ver = (novos) => { const r = C.casar(antes, novos); return [r.itens.map((i) => [i.g, i.refeicao, i.mudou, i.dito]), r.saiu.map((v) => v.g)]; };
    assert.deepStrictEqual(ver([li('taco:3', 100, 'r2'), li('taco:3', 80, ''), li('taco:182', 75, '')]), [[[100, 'r2', false, 'arroz'], [80, 'r3', true, 'taco:3'], [75, 'r3', false, 'taco:182']], []]);
    assert.deepStrictEqual(ver([li('taco:3', 100, 'r2'), li('taco:182', 75, 'r2')]), [[[100, 'r2', false, 'arroz'], [75, 'r2', true, 'taco:182']], [50]], 'mudar de refeição não é sair da lista');
    assert.strictEqual(C.casar(antes, [li('taco:3', 100, 'r2')]).itens[0].origem, 'estimada', 'repetir não transforma palpite em dito');
    const editado = { ...por('taco:3'), por100: { kcal: 400 }, medidas: [] }, fatia = { nome: 'colher', g: 50 };
    const deNovo = C.casar([li('taco:3', 100, 'r2', { qtd: 2, medida: fatia, origem: 'estimada' })], [{ ...li('taco:3', 100, 'r2'), a: editado }]).itens[0];
    assert.deepStrictEqual([deNovo.a.por100.kcal, deNovo.medida, deNovo.qtd, deNovo.g, deNovo.mudou], [400, null, 100, 100, false], 'a ficha corrigida no meio vale, e a medida que sumiu vira gramas');
    assert.deepStrictEqual(['pesei: 100 g', 'faltou 80 g de banana'].map((txt) => { const i = C.casar(antes, [li('taco:3', 100, 'r2')], txt).itens[0]; return [i.origem, i.mudou]; }), [['dita', true], ['estimada', false]]);
    // adição rápida vai na lista atual e volta como qualquer item
    const orig = (kcal) => ({ nome: 'Adição rápida', nutri: { kcal } }), wh = (kcal, parte, refeicao) => ({ pronto: { ...orig(kcal), nutri: { kcal: kcal * parte } }, orig: orig(kcal), parte, refeicao, dito: 'Adição rápida' });
    const vejo = (velhas, lidos) => { const r = C.casar(velhas, lidos); return [r.itens.map((i) => [i.pronto.nutri.kcal, i.refeicao, i.mudou]), r.saiu.length]; };
    assert.deepStrictEqual(vejo([wh(120, 1, 'r2')], [wh(120, 0.5, '')]), [[[60, 'r2', true]], 0], 'metade');
    assert.deepStrictEqual(vejo([wh(120, 1, 'r1')], [wh(120, 1, 'r1'), wh(120, 1, 'r3')]), [[[120, 'r1', false], [120, 'r3', true]], 0], 'outra no jantar');
    assert.deepStrictEqual(vejo([wh(120, 1, 'r1')], [wh(120, 1, 'r3')]), [[[120, 'r3', true]], 0], 'mudou de horário');
    assert.deepStrictEqual(vejo([wh(120, 1, 'r2')], [wh(120, 1, ''), wh(300, 1, '')]), [[[120, 'r2', false], [300, '', true]], 0], 'mesmo nome, outra coisa');
    assert.deepStrictEqual(vejo([wh(120, 1, 'r2'), wh(300, 1, 'r2')], [wh(300, 1, 'r2')]), [[[300, 'r2', false]], 1], 'tirou a certa');
    assert.deepStrictEqual([C.idNoPedido(L.mapa, vem({ id: 's1.3', qtd: 0.5, medida: 'porção' })[0]), C.idNoPedido(L.mapa, wh(999, 1, 'r2')), C.idNoPedido(L.mapa, vem({ id: 't226', qtd: 1, medida: 'g', gramas: 1 })[0])], ['s1.3', '', 't226']);
    const gemeas = new Map([5, 40].map((proteina, n) => [`s${n + 1}.1`, { item: { nome: 'Adição rápida', nutri: { kcal: 250, proteina } } }]));
    assert.strictEqual(C.idNoPedido(gemeas, C.itensDaIA({ itens: [{ id: 's2.1', dito: 'shake', qtd: 1, medida: 'porção', gramas: null, origem: 'costume', refeicao: '' }] }, gemeas, '')[0]), 's2.1', 'mesmo nome e calorias, outra proteína');
    const ia = (kcal) => ({ a: { id: '', nome: 'Barra', fonte: 'ia', por100: { kcal } }, g: 40, refeicao: 'r2', dito: 'barra' });
    assert.deepStrictEqual([C.casar([ia(400)], [ia(400)]).itens[0].mudou, C.casar([ia(400)], [ia(300)]).itens[0].a.por100.kcal], [false, 300]);
    // sorteio com semente: qualquer saída do modelo dá quantidade positiva coerente com a medida, ou nada
    let semente = 7; const sorte = (n) => (semente = (semente * 48271) % 2147483647) % n, um = (l) => l[sorte(l.length)], ids = [...L.mapa.keys(), 'z9', ''];
    for (let k = 0; k < 4000; k++) {
      const saida = { itens: Array.from({ length: 1 + sorte(5) }, () => ({ id: um(ids), dito: um(['arroz', 'x', '']), qtd: um([null, 0.5, 1, 2, 150]), medida: um(['', 'g', 'ml', 'fatia', 'colher', 'colher de sopa', '2 fatias', '2']), gramas: um([null, 30, 150]), origem: um(['dita', 'costume', 'estimada']), refeicao: um(['', 'r2']), por100: um([null, { kcal: 100 }]) })) };
      for (const i of C.itensDaIA(saida, L.mapa, um(['', '150 g', '1,5 kg']))) {
        assert(i.pronto || i.g === null || i.g > 0, JSON.stringify(i));
        if (i.medida) assert(i.a.medidas.includes(i.medida) && Math.abs(i.qtd * i.medida.g - i.g) < 0.1, JSON.stringify(i));
        else if (!i.pronto) assert.strictEqual(i.qtd, i.g);
        if (i.a && i.a.fonte === 'ia') assert(i.a.id === '' && i.a.por100);
      }
      // devolver a lista como ela foi mandada não muda nada, seja qual for a medida; e nada some nem dobra
      const lista = C.itensDaIA(saida, L.mapa, '').map((i) => ({ ...i, refeicao: um(['r2', 'r3']) }));
      const eco = lista.map((i) => (i.pronto ? { id: C.idNoPedido(L.mapa, i), dito: i.pronto.nome, qtd: i.parte, medida: 'porção', gramas: null, origem: i.origem, refeicao: um([i.refeicao, '']) } : { id: C.idNoPedido(L.mapa, i), dito: i.a ? i.a.nome : i.dito, qtd: i.medida ? i.qtd * C.unidadesDe(i.medida.nome) : i.qtd, medida: i.medida ? C.porUnidade(i.medida.nome) : i.a ? i.a.base : 'g', gramas: i.g, origem: i.origem, refeicao: um([i.refeicao, '']), por100: i.a && i.a.fonte === 'ia' ? i.a.por100 : null }));
      const fora = sorte(3) === 0 && eco.length ? sorte(eco.length) : -1, volta = C.casar(lista, C.itensDaIA({ itens: eco.filter((x, n) => n !== fora) }, L.mapa, ''));
      assert.strictEqual(volta.itens.length + volta.saiu.length, lista.length);
      if (fora < 0) {
        const s = (l) => l.map((i) => [i.pronto ? i.pronto.nome + i.pronto.nutri.kcal : i.a && i.a.id, i.g, i.origem].join()).sort();
        assert.deepStrictEqual([s(volta.itens), volta.saiu], [s(lista), []], JSON.stringify([lista.map((i) => [i.dito, i.g, i.refeicao]), eco]));
      } else assert.strictEqual(volta.saiu.length, 1);
      C.faltouDaSalva(saida, L.mapa);
    }
  }

  // Mifflin: 70 kg, 180 cm, 30 anos, homem = 1680; 60 kg, 165 cm, 30 anos, mulher = 1320
  const h = { sexo: 'm', nascimento: '1996-06-10', altura: 180, kg: 70, atividade: 'sedentario', ritmo: 0 }, m = { ...h, sexo: 'f', altura: 165, kg: 60 };
  assert.deepStrictEqual([C.calcularMeta(h, '2026-06-10').repouso, C.calcularMeta(m, '2026-06-10').repouso], [1680, 1320]);
  assert.deepStrictEqual([C.idade('1996-06-10', '2026-06-09'), C.idade('1996-06-10', '2026-06-10')], [29, 30]);
  assert.strictEqual(C.calcularMeta({ ...m, extra: 155 }, '2026-06-10').gasto - C.calcularMeta(m, '2026-06-10').gasto, 155);
  const r = C.calcularMeta({ ...m, ritmo: -0.75 }, '2026-06-10');
  assert(r.kcal === 1200 && r.noPiso && !r.rapido && Math.abs(C.kcalDosMacros(r) - r.kcal) <= 4, 'para no piso e os macros fecham');
  assert.strictEqual(C.calcularMeta({ ...h, ritmo: -0.5 }, '2026-06-10').pedida, 1466);

  assert(C.calcularMeta({ ...m, altura: 150, kg: 45, atividade: 'intenso', ritmo: -0.75 }, '2026-06-10').rapido, 'no piso e ainda assim rápido demais');
  assert(!C.calcularMeta({ ...h, kg: 75, ritmo: -0.75, atividade: 'intenso' }, '2026-06-10').rapido, 'exatamente 1% não acusa');

  const uso = (id, data, refeicao, extra) => ({ alimento: id, data, refeicao, ...extra });
  const rec = C.recentes([uso('a', '2026-06-01', 'r1'), uso('b', '2026-06-09', 'r2'), uso('b', '2026-06-08', 'r2', { g: 1 }), uso('c', '2026-01-01', 'r1'), { data: '2026-06-09', refeicao: 'r1' }, uso('a', '2026-06-02', 'r1', { g: 9 })], 'r1', '2026-06-10');
  assert.deepStrictEqual(rec.map((i) => [i.alimento, i.g]), [['a', 9], ['b', undefined]]);

  // Open Food Facts: marca com prefixo, sódio em gramas, por 100 ml, ficha vazia e texto malicioso só como texto
  const p = { code: '7896294901580', product_name: 'plain', product_name_pt: ' Requeijão  Light ', brands: ['xx:gran-mestri'], serving_quantity: 30, serving_quantity_unit: 'g', nutrition_data_per: '100g',
    nutriments: { 'energy-kcal_100g': 175, proteins_100g: 11, carbohydrates_100g: 3.4, fat_100g: 13, sodium_100g: 0.56 } };
  assert.deepStrictEqual(C.doOff(p), { id: 'alimento:off-7896294901580', nome: 'Requeijão Light', marca: 'Gran mestri', fonte: 'off', codigo: '7896294901580', base: 'g',
    por100: { kcal: 175, proteina: 11, carbo: 3.4, gordura: 13, sodio: 560 }, medidas: [{ nome: 'porção', g: 30 }] });
  assert.strictEqual(C.doOff({ ...p, nutrition_data_per: '100ml', serving_quantity_unit: 'ml' }).base, 'ml');
  for (const ruim of [null, {}, { ...p, nutriments: undefined }, { ...p, code: '<img>' }, { ...p, nutriments: { 'energy-kcal_100g': 5000 } }, { ...p, product_name: '', product_name_pt: '' }]) assert.strictEqual(C.doOff(ruim), null);
  assert(!('sodio' in C.doOff({ ...p, nutriments: { ...p.nutriments, sodium_100g: 308 } }).por100), 'sódio impossível fica desconhecido');
  // código de barras: digitado ou lido, do jeito que o Open Food Facts guarda (o id do alimento depende disso)
  const cod = (t) => C.lerCodigo(t).codigo;
  assert.strictEqual(cod('7896294901580'), '7896294901580');
  assert.strictEqual(cod(' 7896 2949-01580 '), '7896294901580');
  assert.strictEqual(cod('17896294901587'), '7896294901580', 'caixa fechada → o produto de dentro');
  assert.strictEqual(cod('036000291452'), '0036000291452', 'UPC-A ganha o zero');
  assert.strictEqual(cod('0036000291452'), '0036000291452', 'e o leitor já entrega com ele');
  assert.strictEqual(cod('78905498'), '78905498', 'EAN-8');
  for (const ruim of ['', null, 'abc', '7896294901581', '789629490158', '789629490158012', '<img>']) assert(C.lerCodigo(ruim).erro && !cod(ruim), String(ruim));
  assert.match(C.lerCodigo('2000000000008').erro, /própria loja/);
  assert.deepStrictEqual(C.rascunhoOff('7896294901580', { product_name: 'Biscoito', brands: 'marca-x,outra' }),
    { id: 'alimento:off-7896294901580', nome: 'Biscoito', marca: 'Marca x', fonte: 'meu', codigo: '7896294901580', base: 'g', por100: {}, medidas: [] });
  assert.strictEqual(C.rascunhoOff('78905498').nome, '');
  assert.strictEqual(C.consultaOff('Whey (90%) OR code:*'), 'whey 90 code countries:"en:brazil"');
  assert(C.estranho({ kcal: 100, proteina: 80, carbo: 5, gordura: 2 }) && !C.estranho(por('taco:3').por100));
}
