/**
 * Pesagem automática (/peso/<token>)
 * ==================================
 * Um atalho do iPhone lê o peso no app Saúde e manda para cá; a página busca quando abre.
 *   POST   {peso, data} → {ok, data, kg}      (o atalho; não manda Origin)
 *   GET    → {pesagens: [{data, kg, em}]}     (a página)
 *   DELETE → {ok}
 *
 * O token (64 hex) sai do código da pessoa, na página: quem não tem o endereço não acha a caixa.
 * No KV ela fica cifrada com uma chave tirada do token, sob um hash dele, e o token não é guardado:
 * quem só olha o KV não lê nada. (O peso passa aberto pelo Worker ao chegar e ao ser lido.)
 *
 * `em` é a hora em que o valor chegou: entre dois envios do mesmo dia, vale o último. Repetir o mesmo peso não muda nada.
 * ponytail: ler-juntar-gravar no KV; dois envios no mesmo segundo podem perder um. Uma pessoa, um atalho: basta.
 */
const DIAS = 30;            // pesagem mais velha não entra nem sai; a caixa expira nesse prazo depois do último peso novo
const DIA_MS = 864e5;
const MAX_CORPO = 2000;
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const enc = new TextEncoder();

/** 72.4000015, "72,4", "72,4 kg" → 72.4; o que não for um peso em quilos → null. */
export function lerKg(v) {
  const m = String(v ?? '').trim().match(/^(\d{1,3}(?:[.,]\d+)?)\s*(?:kg)?$/i);
  const kg = m ? Math.round(Number(m[1].replace(',', '.')) * 10) / 10 : 0;
  return kg >= 20 && kg <= 400 ? kg : null;
}

/** "2026-12-24T07:10:00-03:00", "24/12/2026 07:10" ou "24 de dez. de 2026 às 07:10" → "2026-12-24" (o dia de quem pesou). */
export function lerData(v) {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();   // o iPhone usa espaços especiais
  let a, m, d, x;
  if ((x = s.match(/^(\d{4})-(\d{2})-(\d{2})(?!\d)/))) [, a, m, d] = x;
  else if ((x = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/))) [, d, m, a] = x;
  else if ((x = s.match(/^(\d{1,2}) de ([a-zç]{3})[a-zç]*\.? de (\d{4})(?!\d)/))) { [, d, m, a] = x; m = MESES.indexOf(m) + 1; }
  if (!x) return null;
  const iso = `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const t = Date.parse(iso + 'T00:00:00Z');
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
}

const hash = async (txt) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(txt)));

export async function peso(req, env, token, responder) {
  if (!/^[0-9a-f]{64}$/.test(token)) return responder(400, { erro: 'endereço incompleto: copie de novo no Body+' });
  if (!env.PLANOS) return responder(500, { erro: 'a nuvem não foi configurada no Worker (KV PLANOS)' });
  if (env.LIMITE_PLANO) {
    const { success } = await env.LIMITE_PLANO.limit({ key: req.headers.get('CF-Connecting-IP') || 'sem-ip' });
    if (!success) return responder(429, { erro: 'muitos envios seguidos — espere um minuto' });
  }
  const id = 'caixa:' + [...(await hash('bodyplus:caixa:id:' + token))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (req.method === 'DELETE') { await env.PLANOS.delete(id); return responder(200, { ok: true }); }
  if (req.method !== 'GET' && req.method !== 'POST') return responder(405, { erro: 'use POST' });

  let novo = null;
  if (req.method === 'POST') {
    const bruto = await req.text();
    let corpo = null;
    try { corpo = bruto.length <= MAX_CORPO ? JSON.parse(bruto) : null; } catch (e) { /* cai no erro abaixo */ }
    if (!corpo || typeof corpo !== 'object') return responder(400, { erro: 'mande um JSON com os campos "peso" e "data"' });
    novo = { data: lerData(corpo.data), kg: lerKg(corpo.peso) };
    if (novo.kg === null) return responder(400, { erro: `não entendi o peso "${String(corpo.peso ?? '').slice(0, 40)}": mande em quilos` });
    if (!novo.data) return responder(400, { erro: `não entendi a data "${String(corpo.data ?? '').slice(0, 40)}": use o formato AAAA-MM-DD` });
    const idade = Date.now() - Date.parse(novo.data + 'T00:00:00Z');
    if (idade < -DIA_MS) return responder(400, { erro: 'a data está no futuro' });
    if (idade > DIAS * DIA_MS) return responder(400, { erro: `a última pesagem é de ${novo.data}, há mais de ${DIAS} dias` });
  }

  const chave = await crypto.subtle.importKey('raw', await hash('bodyplus:caixa:chave:' + token), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const { value } = await env.PLANOS.getWithMetadata(id);
  let pesagens = [];
  if (value) {
    try {
      const b = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
      pesagens = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, chave, b.subarray(12))));
    } catch (e) { pesagens = []; }              // bloco estragado: recomeça vazio, em vez de travar os envios até expirar
  }
  const corte = new Date(Date.now() - DIAS * DIA_MS).toISOString().slice(0, 10);
  pesagens = pesagens.filter((p) => p.data >= corte);
  if (!novo) return responder(200, { pesagens });

  const antes = pesagens.find((p) => p.data === novo.data);
  if (!antes || antes.kg !== novo.kg) {
    pesagens = [...pesagens.filter((p) => p.data !== novo.data), { ...novo, em: new Date().toISOString() }];
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, enc.encode(JSON.stringify(pesagens))));
    await env.PLANOS.put(id, btoa(String.fromCharCode(...iv, ...ct)), { metadata: {}, expirationTtl: DIAS * 86400 });
  }
  return responder(200, { ok: true, ...novo });
}
