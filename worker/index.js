/**
 * Body+ · assistente (Cloudflare Worker)
 * ======================================
 * Guarda a chave do Gemini e repassa os pedidos do assistente da página. A
 * chave nunca vai para o navegador: ela fica como "secret" no Cloudflare
 * (npx wrangler secret put GEMINI_API_KEY).
 *
 * Recebe  POST {messages: [{role: system|user|assistant, content}], schema}
 * Devolve {texto} (o JSON que o modelo escreveu) ou {erro}.
 *
 * Proteções: só aceita os endereços de ORIGENS, limita pedidos por pessoa
 * (binding LIMITE, se existir), corta pedidos grandes e não guarda nada.
 *
 * Nuvem (/plano/<id>): guarda o plano de cada pessoa no KV (binding PLANOS).
 * Chega CIFRADO pela página, com uma chave tirada do código da pessoa: aqui só
 * passa um bloco ilegível, e o id é um hash do código (o código não chega).
 *   GET    → {dados, versao, em}           (404 se não existe)
 *   PUT    {base, dados} → {versao, em}     (409 se outro aparelho salvou antes)
 *   DELETE → {ok}
 *
 * Refeição por texto ou foto (/comida): devolve a lista de alimentos e quantidades, conferida. Veja worker/comida.js.
 *
 * Foto do rótulo (/rotulo): recebe um JPEG e devolve os valores da tabela nutricional, conferidos. Veja worker/rotulo.js.
 *
 * Pesagem automática (/peso/<token>): recebe o peso de um atalho do iPhone. Veja worker/peso.js.
 */
import { paraGemini, perguntar } from './gemini.js';
import { comida } from './comida.js';
import { peso } from './peso.js';
import { rotulo } from './rotulo.js';

const MAX_CORPO = 150000;   // caracteres do pedido (o contexto de treinos cabe com folga)
const MAX_PLANO = 1500000;  // caracteres do plano cifrado (um plano grande comprimido fica em ~50 kB)
const MAX_MENSAGENS = 30;

export default {
  async fetch(req, env) {
    const origem = req.headers.get('Origin') || '';
    const permitidas = String(env.ORIGENS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const cors = permitidas.includes(origem) ? { 'Access-Control-Allow-Origin': origem, Vary: 'Origin' } : null;
    const responder = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...(cors || {}) } });

    if (req.method === 'OPTIONS') {
      if (!cors) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Max-Age': '86400' } });
    }
    const caminho = new URL(req.url).pathname;
    const caixa = caminho.match(/^\/peso\/([^/]*)$/);
    // o atalho do iPhone não é uma página: chega sem Origin. Outro site no navegador manda Origin e continua barrado.
    if (caixa && (cors || (!origem && req.method === 'POST'))) return peso(req, env, caixa[1], responder);
    if (!cors) return responder(403, { erro: 'endereço não permitido' });
    const rota = caminho.match(/^\/plano\/([^/]*)$/);
    if (rota) return plano(req, env, rota[1], responder);
    if (caminho === '/comida') return comida(req, env, responder, perguntar);
    if (caminho === '/rotulo') return rotulo(req, env, responder, perguntar);
    if (req.method !== 'POST') return responder(405, { erro: 'use POST' });
    if (!env.GEMINI_API_KEY) return responder(500, { erro: 'a chave do Gemini não foi configurada no Worker' });

    if (env.LIMITE) {
      const { success } = await env.LIMITE.limit({ key: req.headers.get('CF-Connecting-IP') || 'sem-ip' });
      if (!success) return responder(429, { erro: 'muitas perguntas seguidas — espere um minuto' });
    }

    const bruto = await req.text();
    if (bruto.length > MAX_CORPO) return responder(413, { erro: 'pedido grande demais' });
    let pedido;
    try { pedido = JSON.parse(bruto); } catch (e) { return responder(400, { erro: 'pedido inválido' }); }
    const mensagens = Array.isArray(pedido.messages) ? pedido.messages.slice(-MAX_MENSAGENS) : [];
    if (!mensagens.some((m) => m && m.role === 'user')) return responder(400, { erro: 'pedido sem pergunta' });

    const r = await perguntar(env, () => paraGemini(mensagens, pedido.schema));
    return r.erro ? responder(r.status, { erro: r.erro }) : responder(200, { texto: r.texto, modelo: r.modelo, falhas: r.falhas });
  },
};

/**
 * Nuvem: o plano cifrado de uma pessoa, guardado no KV sob o id (hash do código dela).
 * A versão sobe a cada gravação; quem grava diz em qual versão se baseou, e se outro
 * aparelho gravou antes a resposta é 409 (a página pergunta qual manter: nada se perde calado).
 * ponytail: o KV é eventualmente consistente (até ~60 s entre regiões); para uma pessoa
 * trocando de aparelho basta. Muita gente editando o mesmo plano ao mesmo tempo pediria Durable Objects.
 */
async function plano(req, env, id, responder) {
  if (!/^[0-9a-f]{64}$/.test(id)) return responder(400, { erro: 'código inválido' });
  if (!env.PLANOS) return responder(500, { erro: 'a nuvem não foi configurada no Worker (KV PLANOS)' });
  if (env.LIMITE_PLANO) {
    const { success } = await env.LIMITE_PLANO.limit({ key: req.headers.get('CF-Connecting-IP') || 'sem-ip' });
    if (!success) return responder(429, { erro: 'muitas gravações seguidas — espere um minuto' });
  }
  if (req.method === 'GET') {
    const { value, metadata } = await env.PLANOS.getWithMetadata(id);
    if (value === null) return responder(404, { erro: 'nenhum plano salvo com esse código' });
    return responder(200, { dados: value, versao: (metadata && metadata.versao) || 1, em: metadata && metadata.em });
  }
  if (req.method === 'DELETE') {
    await env.PLANOS.delete(id);
    return responder(200, { ok: true });
  }
  if (req.method !== 'PUT') return responder(405, { erro: 'use GET, PUT ou DELETE' });
  const bruto = await req.text();
  if (bruto.length > MAX_PLANO) return responder(413, { erro: 'plano grande demais para a nuvem' });
  let corpo;
  try { corpo = JSON.parse(bruto); } catch (e) { return responder(400, { erro: 'pedido inválido' }); }
  if (!Number.isInteger(corpo.base) || corpo.base < 0 || typeof corpo.dados !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(corpo.dados)) {
    return responder(400, { erro: 'pedido inválido' });
  }
  const { metadata } = await env.PLANOS.getWithMetadata(id);
  const versao = (metadata && metadata.versao) || 0;
  if (corpo.base !== versao) return responder(409, { erro: 'o plano mudou em outro aparelho', versao });
  const nova = { versao: versao + 1, em: new Date().toISOString() };
  await env.PLANOS.put(id, corpo.dados, { metadata: nova });
  return responder(200, nova);
}
