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
