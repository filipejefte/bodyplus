/**
 * Body+ · registros
 * =================
 * Guarda o que muda todo dia (peso e, depois, nutrição) separado do plano de treinos: um registro por
 * item, no IndexedDB. Cada um tem {id, tipo, alterado}; apagar deixa uma marca {apagado: true}.
 * Assim dois aparelhos se juntam registro a registro (vale a alteração mais nova), sem perguntar
 * qual versão manter. A nuvem (web/nuvem.js) leva a cópia cifrada.
 *
 * Avisa as telas com o evento "bodyplus:registros" (detail.origem: 'aqui' = mudou nesta aba; 'fora' = nuvem ou outra aba).
 */
(function (raiz) {
  'use strict';

  // ---------------------------------------------------------------------
  // Regras (também rodam no Node: web/teste.js)
  // ---------------------------------------------------------------------
  const valido = (r) => !!r && typeof r === 'object' && typeof r.id === 'string' && !!r.id && typeof r.tipo === 'string' && !Number.isNaN(Date.parse(r.alterado));

  /** `a` vale mais que `b`? A alteração mais nova ganha; no empate, um critério fixo, para os aparelhos escolherem igual. */
  function vence(a, b) {
    if (!b) return true;
    const ta = Date.parse(a.alterado), tb = Date.parse(b.alterado);
    if (ta !== tb) return ta > tb;
    return texto(a) > texto(b);
  }
  const texto = (r) => JSON.stringify(Object.keys(r).sort().map((k) => [k, r[k]]));

  /** Põe no mapa o que for novo ou mais novo; devolve só o que entrou. */
  function juntar(mapa, lista) {
    const entrou = [];
    for (const r of lista || []) {
      if (!valido(r) || !vence(r, mapa.get(r.id))) continue;
      mapa.set(r.id, r);
      entrou.push(r);
    }
    return entrou;
  }

  /** Data da alteração: agora, mas sempre depois da anterior (relógio atrasado não perde a edição). */
  function carimbo(anterior, agora = Date.now()) {
    const antes = anterior ? Date.parse(anterior.alterado) : 0;
    return new Date(Math.max(agora, antes + 1)).toISOString();
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { valido, vence, juntar, carimbo }; return; }

  // ---------------------------------------------------------------------
  // Navegador: memória + IndexedDB
  // ---------------------------------------------------------------------
  const mapa = new Map();
  let banco = null;       // null = não abriu (navegação privada, por exemplo): fica só na memória
  let pediuEspaco = false;
  const canal = 'BroadcastChannel' in raiz ? new BroadcastChannel('bodyplus:registros') : null;   // outras abas abertas

  const avisar = (origem) => document.dispatchEvent(new CustomEvent('bodyplus:registros', { detail: { origem } }));

  function abrir() {
    return new Promise((ok, erro) => {
      const p = indexedDB.open('bodyplus', 1);
      p.onupgradeneeded = () => p.result.createObjectStore('registros', { keyPath: 'id' });
      p.onsuccess = () => ok(p.result);
      p.onerror = () => erro(p.error);
    });
  }
  const lerTudo = () => new Promise((ok, erro) => {
    const p = banco.transaction('registros').objectStore('registros').getAll();
    p.onsuccess = () => ok(p.result);
    p.onerror = () => erro(p.error);
  });
  /** Grava numa transação só: ou entram todos, ou nenhum. Compara com o disco: outra aba pode ter gravado algo mais novo. */
  function gravar(lista) {
    if (!lista.length) return Promise.resolve();
    if (!banco) return Promise.reject(new Error('este navegador não deixou guardar dados'));
    return new Promise((ok, erro) => {
      const t = banco.transaction('registros', 'readwrite');
      const loja = t.objectStore('registros');
      lista.forEach((r) => { const p = loja.get(r.id); p.onsuccess = () => { if (vence(r, p.result)) loja.put(r); }; });
      t.oncomplete = () => ok();
      t.onerror = t.onabort = () => erro(t.error || new Error('a gravação foi interrompida'));
    });
  }

  const pronto = (async () => {
    try {
      banco = await abrir();
      juntar(mapa, await lerTudo());
    } catch (e) { console.error('Body+ registros:', e); banco = null; }
  })();

  if (canal) canal.onmessage = (e) => { if (juntar(mapa, e.data).length) avisar('fora'); };

  /** Grava antes de mostrar: se o navegador recusar, a tela não finge que salvou. */
  async function aplicar(lista, origem) {
    await gravar(lista);
    juntar(mapa, lista);
    if (canal) canal.postMessage(lista);
    avisar(origem);
  }

  const API = {
    pronto,
    guardando: () => !!banco,
    /** Um registro vivo, ou undefined. */
    um: (id) => { const r = mapa.get(id); return r && !r.apagado ? r : undefined; },
    /** Registros vivos de um tipo. */
    lista: (tipo) => [...mapa.values()].filter((r) => r.tipo === tipo && !r.apagado),
    /** Tudo, com as marcas de apagado (é o que a nuvem leva). */
    tudo: () => [...mapa.values()],
    async salvar(...novos) {
      await pronto;
      // `semente`: data antiga para a cópia automática (ficha do Open Food Facts), que não pode passar por cima do que a pessoa editou em outro aparelho
      await aplicar(novos.map(({ semente, ...r }) => ({ ...r, alterado: semente && !mapa.has(r.id) ? semente : carimbo(mapa.get(r.id)) })), 'aqui');
      if (!pediuEspaco && navigator.storage && navigator.storage.persist) {   // pede para o navegador não limpar sozinho
        pediuEspaco = true;
        navigator.storage.persist().catch(() => {});
      }
    },
    async apagar(id) {
      await pronto;
      const r = mapa.get(id);
      if (r && !r.apagado) await aplicar([{ id, tipo: r.tipo, apagado: true, alterado: carimbo(r) }], 'aqui');
    },
    /** Junta os registros vindos de fora (nuvem ou atalho); devolve os que trouxeram novidade. */
    async receber(lista) {
      await pronto;
      const entrou = (lista || []).filter((r) => valido(r) && vence(r, mapa.get(r.id)));
      if (entrou.length) await aplicar(entrou, 'fora');
      return entrou;
    },
    /** Este aparelho tem algo que a lista (da nuvem) não tem? */
    temNovidade(lista) {
      const la = new Map((lista || []).map((r) => [r.id, r]));
      return [...mapa.values()].some((r) => vence(r, la.get(r.id)));
    },
  };
  raiz.BodyRegistros = API;
})(typeof window !== 'undefined' ? window : globalThis);
