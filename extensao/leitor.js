/**
 * Body+ · leitura dos treinos feitos (roda na aba do Garmin Connect)
 * ==================================================================
 * Só lê: a lista de atividades de um intervalo de datas, com as calorias de cada uma. Não grava nem apaga nada no Garmin.
 *   GET /activitylist-service/activities/search/activities?startDate&endDate&start&limit
 * O token da sessão é o mesmo do envio: garmin.js guarda quando o próprio app do Garmin faz as chamadas dele.
 *
 * `thLer` é levada para a aba por chrome.scripting: NÃO pode usar nada de fora dela.
 * Devolve {ok, atividades: [{id, pai, nome, tipo, inicio, seg, metros, kcal, repouso}]} ou {ok: false, sessao?, erro}.
 */
(function (raiz) {
  'use strict';

  async function thLer(desde, ate) {
    const POR_VEZ = 100;
    const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      if (location.hostname !== 'connect.garmin.com') return { ok: false, sessao: true, erro: 'a aba não está no Garmin Connect' };
      for (let i = 0; i < 30 && !window.__thCsrf; i++) {   // até 15 s para o app fazer a primeira chamada
        const meta = document.querySelector('meta[name="csrf-token"]');
        if (meta && meta.content) window.__thCsrf = meta.content; else await dorme(500);
      }
      const atividades = [];
      for (let pagina = 0; pagina < 5; pagina++) {
        const q = new URLSearchParams({ startDate: desde, endDate: ate, start: String(pagina * POR_VEZ), limit: String(POR_VEZ) });
        const r = await fetch(location.origin + '/gc-api/activitylist-service/activities/search/activities?' + q, {
          headers: window.__thCsrf ? { 'connect-csrf-token': window.__thCsrf } : {}, credentials: 'include', signal: AbortSignal.timeout(12000), __th: true,
        });
        if (r.status === 401 || r.status === 403) return { ok: false, sessao: true, erro: 'a sessão do Garmin expirou' };
        if (!r.ok) return { ok: false, erro: 'o Garmin respondeu ' + r.status };
        if (!(r.headers.get('content-type') || '').includes('json')) return { ok: false, sessao: true, erro: 'o Garmin não devolveu os treinos' };
        const lista = await r.json();
        // sem a certeza de que isto é a lista, melhor parar: lista vazia quer dizer "não houve treino" e muda a meta
        if (!Array.isArray(lista) || lista.some((a) => !a || !/^\d{4}-\d\d-\d\d/.test(a.startTimeLocal || ''))) return { ok: false, erro: 'o Garmin mudou o formato da lista de atividades' };
        for (const a of lista) {
          atividades.push({ id: a.activityId, pai: a.parentId || null, nome: a.activityName || '', tipo: (a.activityType && a.activityType.typeKey) || '', inicio: a.startTimeLocal,
            seg: a.duration, metros: a.distance, kcal: a.calories, repouso: a.bmrCalories });
        }
        if (lista.length < POR_VEZ) return { ok: true, atividades };
      }
      return { ok: false, erro: 'há atividades demais nesse intervalo' };
    } catch (e) {
      return { ok: false, erro: e && e.name === 'TimeoutError' ? 'o Garmin demorou demais para responder' : 'a leitura falhou (' + ((e && e.message) || e) + ')' };
    }
  }

  const API = { thLer };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else raiz.THLeitor = API;
})(typeof window !== 'undefined' ? window : globalThis);
