/**
 * Body+ · nuvem
 * =============
 * Guarda o plano no Worker do projeto (worker/, KV PLANOS) para abrir igual no
 * celular ou em outro computador. Salva sozinho a cada mudança.
 *
 * Privacidade: a pessoa recebe um código de 24 letras/números (120 bits). Dele
 * saem, aqui no navegador, o id (hash) e a chave AES-GCM. O plano vai comprimido e
 * CIFRADO: o Worker e o Cloudflare só veem um bloco ilegível sob um hash. Sem o
 * código ninguém lê o plano — nem quem mantém o Body+ — e também não há como recuperá-lo.
 *
 * Conflito: cada gravação diz em qual versão se baseou; se outro aparelho gravou antes,
 * a página pergunta qual manter (nada se perde calado).
 *
 * Registros (web/registros.js: peso e, depois, nutrição) vão num segundo bloco cifrado, com id e
 * chave próprios tirados do mesmo código. Esse não pergunta nada: junta registro a registro.
 */
(function (raiz) {
  'use strict';

  // ---------------------------------------------------------------------
  // Código, chave e cifra (também roda no Node: web/teste.js)
  // ---------------------------------------------------------------------
  const LETRAS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // Crockford: sem I, L, O e U (não se confundem ao digitar)
  const enc = new TextEncoder();

  function base32(bytes) {
    let val = 0, bits = 0, out = '';
    for (const b of bytes) {
      val = ((val << 8) | b) & 0xffff; bits += 8;
      while (bits >= 5) { out += LETRAS[(val >>> (bits - 5)) & 31]; bits -= 5; }
    }
    return bits ? out + LETRAS[(val << (5 - bits)) & 31] : out;
  }
  const novoCodigo = () => base32(crypto.getRandomValues(new Uint8Array(15)));   // 120 bits = 24 caracteres
  /** O que a pessoa digitou → só as 24 letras (O vira 0; I e L viram 1; traços e espaços saem). */
  const normalizar = (c) => String(c || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
  const valido = (c) => { const n = normalizar(c); return n.length === 24 && [...n].every((ch) => LETRAS.includes(ch)); };
  const formatar = (c) => normalizar(c).match(/.{1,4}/g).join('-');

  /** Código → {id: hash hex para o Worker, chave: AES-GCM}. Separados por prefixo: um não revela o outro. Sem `bloco` = plano. */
  async function derivar(codigo, bloco) {
    const n = (bloco ? bloco + ':' : '') + normalizar(codigo);
    const h = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
    const id = [...(await h('bodyplus:id:' + n))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const chave = await crypto.subtle.importKey('raw', await h('bodyplus:chave:' + n), 'AES-GCM', false, ['encrypt', 'decrypt']);
    return { id, chave };
  }

  const comprimir = async (txt) => new Uint8Array(await new Response(new Blob([txt]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  const descomprimir = async (bytes) => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  function paraB64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const deB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  /** texto → base64(iv de 12 bytes + gzip cifrado). */
  async function cifrar(chave, texto) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, await comprimir(texto)));
    const tudo = new Uint8Array(12 + ct.length);
    tudo.set(iv); tudo.set(ct, 12);
    return paraB64(tudo);
  }
  async function decifrar(chave, b64) {
    const tudo = deB64(b64);
    const claro = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: tudo.subarray(0, 12) }, chave, tudo.subarray(12));
    return descomprimir(new Uint8Array(claro));
  }

  /**
   * Peso que chegou do iPhone → registro. A data de alteração fica na véspera da pesagem, mais 1 ms por segundo até a
   * chegada: entre dois envios vale o último, e o que a pessoa fez à mão naquele dia (digitar, importar, apagar) vale
   * mais do que qualquer envio, em todos os aparelhos e sem depender do relógio deles.
   */
  function registroDoPeso({ data, kg, em }) {
    const vespera = Date.parse(data + 'T00:00:00Z') - 864e5;
    const alterado = new Date(vespera + Math.max(0, Math.floor((Date.parse(em) - vespera) / 1000))).toISOString();
    return { id: 'peso:' + data, tipo: 'peso', data, kg, fonte: 'saude', alterado };
  }

  const API = { novoCodigo, normalizar, valido, formatar, derivar, cifrar, decifrar, registroDoPeso };
  if (typeof module !== 'undefined' && module.exports) { module.exports = API; return; }
  raiz.BodyNuvem = API;

  // ---------------------------------------------------------------------
  // Sincronização (só no navegador)
  // ---------------------------------------------------------------------
  const A = raiz.BodyApp, R = raiz.BodyRegistros;
  const $ = (s) => document.querySelector(s);
  const CHAVE_LS = 'bodyplus:nuvem';           // {codigo, versao, pendente, em} — só neste aparelho
  const ESPERA_MS = 3000;                      // junta várias edições seguidas numa gravação
  // O plano que a nuvem tirou deste aparelho (ao abrir um código ou escolher "usar a da nuvem"), para voltar atrás.
  // ponytail: só a última troca, por 7 dias; histórico de versões se um dia precisar ir mais longe.
  const CHAVE_ANTES = 'bodyplus:nuvem-antes';  // {estado, conf, em}
  const VALE_ANTES_MS = 7 * 864e5;
  let antesTxt = null;                         // cópia na memória caso o navegador não tenha espaço para guardar
  const GUARDADO = ' O plano anterior ficou guardado em ⋯ → Salvar na nuvem.';
  let enviando = null, entrando = false;       // a conf cujo plano está subindo agora; abrindo um código
  let conf = ler();
  let cred = null;                             // {codigo, id, chave}, derivados do código uma vez
  let timer = null, ocupado = false, aplicando = false, conflito = false, conferindo = false;
  let situacao = conf ? (conf.pendente ? 'pendente' : 'salvo') : 'desligada', detalhe = '';

  function ler() {
    try {
      const c = JSON.parse(localStorage.getItem(CHAVE_LS) || 'null');
      if (c && !Number.isInteger(c.versao)) c.versao = 0;
      return c;
    } catch (e) { return null; }
  }
  function guardar() {
    // enquanto o plano sobe, no disco ele continua pendente: se a página fechar no meio, a próxima abertura manda de novo
    try { if (conf) localStorage.setItem(CHAVE_LS, JSON.stringify({ ...conf, pendente: conf.pendente || enviando === conf })); else localStorage.removeItem(CHAVE_LS); } catch (e) { /* ok */ }
    render();
    document.dispatchEvent(new CustomEvent('bodyplus:nuvem'));
  }
  function lerAntes() {
    try {
      const a = JSON.parse(antesTxt || localStorage.getItem(CHAVE_ANTES) || 'null');
      return a && Date.now() - Date.parse(a.em) < VALE_ANTES_MS ? a : null;
    } catch (e) { return null; }
  }
  /** Antes de trocar o plano deste aparelho pelo da nuvem: guarda o daqui. Devolve se havia o que guardar. */
  function guardarAntes(confAntes) {
    if (!A.temTreinos()) return false;
    antesTxt = JSON.stringify({ estado: A.estado(), conf: confAntes && { ...confAntes }, em: new Date().toISOString() });
    try { localStorage.setItem(CHAVE_ANTES, antesTxt); } catch (e) { /* sem espaço: fica só na memória */ }
    return true;
  }
  function voltarAntes() {
    const a = lerAntes();
    if (!a) return;
    const mesmaNuvem = a.conf && conf && a.conf.codigo === conf.codigo;   // trocou no conflito: continua nesta nuvem
    const aviso = mesmaNuvem ? 'Ele volta para a nuvem e substitui o de lá nos outros aparelhos.'
      : a.conf ? 'Este aparelho volta para a nuvem em que estava antes.'
      : 'Este aparelho sai da nuvem; o plano de lá continua para os outros aparelhos.';
    if (!confirm(`Voltar ao plano que estava neste aparelho antes de ${hora(a.em)}? ${aviso} O que mudou aqui depois disso se perde.`)) return;
    clearTimeout(timer);
    if (!mesmaNuvem) { conf = a.conf; cred = null; viuPlano = viuRegistros = false; }
    if (conf) conf.pendente = true;
    situacao = conf ? 'pendente' : 'desligada';
    antesTxt = null;
    try { localStorage.removeItem(CHAVE_ANTES); } catch (e) { /* ok */ }
    A.substituir(a.estado);                    // salva no navegador; com a nuvem ligada, sobe sozinho
    guardar();
    if (conf) { agendar(500); agendarRegistros(1500); }
    A.toast('Pronto: voltou o plano que estava neste aparelho.', 4000);
  }
  async function credenciais(codigo = conf.codigo) {
    if (cred && cred.codigo === codigo) return cred;
    const nova = { codigo, ...(await derivar(codigo)) };
    return (cred = nova);
  }
  const linkDe = (codigo) => `${location.origin}${location.pathname}#nuvem=${formatar(codigo)}`;
  const hora = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

  async function pedir(metodo, corpo, keepalive, idDe, rota = 'plano') {
    const id = idDe || (await credenciais()).id;
    let r;
    try {
      r = await fetch(`${A.WORKER}/${rota}/${id}`, {
        method: metodo, keepalive: !!keepalive,
        headers: corpo ? { 'Content-Type': 'application/json' } : undefined,
        body: corpo ? JSON.stringify(corpo) : undefined,
      });
    } catch (e) { throw new Error('sem conexão com a nuvem'); }
    return { status: r.status, j: await r.json().catch(() => ({})) };
  }

  /** O plano da nuvem: {estado, versao, em}, ou null se não há nada com esse código. */
  async function baixar(codigo = conf.codigo) {
    const { id, chave } = await credenciais(codigo);
    const r = await pedir('GET', null, false, id);
    if (r.status === 404) return null;
    if (r.status !== 200) throw new Error(r.j.erro || 'a nuvem respondeu ' + r.status);
    let estado;
    try { estado = JSON.parse(await decifrar(chave, r.j.dados)); } catch (e) { throw new Error('não consegui abrir o plano da nuvem com esse código'); }
    return { estado, versao: r.j.versao, em: r.j.em };
  }

  function aplicarRemoto(r) {
    aplicando = true;                          // a troca salva no navegador: não é edição para mandar de volta
    try { A.substituir(r.estado); } finally { aplicando = false; }
    Object.assign(conf, { versao: r.versao, em: r.em, pendente: false });
    situacao = 'salvo'; viuPlano = true;
    guardar();
  }

  function agendar(ms) { clearTimeout(timer); timer = setTimeout(() => enviar(), ms); }

  async function enviar(keepalive) {
    if (!conf || !conf.pendente || ocupado || conflito) return;
    const minha = conf;                        // desligou ou trocou de código no meio: a resposta não vale mais
    ocupado = true; enviando = minha; situacao = 'salvando'; render();
    conf.pendente = false;                     // se mudar durante o envio, volta a true e sai outra gravação
    let deuCerto = false;
    try {
      const { id, chave } = await credenciais();
      const dados = await cifrar(chave, JSON.stringify(A.estado()));
      if (conf !== minha) return;
      const r = await pedir('PUT', { base: conf.versao, dados }, keepalive && dados.length < 60000, id);
      if (conf !== minha) return;
      if (r.status === 409) { conf.pendente = true; guardar(); ocupado = false; return resolverConflito(r.j.versao); }
      if (r.status !== 200) throw new Error(r.j.erro || 'a nuvem respondeu ' + r.status);
      if (!Number.isInteger(r.j.versao)) throw new Error('resposta incompleta da nuvem');
      Object.assign(conf, { versao: r.j.versao, em: r.j.em });
      situacao = 'salvo'; deuCerto = viuPlano = true;
    } catch (e) {
      if (conf !== minha) return;
      conf.pendente = true; situacao = 'erro'; detalhe = e.message;
      agendar(30000);                          // tenta de novo sozinho
    } finally {
      ocupado = false; enviando = null;
      guardar();
      if (conf && conf.pendente && (deuCerto || conf !== minha)) agendar(1000);
    }
  }

  // ---------------------------------------------------------------------
  // Registros: baixa, junta e devolve o que faltava lá
  // ponytail: um bloco só com tudo. Com 16 alimentos por dia dá uns 380 mil caracteres por ano (medido), e o
  // Worker aceita 1,5 milhão: dividir por ano antes de o diário completar três.
  // ---------------------------------------------------------------------
  let regSituacao = 'salvo', regDetalhe = '', regTimer = null, regOcupado = false, regDeNovo = false, regEmCurso = null;
  let viuPlano = false, viuRegistros = false; // já conferiu cada um com a nuvem desde que a página abriu ou voltou para a frente
  let regPendente = false;                    // algo mudou aqui e ainda não entrou num envio
  function agendarRegistros(ms) { clearTimeout(regTimer); regTimer = setTimeout(sincronizarRegistros, ms); }

  // Pesagem automática: o atalho do iPhone deixa o peso numa caixa do Worker (worker/peso.js), num endereço
  // tirado do mesmo código. Ligada ou não fica num registro por endereço: trocar de código não a deixa "ligada" à toa.
  const tokenPeso = async (codigo) => (await derivar(codigo, 'caixa')).id;
  const idAuto = (token) => 'auto:' + token.slice(0, 12);
  let caixa = { codigo: '', ultimo: null, erro: '' };   // o que a última busca trouxe
  let recebidos = 0, pesoTimer = null;                  // quantos pesos do iPhone entraram desde que a página abriu
  const erroPeso = () => (conf && caixa.codigo === conf.codigo ? caixa.erro : '');
  /** Nunca lança: um problema só aqui não pode segurar o envio das outras pesagens. */
  async function buscarPesos(codigo) {
    const token = await tokenPeso(codigo);
    if (!(R.um(idAuto(token)) || {}).ligada) { caixa = { codigo, ultimo: null, erro: '' }; return; }
    try {
      const r = await pedir('GET', null, false, token, 'peso');
      if (r.status !== 200) throw new Error(r.j.erro || 'a nuvem respondeu ' + r.status);
      if (!conf || conf.codigo !== codigo) return;
      caixa = { codigo, erro: '', ultimo: r.j.pesagens.reduce((a, p) => (!a || p.data > a.data ? p : a), null) };
      const novos = await R.receber(r.j.pesagens.map(registroDoPeso));
      recebidos += novos.length;
      if (novos.length) A.toast(novos.length === 1 ? `Peso recebido do iPhone: ${novos[0].kg.toLocaleString('pt-BR', { minimumFractionDigits: 1 })} kg.` : `${novos.length} pesagens recebidas do iPhone.`, 4000);
    } catch (e) { caixa = { codigo, ultimo: caixa.codigo === codigo ? caixa.ultimo : null, erro: e.message }; }
  }

  function sincronizarRegistros() {
    clearTimeout(regTimer);
    if (!conf) return Promise.resolve();
    if (regOcupado) { regDeNovo = true; return regEmCurso; }
    return (regEmCurso = rodarRegistros());
  }
  async function rodarRegistros() {
    regOcupado = true; regDeNovo = false;
    const codigo = conf.codigo, mudou = () => !conf || conf.codigo !== codigo;   // desligou ou trocou de código no meio
    try {
      await R.pronto;
      const { id, chave } = await derivar(codigo, 'registros');
      for (let vez = 0; ; vez++) {
        const r = await pedir('GET', null, false, id);
        if (mudou()) return;
        if (r.status === 404 && conf.registros) {   // já existiu: outro aparelho pode ter apagado a nuvem; confere antes de recriar
          const plano = await pedir('GET');
          if (mudou()) return;
          if (plano.status === 404) { regSituacao = 'salvo'; setTimeout(conferir); return; }
          if (plano.status !== 200) throw new Error(plano.j.erro || 'a nuvem respondeu ' + plano.status);
        }
        if (r.status !== 200 && r.status !== 404) throw new Error(r.j.erro || 'a nuvem respondeu ' + r.status);
        let la = [], versao = 0;
        if (r.status === 200) {
          versao = r.j.versao;
          try { la = JSON.parse(await decifrar(chave, r.j.dados)).registros; } catch (e) { throw new Error('não consegui abrir os registros da nuvem'); }
          if (!Array.isArray(la)) throw new Error('registros da nuvem em formato desconhecido');
          if (mudou()) return;
          await R.receber(la);
        }
        await buscarPesos(codigo);
        regPendente = false;
        if (R.temNovidade(la)) {
          regSituacao = 'salvando'; render();
          const dados = await cifrar(chave, JSON.stringify({ registros: R.tudo() }));
          if (mudou()) return;
          const p = await pedir('PUT', { base: versao, dados }, false, id);
          if (p.status === 409 && vez < 4) continue;   // outro aparelho gravou agora: junta de novo
          if (p.status !== 200) throw new Error(p.j.erro || 'a nuvem respondeu ' + p.status);
          versao = p.j.versao;
        }
        if (mudou()) return;
        if (conf.registros !== versao) { conf.registros = versao; guardar(); }
        break;
      }
      regSituacao = regPendente ? 'pendente' : 'salvo';
      viuRegistros = true;
      clearTimeout(pesoTimer);
      if (erroPeso()) pesoTimer = setTimeout(sincronizarRegistros, 60000);   // temporizador próprio: não atrasa outro envio
    } catch (e) {
      regSituacao = 'erro'; regDetalhe = e.message; regPendente = true;
      agendarRegistros(30000);
    } finally {
      regOcupado = false; render();
      document.dispatchEvent(new CustomEvent('bodyplus:nuvem'));
      if (regDeNovo) agendarRegistros(300);
    }
  }

  /** Abriu a página ou voltou para a aba: a nuvem tem versão mais nova? */
  let confTimer = null;
  async function conferir() {
    clearTimeout(confTimer);
    if (!conf || conflito || conferindo) return;   // uma conferência por vez (voltar para a aba dispara várias)
    if (ocupado) { confTimer = setTimeout(conferir, 5000); return; }
    conferindo = true;
    const minha = conf;
    try {
      const r = await baixar();
      if (conf !== minha) return;              // desligou ou trocou de código no meio
      if (r) sincronizarRegistros();           // só depois de ver que a nuvem existe: não recria a que foi apagada
      if (ocupado || conflito) { confTimer = setTimeout(conferir, 5000); return; }   // um envio começou no meio: trocar o plano agora perderia a edição
      if (!r && !conf.versao) { conf.pendente = true; agendar(500); return; }        // acabou de ativar: ainda não subiu
      if (!r) {                                // apagado em outro aparelho
        conf = null; cred = null; situacao = 'desligada'; guardar();
        A.toast('O plano foi apagado da nuvem em outro aparelho. Este aparelho continua com os treinos dele.', 6000);
        return;
      }
      if (r.versao > conf.versao) {
        if (conf.pendente) return resolverConflito(r.versao, r);
        aplicarRemoto(r);
        A.toast('Plano atualizado com o que foi salvo em outro aparelho.', 4000);
      } else if (conf.pendente) agendar(500);
      else { situacao = 'salvo'; viuPlano = true; render(); }
    } catch (e) {
      if (conf !== minha) return;
      situacao = 'erro'; detalhe = e.message; render();
      confTimer = setTimeout(conferir, 30000);   // tenta de novo sozinho
    }
    finally { conferindo = false; }
  }

  /** Os dois lados mudaram: a pessoa escolhe qual fica. */
  async function resolverConflito(versaoNuvem, remoto) {
    if (conflito) return;                      // uma pergunta por vez
    const minha = conf;
    conflito = true; situacao = 'conflito'; render();
    const dlg = $('#nuvem-conflito');
    dlg.returnValue = '';
    dlg.showModal();
    // o clique no botão decide na hora; o "close" (Esc, clique fora) só vale se ninguém clicou
    const escolha = await new Promise((ok) => {
      const fim = (v) => { dlg.removeEventListener('click', clique); dlg.removeEventListener('close', fechou); ok(v); };
      const clique = (e) => { const b = e.target.closest('button[value]'); if (b) fim(b.value); };
      const fechou = () => fim(dlg.returnValue);
      dlg.addEventListener('click', clique);
      dlg.addEventListener('close', fechou);
    });
    conflito = false;
    if (conf !== minha) { if (conf && conf.pendente) agendar(500); return; }   // trocou de código com a pergunta aberta
    if (escolha === 'aqui') {                  // grava por cima, baseado na versão da nuvem
      conf.versao = versaoNuvem; conf.pendente = true; guardar(); return enviar();
    }
    if (escolha === 'nuvem') {
      try {
        const r = remoto || (await baixar());
        if (conf !== minha) return;
        if (!r) return conferir();             // apagada enquanto isso
        const guardou = guardarAntes(conf);
        aplicarRemoto(r);
        A.toast('Pronto: este aparelho agora tem a versão da nuvem.' + (guardou ? GUARDADO : ''), guardou ? 7000 : 2600);
      }
      catch (e) {
        if (conf !== minha) return;
        situacao = 'erro'; detalhe = e.message; render();
        confTimer = setTimeout(conferir, 30000);
      }
      return;
    }
    situacao = 'pendente'; render();           // fechou sem escolher: pergunta de novo na próxima mudança
  }

  async function ativar() {
    conf = { codigo: novoCodigo(), versao: 0, pendente: true }; cred = null; viuPlano = viuRegistros = false;
    await enviar();
    if (situacao === 'erro') {                 // não chegou na nuvem: volta a desligada
      const msg = detalhe; clearTimeout(timer); conf = null; cred = null; situacao = 'desligada'; guardar();
      A.toast('Não consegui ativar a nuvem: ' + msg + '.', 6000);
      return;
    }
    sincronizarRegistros();
    A.toast('Nuvem ativada: daqui em diante tudo é salvo sozinho.', 4000);
  }

  async function entrar(codigo) {
    if (!valido(codigo)) { A.toast('Código inválido: são 24 letras e números.', 4000); return false; }
    if (entrando) return false;                // toque duplo: a segunda vez guardaria o plano já trocado
    entrando = true;
    const novo = normalizar(codigo);
    try {
      const r = await baixar(novo);            // até a pessoa confirmar, este aparelho continua na nuvem (ou fora dela) como estava
      if (!r) throw new Error('nenhum plano salvo com esse código');
      if (A.temTreinos() && !confirm('Abrir o plano da nuvem troca os treinos deste aparelho pelos de lá (o daqui fica guardado para voltar). Continuar?')) throw new Error('');
      const guardou = guardarAntes(conf);
      conf = { codigo: novo, versao: 0, pendente: false }; viuRegistros = false;
      aplicarRemoto(r);
      sincronizarRegistros();
      A.toast('Pronto: este aparelho usa o plano da nuvem e salva nela sozinho.' + (guardou ? GUARDADO : ''), guardou ? 7000 : 4000);
      return true;
    } catch (e) {
      if (e.message) A.toast(e.message.replace(/^./, (c) => c.toUpperCase()) + '.', 5000);
      return false;
    } finally { entrando = false; }
  }

  function desligar() {
    clearTimeout(timer); conf = null; cred = null; situacao = 'desligada'; guardar();
    A.toast('Nuvem desligada neste aparelho. O plano continua na nuvem para os outros aparelhos.', 5000);
  }

  async function apagar() {
    const { ligada } = await API.pesagem();
    if (!conf || !confirm('Apagar da nuvem o plano, as pesagens e o diário de nutrição? Os outros aparelhos param de sincronizar; este continua com o que tem.'
      + (ligada ? ' A pesagem automática para: apague também a automação no app Atalhos do iPhone.' : ''))) return;
    try {
      const minha = conf, { codigo } = conf;
      const erro = ligada && await API.buscarAgora();   // traz o que o iPhone mandou e este aparelho ainda não viu
      if (erro) throw new Error(erro);
      clearTimeout(regTimer);
      // o plano por último: se falhar no meio, a nuvem continua ligada e dá para repetir
      for (const [bloco, rota] of [[await tokenPeso(codigo), 'peso'], [(await derivar(codigo, 'registros')).id], [(await derivar(codigo)).id]]) {
        const r = await pedir('DELETE', null, false, bloco, rota);
        if (r.status !== 200) throw new Error(r.j.erro || 'a nuvem respondeu ' + r.status);
      }
      if (conf === minha) { clearTimeout(timer); conf = null; cred = null; situacao = 'desligada'; guardar(); }
      A.toast('Tudo apagado da nuvem.');
    } catch (e) { A.toast('Não consegui apagar: ' + e.message + '.', 5000); agendarRegistros(1000); }
  }

  // ---------------------------------------------------------------------
  // Tela: status no topo e janela "Salvar na nuvem"
  // ---------------------------------------------------------------------
  const TEXTO = {
    salvo: 'Salvo na nuvem', salvando: 'Salvando na nuvem…', pendente: 'Salvando na nuvem…',
    erro: 'Nuvem: sem conexão, salvo só aqui', conflito: 'Nuvem: escolha qual versão manter',
  };
  function render() {
    // um status só: o do plano manda; com ele salvo, vale o dos registros
    const geral = situacao === 'salvo' ? regSituacao : situacao, motivo = situacao === 'erro' ? detalhe : regDetalhe;
    const st = $('#nuvem-status');
    st.hidden = !conf;
    if (conf) {
      st.querySelector('span').textContent = TEXTO[geral] || 'Nuvem';
      st.className = 'nuvem-status' + (geral === 'erro' || geral === 'conflito' ? ' nuvem-aviso' : '');
      st.title = geral === 'erro' ? motivo + ' — tento de novo sozinho' : conf.em ? 'Última gravação: ' + hora(conf.em) : '';
    }
    const antes = lerAntes();
    $('#nuvem-antes').hidden = !antes;
    if (antes) $('#nuvem-antes-txt').textContent = `O plano que estava neste aparelho antes de ${hora(antes.em)} ficou guardado.`;
    $('#nuvem-desligada').hidden = !!conf;
    $('#nuvem-ligada').hidden = !conf;
    if (conf) {
      $('#nuvem-estado').textContent = geral === 'erro' ? `Sem conexão com a nuvem (${motivo}). As mudanças ficam neste aparelho e sobem sozinhas quando a conexão voltar.`
        : conf.em ? `Tudo salvo. Última gravação: ${hora(conf.em)}.` : 'Salvando…';
      $('#nuvem-link').textContent = linkDe(conf.codigo);
      $('#nuvem-cod').textContent = formatar(conf.codigo);
    }
  }

  document.addEventListener('bodyplus:salvo', () => {
    if (!conf || aplicando) return;
    conf.pendente = true;
    if (situacao !== 'erro') situacao = 'pendente';
    guardar();
    agendar(ESPERA_MS);
  });
  /** Para a tela de peso (pesagem automática). */
  Object.assign(API, {
    abrir,
    /** Este aparelho está igual à nuvem? Sem nuvem ligada, sim: não há com quem comparar. */
    emDia: () => !conf || (viuPlano && viuRegistros && situacao === 'salvo' && regSituacao === 'salvo' && !conf.pendente && !conflito),
    ligada: () => !!conf,
    /** Pergunta de novo à nuvem (o plano pode ter mudado em outro aparelho com esta página aberta) e responde como emDia. */
    async conferirAgora() {
      if (conf) { viuPlano = false; await conferir(); await regEmCurso; }
      return API.emDia();
    },
    /** {nuvem, ligada, parou (estava ligada com a nuvem desligada ou outro código), url, ultimo: {data, kg}, recebidos, erro} */
    async pesagem() {
      await R.pronto;
      const codigo = conf && conf.codigo, algum = R.lista('auto').some((a) => a.ligada);
      if (!codigo) return { nuvem: false, ligada: false, parou: algum };
      const token = await tokenPeso(codigo), auto = R.um(idAuto(token));
      return { nuvem: true, ligada: !!(auto && auto.ligada), parou: !auto && algum, url: `${A.WORKER}/peso/${token}`, erro: erroPeso(), recebidos, ultimo: caixa.codigo === codigo ? caixa.ultimo : null };
    },
    /** Sincroniza de verdade agora (não aproveita uma busca que já estava no meio). Erro em texto, ou ''. */
    async buscarAgora() {
      while (regOcupado) await regEmCurso;
      await sincronizarRegistros();
      return !conf ? 'a nuvem está desligada' : regSituacao === 'erro' ? regDetalhe : erroPeso();
    },
    async ligarPesagem() {
      if (!conf) throw new Error('a nuvem está desligada');
      const token = await tokenPeso(conf.codigo), r = await pedir('GET', null, false, token, 'peso');   // o Worker já tem a caixa?
      if (r.status !== 200) throw new Error(r.j.erro || 'a nuvem respondeu ' + r.status);
      await R.salvar({ id: idAuto(token), tipo: 'auto', ligada: true });
    },
    async desligarPesagem() {
      if (!conf) return;
      const token = await tokenPeso(conf.codigo), erro = await API.buscarAgora();   // traz o que falta antes de esvaziar
      const outras = R.lista('auto').filter((a) => a.ligada).map((a) => a.id);   // de códigos antigos: desligar vale para todos
      await R.salvar(...[...new Set([idAuto(token), ...outras])].map((id) => ({ id, tipo: 'auto', ligada: false })));
      if (!erro) await pedir('DELETE', null, false, token, 'peso').catch(() => {});   // se falhar, a caixa expira sozinha
    },
  });

  document.addEventListener('bodyplus:registros', (e) => {
    if (!conf || e.detail.origem !== 'aqui') return;
    regPendente = true;
    if (regSituacao !== 'erro') regSituacao = 'pendente';
    render();
    agendarRegistros(4000);                    // junta vários alimentos seguidos num envio só (o Worker aceita 30 pedidos por minuto)
  });
  window.addEventListener('online', conferir);
  document.addEventListener('visibilitychange', () => {
    if (!conf) return;
    if (document.visibilityState === 'hidden' && regPendente) sincronizarRegistros();
    if (document.visibilityState === 'hidden' && conf.pendente) { clearTimeout(timer); enviar(true); }
    if (document.visibilityState === 'visible') { viuPlano = viuRegistros = false; conferir(); }
  });

  function abrir() { $('.menu').open = false; render(); $('#nuvem').showModal(); }
  $('#btn-nuvem').addEventListener('click', abrir);
  $('#nuvem-status').addEventListener('click', abrir);
  $('#nuvem-ativar').addEventListener('click', async (e) => { e.target.disabled = true; await ativar(); e.target.disabled = false; });
  $('#nuvem-entrar').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (await entrar($('#nuvem-codigo').value)) { $('#nuvem-codigo').value = ''; }
  });
  $('#nuvem-copiar-link').addEventListener('click', () => A.copiarTexto(linkDe(conf.codigo), 'Link copiado. Abra no outro aparelho (mande só para você mesmo).'));
  $('#nuvem-copiar-cod').addEventListener('click', () => A.copiarTexto(formatar(conf.codigo), 'Código copiado.'));
  $('#nuvem-desligar').addEventListener('click', desligar);
  $('#nuvem-apagar').addEventListener('click', apagar);
  $('#nuvem-voltar').addEventListener('click', voltarAntes);

  // link "…#nuvem=CODIGO" vindo de outro aparelho: abre o plano e tira o código da barra de endereço
  const doLink = location.hash.match(/nuvem=([0-9A-Za-z-]+)/);
  if (doLink) {
    history.replaceState(null, '', location.pathname + location.search);
    entrar(doLink[1]).then((ok) => { if (!ok) conferir(); });
  } else conferir();
  render();
  document.dispatchEvent(new CustomEvent('bodyplus:nuvem'));   // a tela de peso carrega antes e espera por isto
})(typeof window !== 'undefined' ? window : globalThis);
