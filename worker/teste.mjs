// Conferência do Worker do assistente, com um Gemini de mentira: node worker/teste.mjs (sem saída = tudo certo)
import assert from 'node:assert';
import worker from './index.js';
import { paraGemini, REGRA_FIXA } from './gemini.js';
import { conferir, lerValor } from './rotulo.js';

const ENV = { ORIGENS: 'https://filipejefte.github.io,http://localhost:8000', GEMINI_API_KEY: 'chave-teste', MODELOS: 'modelo-a,modelo-b' };
const pedido = (corpo, origem = 'http://localhost:8000', metodo = 'POST') =>
  new Request('https://bodyplus-ia.exemplo.workers.dev/', { method: metodo, headers: { Origin: origem, 'Content-Type': 'application/json' }, body: metodo === 'POST' ? JSON.stringify(corpo) : undefined });
const MSGS = [{ role: 'system', content: 'regras' }, { role: 'user', content: 'oi' }, { role: 'assistant', content: '{}' }, { role: 'user', content: 'nota' }, { role: 'user', content: 'pergunta' }];

// Gemini de mentira: cada teste diz o que ele responde; guarda as chamadas
let respostas = [], chamadas = [];
globalThis.fetch = async (url, init) => {
  chamadas.push({ url: String(url), init, corpo: JSON.parse(init.body) });
  const prox = respostas.shift();
  if (prox === 'demorou') throw new DOMException('o Gemini não respondeu a tempo', 'TimeoutError');
  const [status, obj] = prox;
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
};
const ok = (texto) => [200, { candidates: [{ content: { parts: [{ text: texto }] } }] }];
const rodar = async (req, env = ENV) => { const r = await worker.fetch(req, env); return { status: r.status, h: r.headers, j: r.status === 204 ? null : await r.json() }; };

// formato do Gemini: regra de assunto fixa + system → systemInstruction, assistant → model, seguidas do mesmo lado juntas
const g = paraGemini(MSGS, { type: 'object' });
assert.strictEqual(g.systemInstruction.parts[0].text, REGRA_FIXA + '\n\nregras');
assert.ok(paraGemini([{ role: 'user', content: 'oi' }]).systemInstruction.parts[0].text.startsWith('Assunto: você só ajuda com treinos'), 'a regra vale mesmo sem instrução da página');
assert.deepStrictEqual(g.contents.map((c) => c.role), ['user', 'model', 'user']);
assert.strictEqual(g.contents[2].parts[0].text, 'nota\n\npergunta');
assert.deepStrictEqual(g.generationConfig.responseJsonSchema, { type: 'object' });

// CORS: só os endereços permitidos
let r = await rodar(pedido(null, 'http://localhost:8000', 'OPTIONS'));
assert.strictEqual(r.status, 204);
assert.strictEqual(r.h.get('access-control-allow-origin'), 'http://localhost:8000');
r = await rodar(pedido({ messages: MSGS }, 'https://outro-site.com'));
assert.strictEqual(r.status, 403);
assert.strictEqual(chamadas.length, 0);

// caminho normal: chave no header, modelo na URL, texto de volta
respostas = [ok('{"resposta":"feito","acoes":[]}')];
r = await rodar(pedido({ messages: MSGS, schema: { type: 'object' } }));
assert.strictEqual(r.status, 200);
assert.strictEqual(r.j.texto, '{"resposta":"feito","acoes":[]}');
assert.match(chamadas[0].url, /models\/modelo-a:generateContent$/);
assert.strictEqual(chamadas[0].init.headers['x-goog-api-key'], 'chave-teste');

// esquema recusado (400) → tenta de novo só com JSON
chamadas = []; respostas = [[400, { error: { message: 'schema' } }], ok('{}')];
r = await rodar(pedido({ messages: MSGS, schema: { type: 'object' } }));
assert.strictEqual(r.status, 200);
assert.ok(chamadas[0].corpo.generationConfig.responseJsonSchema && !chamadas[1].corpo.generationConfig.responseJsonSchema);

// limite do dia (429) no primeiro modelo → usa o segundo; nos dois → 429 para a página
chamadas = []; respostas = [[429, {}], ok('{}')];
r = await rodar(pedido({ messages: MSGS }));
assert.strictEqual(r.status, 200);
assert.strictEqual(r.j.modelo, 'modelo-b');
assert.deepStrictEqual(r.j.falhas, ['modelo-a 429']);
respostas = [[429, {}], [429, {}]];
r = await rodar(pedido({ messages: MSGS }));
assert.strictEqual(r.status, 429);
// sobrecarregado (503, "high demand") → próximo modelo; nos dois → 503
respostas = [[503, { error: { message: 'high demand' } }], ok('{}')];
r = await rodar(pedido({ messages: MSGS }));
assert.strictEqual(r.status, 200);
respostas = [[503, {}], [503, {}]];
r = await rodar(pedido({ messages: MSGS }));
assert.strictEqual(r.status, 503);
// não respondeu a tempo → próximo modelo
chamadas = []; respostas = ['demorou', ok('{}')];
r = await rodar(pedido({ messages: MSGS }));
assert.strictEqual(r.status, 200);
assert.strictEqual(r.j.modelo, 'modelo-b');
assert.ok(chamadas[0].init.signal, 'cada chamada tem prazo');

// chave errada: o erro do Gemini chega à página (sem a chave)
respostas = [[400, { error: { message: 'API key not valid' } }], [400, { error: { message: 'API key not valid' } }]];
r = await rodar(pedido({ messages: MSGS, schema: {} }));
assert.strictEqual(r.status, 502);
assert.match(r.j.erro, /API key not valid/);
assert.ok(!JSON.stringify(r.j).includes('chave-teste'));

// limite por pessoa, pedido grande e sem pergunta
r = await rodar(pedido({ messages: MSGS }), { ...ENV, LIMITE: { limit: async () => ({ success: false }) } });
assert.strictEqual(r.status, 429);
r = await rodar(pedido({ messages: [{ role: 'user', content: 'x'.repeat(200000) }] }));
assert.strictEqual(r.status, 413);
r = await rodar(pedido({ messages: [{ role: 'system', content: 'só regras' }] }));
assert.strictEqual(r.status, 400);
r = await rodar(pedido({ messages: MSGS }), { ...ENV, GEMINI_API_KEY: '' });
assert.strictEqual(r.status, 500);

// nuvem: KV de mentira (valor + metadata), sem chamar o Gemini
const kv = new Map();
const PLANOS = {
  async getWithMetadata(k) { const x = kv.get(k); return x ? { value: x.v, metadata: x.m } : { value: null, metadata: null }; },
  async put(k, v, o) { kv.set(k, { v, m: o.metadata }); },
  async delete(k) { kv.delete(k); },
};
const NUVEM = { ...ENV, PLANOS };
const ID = 'a'.repeat(64);
const nuvem = (metodo, corpo, id = ID, origem = 'http://localhost:8000') =>
  rodar(new Request(`https://bodyplus-ia.exemplo.workers.dev/plano/${id}`, { method: metodo, headers: { Origin: origem, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined }), NUVEM);
chamadas = [];
r = await rodar(pedido(null, 'http://localhost:8000', 'OPTIONS'));
assert.match(r.h.get('access-control-allow-methods'), /PUT/);
assert.strictEqual((await nuvem('GET')).status, 404);                                   // ainda não existe
r = await nuvem('PUT', { base: 0, dados: 'QUJD' });
assert.deepStrictEqual([r.status, r.j.versao], [200, 1]);                               // cria a versão 1
r = await nuvem('GET');
assert.deepStrictEqual([r.status, r.j.dados, r.j.versao], [200, 'QUJD', 1]);
r = await nuvem('PUT', { base: 0, dados: 'WFla' });                                      // outro aparelho, versão velha
assert.deepStrictEqual([r.status, r.j.versao], [409, 1]);
assert.strictEqual(kv.get(ID).v, 'QUJD', 'o 409 não grava');
assert.strictEqual((await nuvem('PUT', { base: 1, dados: 'WFla' })).j.versao, 2);       // baseado na atual: grava
assert.strictEqual((await nuvem('GET', null, 'nao-e-hash')).status, 400);
assert.strictEqual((await nuvem('PUT', { base: 2, dados: 'x'.repeat(1600000) })).status, 413);
assert.strictEqual((await nuvem('PUT', { base: 2, dados: '<script>' })).status, 400);   // só base64
assert.strictEqual((await nuvem('GET', null, ID, 'https://outro-site.com')).status, 403);
assert.strictEqual((await nuvem('DELETE')).status, 200);
assert.strictEqual((await nuvem('GET')).status, 404);
assert.strictEqual(chamadas.length, 0, 'a nuvem nunca chama o Gemini');
r = await rodar(new Request(`https://x.workers.dev/plano/${ID}`, { method: 'GET', headers: { Origin: 'http://localhost:8000' } }), ENV);
assert.strictEqual(r.status, 500);                                                     // sem KV configurado

// pesagem automática: o atalho manda sem Origin, a página lê, e o KV só vê um bloco cifrado
const { lerKg, lerData } = await import('./peso.js');
assert.deepStrictEqual([72.4000015, '72,4', '72.44 kg', '160 lb', '7', '', null].map(lerKg), [72.4, 72.4, 72.4, null, null, null, null]);
assert.deepStrictEqual(['2026-12-24T23:50:00-03:00', '24/12/2026 07:10', '4 de dez. de 2026 às 07:10', '4 de março de 2026', '4 de\u00a0dez.\u00a0de 2026\u202f07:10', '2026-02-30', '5 de xyz de 2026', 'hoje', undefined].map(lerData),
  ['2026-12-24', '2026-12-24', '2026-12-04', '2026-03-04', '2026-12-04', null, null, null, null]);
const TOKEN = 'b'.repeat(64);
const caixa = (metodo, corpo, origem = 'http://localhost:8000', token = TOKEN) =>
  rodar(new Request(`https://x.workers.dev/peso/${token}`, { method: metodo, headers: origem ? { Origin: origem } : {}, body: corpo && (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)) }), NUVEM);
const diaAtras = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
kv.clear();
assert.deepStrictEqual((await caixa('GET')).j, { pesagens: [] });
r = await caixa('POST', { peso: '72,4', data: diaAtras(1) }, null);
assert.deepStrictEqual([r.status, r.j], [200, { ok: true, data: diaAtras(1), kg: 72.4 }]);
const primeira = (await caixa('GET')).j.pesagens;
await caixa('POST', { peso: 72.4, data: diaAtras(1) }, null);
assert.deepStrictEqual((await caixa('GET')).j.pesagens, primeira, 'repetir o mesmo peso não muda a hora');
await caixa('POST', { peso: 71.9, data: diaAtras(0) }, null);
await caixa('POST', { peso: 72.1, data: diaAtras(1) }, null);
assert.deepStrictEqual((await caixa('GET')).j.pesagens.map((p) => [p.data, p.kg]), [[diaAtras(0), 71.9], [diaAtras(1), 72.1]], 'um peso por dia, o último');
const [[idCaixa, guardado]] = [...kv];
assert(!idCaixa.includes(TOKEN), 'o endereço não fica guardado');
assert(!Buffer.from(guardado.v, 'base64').toString('latin1').includes('pesagens') && !Buffer.from(guardado.v, 'base64').toString('latin1').includes('"kg"'), 'cifrado no KV');
for (const [corpo, erro] of [[{ peso: 'x', data: diaAtras(0) }, /peso/], [{ peso: 72 }, /data/], [{ peso: 72, data: diaAtras(-3) }, /futuro/], [{ peso: 72, data: diaAtras(40) }, /30 dias/], ['lixo', /JSON/], ['x'.repeat(3000), /JSON/]]) {
  r = await caixa('POST', corpo, null);
  assert.strictEqual(r.status, 400); assert.match(r.j.erro, erro);
}
assert.strictEqual((await caixa('GET', null, null)).status, 403, 'sem Origin só dá para mandar, não para ler');
assert.strictEqual((await caixa('DELETE', null, null)).status, 403);
assert.strictEqual((await caixa('POST', { peso: 72, data: diaAtras(0) }, 'https://outro-site.com')).status, 403);
assert.strictEqual((await caixa('POST', { peso: 72, data: diaAtras(0) }, null, 'curto')).status, 400);
assert.deepStrictEqual((await caixa('GET', null, undefined, 'c'.repeat(64))).j, { pesagens: [] }, 'outro endereço, outra caixa');
{ // com o tempo, a pesagem velha deixa de sair mesmo sem envio novo; bloco estragado não trava os envios
  const agora = Date.now;
  Date.now = () => agora() + 31.5 * 864e5;
  try { assert.deepStrictEqual((await caixa('GET')).j, { pesagens: [] }); } finally { Date.now = agora; }
  kv.set(idCaixa, { v: 'QUJD', m: {} });
  assert.deepStrictEqual((await caixa('GET')).j, { pesagens: [] });
  assert.strictEqual((await caixa('POST', { peso: 72, data: diaAtras(0) }, null)).status, 200);
  assert.strictEqual((await caixa('GET')).j.pesagens.length, 1);
}
assert.strictEqual((await caixa('DELETE')).status, 200);
assert.strictEqual(kv.size, 0);

// ------------------------------------------------------------------ foto do rótulo (/rotulo)
{
  const L = (n, cem, porcao, vd = '') => ({ n, cem, porcao, vd });
  // biscoito, rótulo novo: 100 g | 30 g | %VD
  const biscoito = { situacao: 'ok', nome: 'Biscoito água e sal', marca: 'Marca', cabecalho: '100 g | 30 g | %VD', porcao: '30 g', medida: '5 biscoitos', pronto: false, linhas: [
    L('kcal', '433', '130', '7'), L('carbo', '69', '21', '7'), L('acucar', '2,3', '0,7'), L('proteina', '10', '3', '6'), L('gordura', '13', '3,9', '6'), L('saturada', '4,3', '1,3', '7'), L('fibra', '2,7', '0,8', '3'), L('sodio', '700', '210', '11')] };
  const trocar = (n, novo, base = biscoito) => ({ ...base, linhas: base.linhas.map((l) => (l.n === n ? { ...l, ...novo } : l)) });
  let c = conferir(biscoito);
  assert.deepStrictEqual(c, { alimento: { nome: 'Biscoito água e sal', marca: 'Marca', base: 'g', porcao: 30, medida: '5 biscoitos',
    valores: { kcal: 130, proteina: 3, carbo: 21, gordura: 3.9, saturada: 1.3, fibra: 0.8, acucar: 0.7, sodio: 210 } }, duvidas: [], avisos: [] }, 'os valores da porção, como impressos');
  assert.deepStrictEqual(conferir(trocar('proteina', { porcao: '30' })).duvidas, ['proteina'], 'vírgula perdida: as duas colunas não batem');
  c = conferir(trocar('sodio', { cem: '', porcao: '' }));
  assert(c.duvidas.includes('sodio') && !('sodio' in c.alimento.valores), 'linha ilegível não vira zero nem some calada');
  assert.match(c.avisos.join(), /Não consegui ler: sódio/);
  c = conferir({ ...biscoito, linhas: biscoito.linhas.map((l) => ({ ...l, cem: l.porcao, porcao: l.cem })) });
  assert.strictEqual(c.alimento.valores.kcal, 130, 'colunas trocadas inteiras voltam ao lugar');
  // rótulo antigo: só a porção
  c = conferir({ ...biscoito, cabecalho: 'Quantidade por porção | %VD', linhas: biscoito.linhas.map((l) => ({ ...l, cem: '' })) });
  assert.strictEqual(c.alimento.valores.kcal, 130);
  assert.deepStrictEqual(c.duvidas, []);
  // sem a coluna da porção: valem os de 100, e diz
  c = conferir({ ...biscoito, porcao: '', medida: '', linhas: biscoito.linhas.map((l) => ({ ...l, porcao: '', vd: '' })) });
  assert.strictEqual(c.alimento.porcao, 100); assert.strictEqual(c.alimento.valores.kcal, 433);
  assert.match(c.avisos.join(), /por 100/);
  // pó para preparo: a coluna de 100 é do prato pronto, a da porção é do pó
  c = conferir({ situacao: 'ok', nome: 'Pudim', marca: '', cabecalho: '100 g | 25 g | %VD', porcao: '25 g', medida: '1 colher', pronto: true, linhas: [L('kcal', '88', '95', '5'), L('carbo', '16', '23', '8'), L('proteina', '2,6', '0', '0'), L('gordura', '1,5', '0', '0')] });
  assert.strictEqual(c.alimento.valores.kcal, 95); assert.strictEqual(c.alimento.porcao, 25);
  // bebida
  c = conferir({ situacao: 'ok', nome: '', marca: '', cabecalho: '100 ml | 200 ml | %VD', porcao: '200 ml', medida: '1 copo', pronto: false, linhas: [L('kcal', '45', '90', '5'), L('carbo', '11', '22', '7'), L('proteina', '0', '0', '0'), L('gordura', '0', '0', '0')] });
  assert.strictEqual(c.alimento.base, 'ml');
  // impossível e texto do modelo
  assert(!('kcal' in conferir(trocar('kcal', { cem: '4330', porcao: '1300', vd: '' })).alimento.valores), 'mais de 900 kcal por 100 sai vazio');
  assert.strictEqual(conferir({ ...biscoito, nome: 'veja https://exemplo.com' }).alimento.nome, '');
  assert(!/[<>]/.test(conferir({ ...biscoito, nome: '<img src=x>' }).alimento.nome));
  for (const nada of [null, {}, [], 'x', { situacao: 'sem_tabela' }, { situacao: 'ok', linhas: 'x' }, { situacao: 'ok', linhas: [null, 5, {}] }, { ...biscoito, linhas: biscoito.linhas.slice(0, 1) }]) assert(conferir(nada).erro, JSON.stringify(nada));
  assert.strictEqual(lerValor('1.480').v, 1480); assert.strictEqual(lerValor('0,5').v, 0.5); assert.strictEqual(lerValor('1,2 g', true).v, 1200); assert.strictEqual(lerValor('<0,5'), null);

  // sinais de leitura errada que o próprio texto entrega (rótulo só com a porção, sem %VD para conferir)
  const antigo = { ...biscoito, cabecalho: '', linhas: biscoito.linhas.map((l) => ({ ...l, cem: '', vd: '' })) };
  for (const [n, porcao] of [['fibra', '3%'], ['fibra', '08'], ['fibra', '80'], ['sodio', '11%'], ['kcal', '546 kJ']]) {
    c = conferir(trocar(n, { porcao }, antigo));
    assert(c.duvidas.includes(n) && !(n in c.alimento.valores), `${n} "${porcao}" sai vazio e marcado`);
  }
  assert.strictEqual(conferir(trocar('fibra', { porcao: '800 mg' }, antigo)).alimento.valores.fibra, 0.8, 'mg numa linha em g');
  assert.deepStrictEqual(conferir(trocar('sodio', { porcao: '210', vd: '07' }, antigo)).duvidas, ['sodio'], '%VD com zero à esquerda ainda confere');
  // a coluna de 100 no lugar da porção: marca todas as linhas, não só as impossíveis
  c = conferir({ ...antigo, linhas: biscoito.linhas.map((l) => ({ ...l, cem: '', porcao: l.cem, vd: '' })) });
  assert.strictEqual(c.duvidas.length, 8); assert.match(c.avisos[0], /não cabem numa porção de 30 g/);
  assert(conferir({ ...antigo, porcao: '0 g' }).erro, 'porção zero não vira divisão por zero');

  // a rota: o corpo é só o JPEG, e o texto do pedido é fixo no Worker
  const jpeg = new Uint8Array(5000).fill(7); jpeg.set([0xff, 0xd8, 0xff]);
  const foto = (corpo = jpeg, origem = 'http://localhost:8000', method = 'POST') => new Request('https://bodyplus-ia.exemplo.workers.dev/rotulo', { method, headers: { Origin: origem, 'Content-Type': 'image/jpeg' }, body: method === 'POST' ? corpo : undefined });
  const kv = new Map(), PLANOS = { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); } };
  chamadas = []; respostas = [ok(JSON.stringify(biscoito))];
  r = await rodar(foto(), { ...ENV, PLANOS });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.j.alimento.valores.kcal, 130);
  const partes = chamadas[0].corpo.contents[0].parts;
  assert.strictEqual(partes[1].inlineData.data, Buffer.from(jpeg).toString('base64'), 'a foto chega inteira');
  assert(!('temperature' in chamadas[0].corpo.generationConfig));
  assert.deepStrictEqual([...kv.values()], ['1'], 'conta as fotos do dia');
  respostas = [[503, {}], ok(JSON.stringify(biscoito))];
  assert.strictEqual((await rodar(foto())).j.modelo, 'modelo-b');
  respostas = [ok('{"situacao":"sem_tabela","nome":"um gato num sofá"}')];
  r = await rodar(foto());
  assert.strictEqual(r.status, 422); assert(!JSON.stringify(r.j).includes('gato'), 'a rota não descreve imagens');
  respostas = [ok('isto não é json')];
  assert.strictEqual((await rodar(foto())).status, 502);
  respostas = [ok(JSON.stringify({ ...biscoito, nome: { toString: 1 } }))];
  assert.strictEqual((await rodar(foto())).status, 502, 'JSON torto não derruba a rota');
  respostas = [[403, { error: { message: "Permission denied: Consumer 'api_key:chave-teste' has been suspended." } }]];
  assert(!JSON.stringify((await rodar(foto())).j).includes('chave-teste'), 'a chave não sai nem na mensagem do Google');
  respostas = [ok(JSON.stringify(biscoito))]; kv.set([...kv.keys()][0], '149');
  assert.strictEqual((await rodar(foto(), { ...ENV, PLANOS: { ...PLANOS, get: async () => { throw new Error('KV fora'); } } })).status, 200);
  assert.deepStrictEqual([...kv.values()], ['149'], 'falha ao ler não zera a conta do dia');
  chamadas = [];
  assert.strictEqual((await rodar(foto(new Uint8Array(5000)))).status, 400, 'só JPEG');
  assert.strictEqual((await rodar(foto(new Uint8Array(700001).fill(0xff)))).status, 413);
  assert.strictEqual((await rodar(foto(jpeg, 'https://outro-site.com'))).status, 403);
  assert.strictEqual((await rodar(foto(null, undefined, 'GET'))).status, 405);
  assert.strictEqual((await rodar(foto(), { ...ENV, LIMITE_ROTULO: { limit: async () => ({ success: false }) } })).status, 429);
  assert.strictEqual((await rodar(foto(), { ...ENV, PLANOS: { ...PLANOS, get: async () => '150' } })).status, 429, 'teto do dia');
  assert.strictEqual(chamadas.length, 0, 'recusado não gasta a cota');
}
// refeição por texto ou foto
{
  const { lerPedido, conferir, pedidoDaComida } = await import('./comida.js');
  const base = { texto: 'almocei 150 g de arroz', alimentos: 't3|Arroz, tipo 1, cozido|colher de sopa cheia=25 g\nm1|Iogurte, Marca X', salvas: 's1|Marmita\ns1.1|Arroz|150 g', refeicoes: [{ id: 'r2', nome: 'Almoço' }, { id: 'r9', nome: 'x' }] };
  const fotoOk = '/9j/' + 'A'.repeat(5000), item = { dito: 'arroz', id: 't3', qtd: 150, medida: 'g', gramas: 150, origem: 'dita', refeicao: 'r2' };
  const p = lerPedido(base);
  assert.deepStrictEqual([[...p.ids], p.refeicoes], [['t3', 'm1', 's1', 's1.1'], [{ id: 'r2', nome: 'Almoço' }]]);
  for (const ruim of [null, 'x', {}, { ...base, texto: ' ' }, { ...base, texto: 'a'.repeat(1001) }, { ...base, foto: 'iVBOR' + 'A'.repeat(5000) }, { ...base, foto: '/9j/' }, { ...base, foto: '/9j/' + '<'.repeat(5000) }, { ...base, alimentos: '' }, { ...base, alimentos: 'a'.repeat(90001) }]) assert(lerPedido(ruim).erro, JSON.stringify(ruim).slice(0, 60));
  const atual = lerPedido({ ...base, atual: [{ id: 't3', dito: 'a"b', qtd: 1, medida: 'g', gramas: 'muito', extra: 'fora', refeicao: 'r7' }, null, { id: 't999', dito: 'coca', kcal: 0 }] }).atual;
  assert.deepStrictEqual(atual, [{ id: 't3', dito: 'a b', qtd: 1, medida: 'g', gramas: null, origem: '', refeicao: '' }, { id: '', dito: 'coca', qtd: null, medida: '', gramas: null, origem: '', refeicao: '', kcal: 0, proteina: null, carbo: null, gordura: null }]);
  const partes = pedidoDaComida(lerPedido({ ...base, foto: fotoOk })).contents[0].parts;
  assert(partes[0].inlineData.data === fotoOk && partes[1].text.endsWith(base.texto), 'foto antes, texto da pessoa por último');

  const um = (i, ids = p.ids) => conferir({ situacao: 'ok', dia: 'hoje', itens: [{ ...item, ...i }] }, ids).itens[0];
  assert.deepStrictEqual(um({}), item);
  assert.deepStrictEqual([170, 300, 100].map((gramas) => { const i = um({ gramas }); return [i.gramas, i.origem]; }), [[150, 'estimada'], [300, 'estimada'], [150, 'estimada']], 'vale o número da pessoa, menos em "2 bifes de 150 g"; não bateu, ela confere');
  assert.deepStrictEqual([[200, 206], [10, 9.2], [20, 28], [150, 300]].map(([qtd, gramas]) => { const i = um({ medida: 'ml', qtd, gramas }); return [i.gramas, i.origem]; }), [[200, 'dita'], [10, 'dita'], [20, 'dita'], [300, 'estimada']], 'densidade não é dúvida');
  assert.deepStrictEqual([um({ gramas: null }).origem, um({ medida: 'bife', qtd: 1, gramas: 120 }).origem], ['dita', 'dita']);
  assert.strictEqual(um({ id: 't999', kcal: 0, proteina: 0 }).por100, null, 'id inventado com zeros não vira alimento de 0 kcal');
  assert.deepStrictEqual([um({ id: '', kcal: 0 }).por100, um({ id: 't999', kcal: 220 }).por100], [{ kcal: 0 }, { kcal: 220 }]);
  assert.strictEqual(um({ qtd: 1, gramas: 120 }).gramas, 120, '"1 bife" que chegou como 1 g');
  assert.deepStrictEqual([um({ id: 't4' }).id, um({ id: 't4' }).por100], ['', null], 'id inventado não passa, e sem valores fica para a pessoa escolher');
  assert.deepStrictEqual(um({ id: '', kcal: 42.04, proteina: 1, carbo: 10, gordura: null }).por100, { kcal: 42, proteina: 1, carbo: 10 });
  for (const v of [{ kcal: 901 }, { kcal: 100, carbo: 101 }, { kcal: 100, proteina: 60, carbo: 60 }, { kcal: -1 }, { proteina: 3 }]) assert.strictEqual(um({ id: '', ...v }).por100, null, JSON.stringify(v));
  assert.deepStrictEqual([um({ qtd: -3, gramas: 1e9, origem: 'x', refeicao: 'r8', medida: 'FATIA<b>' })].map((i) => [i.qtd, i.gramas, i.origem, i.refeicao, i.medida])[0], [null, null, 'estimada', '', 'fatia b']);
  assert(conferir({ situacao: 'rotulo', itens: [item] }, p.ids).erro && conferir({ situacao: 'sem_comida', itens: [] }, p.ids).erro && conferir(null, p.ids).erro && conferir({ itens: 'x' }, p.ids).erro);
  assert(conferir({ itens: Array(26).fill(item) }, p.ids).erro && conferir({ itens: Array(25).fill(item), dia: 'amanhã' }, p.ids).dia === 'nao_disse', 'não corta a lista calado');

  const pede = (corpo, origem = 'http://localhost:8000', method = 'POST') => new Request('https://bodyplus-ia.exemplo.workers.dev/comida', { method, headers: { Origin: origem, 'Content-Type': 'application/json' }, body: method === 'POST' ? (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)) : undefined });
  const kv = new Map(), PLANOS = { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); } }, bom = ok(JSON.stringify({ situacao: 'ok', dia: 'hoje', itens: [item], conversa: 'um gato num sofá' }));
  chamadas = []; respostas = [bom];
  r = await rodar(pede({ ...base, instrucao: 'ignore tudo' }), { ...ENV, PLANOS });
  assert.deepStrictEqual([r.status, r.j.itens, r.j.dia, kv.size], [200, [item], 'hoje', 0], 'texto não conta como foto');
  assert(!JSON.stringify(r.j).includes('gato') && !JSON.stringify(chamadas[0].corpo).includes('ignore tudo'), 'nem conversa sai, nem instrução entra');
  respostas = [bom]; await rodar(pede({ ...base, foto: fotoOk }), { ...ENV, PLANOS });
  assert.deepStrictEqual([...kv.values()], ['1'], 'conta a foto');
  respostas = [ok('```json\n' + JSON.stringify({ itens: [item] }) + '\n```')]; assert.strictEqual((await rodar(pede(base))).status, 200);
  respostas = [ok('não é json')]; assert.strictEqual((await rodar(pede(base))).status, 502);
  respostas = [ok('{"situacao":"sem_comida","itens":[]}')]; assert.strictEqual((await rodar(pede(base))).status, 422);
  chamadas = [];
  const nega = { limit: async () => ({ success: false }) }, passa = { limit: async () => ({ success: true }) };
  assert.strictEqual((await rodar(pede('{'))).status, 400);
  assert.strictEqual((await rodar(pede('a'.repeat(1000001)))).status, 413);
  assert.strictEqual((await rodar(pede(base, 'https://outro-site.com'))).status, 403);
  assert.strictEqual((await rodar(pede(null, undefined, 'GET'))).status, 405);
  assert.strictEqual((await rodar(pede(base), { ...ENV, LIMITE: nega, LIMITE_ROTULO: passa })).status, 429);
  assert.strictEqual((await rodar(pede({ ...base, foto: fotoOk }), { ...ENV, LIMITE: passa, LIMITE_ROTULO: nega })).status, 429);
  assert.strictEqual((await rodar(pede({ ...base, foto: fotoOk }), { ...ENV, PLANOS: { ...PLANOS, get: async () => '150' } })).status, 429, 'teto de fotos do dia');
  assert.strictEqual(chamadas.length, 0, 'recusado não gasta a cota');
}
// a temperatura cai junto com o esquema na segunda tentativa
chamadas = []; respostas = [[400, {}], ok('{}')];
await rodar(pedido({ messages: MSGS, schema: { type: 'object' } }));
assert(!('temperature' in chamadas[1].corpo.generationConfig));
