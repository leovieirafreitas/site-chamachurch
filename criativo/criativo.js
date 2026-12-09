/* =========================================================
   Chama Church: Criativo (chamachurch.com.br/criativo)
   Painel de materiais do time criativo, feito a partir do painel do José
   (quadro, lista e semana). Aqui entram: a entrada por código no e-mail, a equipe
   (quem tem acesso e quem cuida de cada cartão), a organização por ano, mês e semana
   e os dados guardados no Supabase (funções criativo_* em supabase/criativo.sql).
   ========================================================= */
(() => {
  'use strict';

  const CFG = window.CHAMA_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const STATUS = [
    { k: 'ideia', n: 'A definir', c: '#8d958e' },
    { k: 'plan', n: 'Planejado', c: '#5C9338' },
    { k: 'cria', n: 'Em criação', c: '#FFB400' },
    { k: 'apr', n: 'Em aprovação', c: '#F04D23' },
    { k: 'ajuste', n: 'Com ajuste', c: '#b8340f' },
    { k: 'ok', n: 'Aprovado', c: '#0B6840' },
    { k: 'pub', n: 'Publicado', c: '#1f2a24' },
  ];
  const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const MES3 = MESES.map((m) => m.slice(0, 3));
  const DOW = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const CORES = ['#0B6840', '#F04D23', '#b58900', '#5C9338', '#4a5a6a', '#7a4fa3', '#1f6f8b', '#b8340f'];
  const SEM_CAMP = { id: '', n: 'Sem campanha', c: '#8d958e', d: '' };
  const TIPOS = ['campanha', 'aviso', 'cartao'];

  /* ---------- o que fica guardado no navegador ---------- */
  const SKEY = 'chama-criativo-sessao'; // { token, email }
  const UKEY = 'chama-criativo-ui';     // { view, sd }
  const LKEY = 'chama-criativo-drive-inicio';  // o começo do Google Drive como esta pessoa viu da última vez (para a lateral aparecer na hora)
  const TKEY = 'chama-criativo-tema';
  const AKEY = 'chama-criativo-avisos'; // avisos já vistos
  const ler = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
  const gravar = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* sem storage */ } };

  /* ---------- conversa com o banco ---------- */
  const API = String(CFG.supabaseUrl || '').replace(/\/$/, '') + '/rest/v1';
  const HEAD = { apikey: CFG.supabaseKey, 'Content-Type': 'application/json' };
  async function rpc(nome, corpo) {
    const r = await fetch(`${API}/rpc/${nome}`, { method: 'POST', headers: HEAD, body: JSON.stringify(corpo) });
    if (!r.ok) throw new Error(`rpc ${nome}: ${r.status}`);
    return r.json();
  }

  /* ---------- datas ---------- */
  const p2 = (n) => (n < 10 ? '0' : '') + n;
  const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const dia = (s) => { const p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); };
  const mais = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; };
  const segunda = (d) => mais(d, -((d.getDay() + 6) % 7));
  const fmt = (s) => { if (!s) return ''; const p = s.split('-'); return `${p[2]}/${p[1]}`; };
  const quando = (ts) => { const d = new Date(ts); return isNaN(d) ? '' : `${p2(d.getDate())}/${p2(d.getMonth() + 1)} às ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  // semanas (segunda a domingo) que tocam o mês
  function semanas(y, m) {
    const out = [], fim = new Date(y, m + 1, 0);
    for (let s = segunda(new Date(y, m, 1)); s <= fim; s = mais(s, 7)) out.push({ n: out.length + 1, a: iso(s), b: iso(mais(s, 6)) });
    return out;
  }

  /* ---------- estado ---------- */
  let sess = ler(SKEY);
  let eu = null, equipe = [], cards = [], camps = [], avisos = [];
  let rev = null, carregado = false;
  const synced = { cartao: new Map(), campanha: new Map(), aviso: new Map() }; // id -> { k: conteúdo, v: versão no banco }
  const meta = new Map(); // id do cartão -> { em, por }
  const col = { cartao: () => cards, campanha: () => camps, aviso: () => avisos };

  const ui = ler(UKEY) || {};
  let view = ['board', 'camp', 'list', 'cal'].includes(ui.view) ? ui.view : 'board';
  let comSemData = ui.semData === true; // junta os cartões sem data aos do período (desligado: eles ficam só em "Sem data")
  let filt = '', q = '', fPrio = false, fFlag = false, fQuem = ''; // fQuem: só os materiais de uma pessoa do time
  let gradeAberta = false; // lateral: grade com os 12 meses
  let hoje = iso(new Date());
  let dragId = null, renderPend = false, editId = null, orig = null, avisoId = null, campEdit = null;
  const sort = { k: 'd', dir: 1 };
  // período na tela: t = 'ano' | 'mes' | 'sem' | 'semdata'; w = segunda-feira da semana
  let per = mesAtual();
  let viewAntes = view; // a vista dos materiais que estava aberta antes de entrar numa página (Google Drive ou Meu time)
  // páginas: abrem no lugar dos materiais, com o mesmo menu lateral
  const pagina = () => view === 'drive' || view === 'time';

  function mesAtual() { const d = new Date(); return { t: 'mes', y: d.getFullYear(), m: d.getMonth(), w: null }; }
  function semanaDeHoje() { const d = new Date(); return { t: 'sem', y: d.getFullYear(), m: d.getMonth(), w: iso(segunda(d)) }; }

  /* ---------- utilidades ---------- */
  const canon = (o) => JSON.stringify(o, Object.keys(o).sort());
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const cor = (c) => (/^#[0-9a-fA-F]{3,8}$/.test(c || '') ? c : '#8d958e');
  const campOf = (k) => camps.find((x) => x.id === k) || SEM_CAMP;
  const stIdx = (k) => { const i = STATUS.findIndex((s) => s.k === k); return i < 0 ? 0 : i; };
  const stOf = (k) => STATUS[stIdx(k)];
  const find = (id) => cards.find((c) => c.id === id) || null;
  const novoId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const porOrdem = (a, b) => (a.ord || 0) - (b.ord || 0) || String(a.id).localeCompare(String(b.id));
  const sortCards = (a, b) => { const da = a.d || '9999', db = b.d || '9999'; if (da !== db) return da < db ? -1 : 1; return (a.h || '99') < (b.h || '99') ? -1 : 1; };
  const admin = () => !!eu && eu.papel === 'admin';
  // quem só vê (leitor) abre os cartões, mas não cria, não altera e não move
  const edita = () => !!eu && (eu.papel === 'admin' || eu.papel === 'editor');
  const PAPEL = { admin: 'Admin', editor: 'Edita', leitor: 'Só vê' };
  const PAPEL_TXT = { leitor: 'Só vê: abre os cartões, sem alterar', editor: 'Edita: cria, altera e move materiais', admin: 'Admin: também cuida do time, das campanhas e dos avisos' };
  const papelDe = (p) => PAPEL[p && p.papel] || PAPEL.leitor;

  function toast(m, longo) {
    const t = $('toast'); t.textContent = m;
    // as janelas ficam na camada mais alta do navegador: o aviso sobe para lá também, senão ficaria escondido atrás delas
    if (t.showPopover) { try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch { /* navegador antigo: aparece atrás */ } }
    t.className = 'toast on';
    clearTimeout(toast.h); toast.h = setTimeout(() => { t.className = 'toast'; }, longo ? 6000 : 2400);
  }
  // só aparece quando há problema (sem conexão ou servidor sem resposta)
  function setSync(k) {
    const m = { err: 'Sem conexão. Tentando salvar de novo…', slow: 'Sem resposta do servidor. Os dados podem estar desatualizados.' };
    const e = $('sync'); e.textContent = m[k] || ''; e.setAttribute('data-k', k); e.hidden = !m[k];
  }
  function abrir(d) { if (!d.open) d.showModal(); }
  function fecharJanelas() { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); }
  function ask(msg, sub, cb, rotulo) {
    $('aMsg').textContent = msg; $('aSub').textContent = sub || ''; $('aSub').hidden = !sub;
    $('aYes').textContent = rotulo || 'Confirmar';
    $('aYes').onclick = () => { $('dAsk').close(); cb(); };
    $('aNo').onclick = () => $('dAsk').close();
    abrir($('dAsk'));
  }
  function copy(text, msg) {
    const ok = () => toast(msg);
    const fb = () => { const a = document.createElement('textarea'); a.value = text; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); ok(); } catch { toast('Não foi possível copiar'); } document.body.removeChild(a); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, fb); else fb();
  }

  /* ---------- pessoas da equipe ---------- */
  const pessoa = (id) => equipe.find((p) => p.id === id);
  const time = () => equipe.filter((p) => !p.pend); // quem já aceitou o convite (os que ainda esperam só o admin vê)
  const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const nomeDe = (p) => (p && (p.nome || p.email)) || 'Sem nome';
  function iniciais(p) {
    const partes = String((p && (p.nome || p.email)) || '?').trim().split(/[\s@._-]+/).filter(Boolean);
    const a = partes[0] ? partes[0][0] : '?';
    const b = p && p.nome && partes.length > 1 ? partes[partes.length - 1][0] : '';
    return (a + b).toUpperCase();
  }
  function corDe(p) { let h = 0; const s = String(p.id); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return CORES[h % CORES.length]; }
  const avatar = (p, cls) => `<span class="av${cls ? ' ' + cls : ''}" style="--c:${corDe(p)}" title="${esc(nomeDe(p))}">${esc(iniciais(p))}</span>`;
  const genteDe = (c) => (Array.isArray(c.m) ? c.m : []).map(pessoa).filter(Boolean);

  /* =========================================================
     Entrada: e-mail e código
     ========================================================= */
  const ERRO = {
    email: 'Confira o e-mail digitado.',
    fora_da_equipe: 'Este e-mail não está na equipe do Criativo. Peça a um administrador da equipe para te convidar.',
    muitos_pedidos: 'Muitos pedidos de código. Tente de novo daqui a uma hora.',
    bloqueado: 'Muitas tentativas erradas. Tente de novo em 15 minutos.',
    muitas_tentativas: 'Muitas tentativas. Tente de novo em 15 minutos.',
    envio: 'Não conseguimos enviar o e-mail agora. Tente de novo em instantes.',
    rede: 'Sem conexão. Confira a internet e tente de novo.',
    invalido: 'Código incorreto. Confira e tente de novo.',
    expirado: 'Este código venceu. Peça um novo.',
    permissao: 'Você não tem permissão para fazer isso. Fale com um administrador do time.',
    ja_na_equipe: 'Este e-mail já está no time.',
    nome: 'Escreva o nome (pelo menos 2 letras).',
    limite: 'Chegou ao limite. Fale com quem cuida do site.',
    ultimo_admin: 'A equipe precisa de pelo menos um administrador.',
    voce: 'Você não pode remover a si mesmo.',
    nao_encontrado: 'Essa pessoa não está mais na equipe.',
  };
  let reenviarEm = 0, relogio = null;

  function mostrarLogin(email, msg) {
    carregado = false;
    $('boot').hidden = true; $('app').hidden = true; $('sync').hidden = true; $('login').hidden = false;
    etapaEmail(email || '', msg || '');
  }

  function etapaEmail(email, msg) {
    clearInterval(relogio);
    $('lgBody').innerHTML = `<h1>Criativo</h1>
      <p class="lg-sub">Painel de materiais do time criativo da Chama Church. Entre com o e-mail que está na equipe.</p>
      <form id="lgF" novalidate>
        <label for="lgE">E-mail</label>
        <input id="lgE" type="email" autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" maxlength="254" value="${esc(email)}">
        <p class="lg-msg" id="lgM" role="alert">${esc(msg)}</p>
        <button class="b1" type="submit">Receber código</button>
      </form>
      <div class="lg-row"><a class="lk" href="../">Voltar ao site</a></div>`;
    const f = $('lgF'), inp = $('lgE'), btn = f.querySelector('button');
    inp.focus();
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const em = inp.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { $('lgM').textContent = ERRO.email; inp.focus(); return; }
      btn.disabled = true; btn.textContent = 'Enviando…';
      const r = await pedirCodigo(em);
      if (r.ok) { etapaCodigo(em, ''); return; }
      if (r.error === 'aguarde') { etapaCodigo(em, 'Já enviamos um código há pouco. Use o que chegou no seu e-mail.'); return; }
      btn.disabled = false; btn.textContent = 'Receber código';
      $('lgM').textContent = ERRO[r.error] || 'Não foi possível enviar o código. Tente de novo.';
    });
  }

  async function pedirCodigo(email) {
    let r;
    try { r = (await rpc('criativo_pedir_codigo', { p_email: email })) || { ok: false, error: 'envio' }; }
    catch { return { ok: false, error: 'rede' }; }
    if (r.ok) reenviarEm = Date.now() + 60000;
    else if (r.error === 'aguarde') reenviarEm = Date.now() + Math.max(1, Number(r.wait) || 60) * 1000;
    return r;
  }

  function etapaCodigo(email, msg) {
    clearInterval(relogio);
    $('lgBody').innerHTML = `<h1>Digite o código</h1>
      <p class="lg-sub">Enviamos um código de 6 números para <b>${esc(email)}</b>. Ele vale por 10 minutos.</p>
      <form id="lgF" novalidate>
        <label for="lgC">Código</label>
        <input id="lgC" class="lg-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" aria-describedby="lgM">
        <p class="lg-msg" id="lgM" role="alert">${esc(msg)}</p>
        <button class="b1" type="submit">Entrar</button>
      </form>
      <div class="lg-row"><button type="button" class="lk" id="lgR">Reenviar código</button><button type="button" class="lk" id="lgT">Trocar e-mail</button></div>`;
    const f = $('lgF'), inp = $('lgC'), btn = f.querySelector('button'), re = $('lgR');
    let ocupado = false;
    inp.focus();
    const tic = () => {
      const s = Math.ceil((reenviarEm - Date.now()) / 1000);
      re.disabled = s > 0; re.textContent = s > 0 ? `Reenviar código (${s} s)` : 'Reenviar código';
    };
    tic(); relogio = setInterval(tic, 1000);
    const enviar = async () => {
      if (ocupado) return;
      const cod = inp.value.replace(/\D/g, '');
      if (cod.length !== 6) { $('lgM').textContent = 'O código tem 6 números.'; inp.focus(); return; }
      ocupado = true; btn.disabled = true; btn.textContent = 'Conferindo…';
      let r;
      try { r = await rpc('criativo_entrar', { p_email: email, p_code: cod }); } catch { r = { ok: false, error: 'rede' }; }
      if (r && r.ok && r.token) {
        clearInterval(relogio);
        sess = { token: r.token, email }; gravar(SKEY, sess);
        iniciar();
        return;
      }
      ocupado = false; btn.disabled = false; btn.textContent = 'Entrar';
      const err = (r && r.error) || '';
      if (err === 'fora_da_equipe') { etapaEmail(email, ERRO.fora_da_equipe); return; }
      $('lgM').textContent = ERRO[err] || 'Não foi possível entrar. Tente de novo.';
      inp.value = ''; inp.focus();
    };
    f.addEventListener('submit', (e) => { e.preventDefault(); enviar(); });
    inp.addEventListener('input', () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 6); if (inp.value.length === 6) enviar(); });
    re.addEventListener('click', async () => {
      re.disabled = true;
      const r = await pedirCodigo(email);
      tic();
      $('lgM').textContent = r.ok ? 'Enviamos um código novo.' : (r.error === 'aguarde' ? 'Espere um pouco para pedir outro código.' : (ERRO[r.error] || 'Não foi possível reenviar.'));
      if (r.error === 'fora_da_equipe') etapaEmail(email, ERRO.fora_da_equipe);
    });
    $('lgT').addEventListener('click', () => etapaEmail(email, ''));
  }

  // quem foi convidado entra com o e-mail e o código, mas só vê os materiais depois de aceitar
  function mostrarConvite(c) {
    carregado = false; clearInterval(relogio);
    fecharJanelas();
    $('boot').hidden = true; $('app').hidden = true; $('sync').hidden = true; $('login').hidden = false;
    const pode = {
      leitor: 'Você vai poder abrir e ver todos os cartões do time.',
      editor: 'Você vai poder ver, criar e alterar os materiais do time.',
      admin: 'Você vai poder cuidar dos materiais e também do time.',
    }[c.papel] || '';
    $('lgBody').innerHTML = `<h1>Você foi convidado</h1>
      <p class="lg-sub"><b>${esc(c.de || 'A equipe da Chama Church')}</b> te convidou para o time do Criativo, o painel onde o time acompanha as artes, os vídeos e as pautas.</p>
      <p class="lg-sub">${pode} Convite para <b>${esc(c.email || '')}</b>.</p>
      <p class="lg-msg" id="lgM" role="alert"></p>
      <button class="b1 lg-ok" type="button" id="cvOk">Aceitar convite</button>
      <div class="lg-row"><button type="button" class="lk" id="cvNo">Agora não</button><a class="lk" href="../">Voltar ao site</a></div>`;
    const ok = $('cvOk');
    ok.focus();
    ok.addEventListener('click', async () => {
      ok.disabled = true; ok.textContent = 'Entrando…';
      let r;
      try { r = await rpc('criativo_convite_aceitar', { p_token: sess.token }); } catch { r = { ok: false, error: 'rede' }; }
      if (r && r.ok) { iniciar(); return; }
      if (r && r.error === 'sessao') { sessaoCaiu(); return; }
      ok.disabled = false; ok.textContent = 'Aceitar convite';
      $('lgM').textContent = ERRO[r && r.error] || 'Não foi possível aceitar agora. Tente de novo.';
    });
    $('cvNo').addEventListener('click', () => sair());
  }

  function sessaoCaiu() {
    const email = sess && sess.email;
    sess = email ? { email } : null; gravar(SKEY, sess); gravar(LKEY, null);
    sujo = false; clearTimeout(tentar);
    fecharJanelas();
    mostrarLogin(email, 'Sua sessão terminou. Entre de novo.');
  }

  async function sair() {
    const t = sess && sess.token, email = sess && sess.email;
    if (sujo || escrevendo) await flush();
    sess = email ? { email } : null; gravar(SKEY, sess); gravar(LKEY, null);
    try { if (t) await rpc('criativo_sair', { p_token: t }); } catch { /* a sessão local já foi apagada */ }
    fecharJanelas();
    mostrarLogin(email, '');
  }

  /* =========================================================
     Dados: ler, gravar e manter igual ao do time
     ========================================================= */
  let escrevendo = false, sujo = false, epoca = 0, tentar = null, fila = Promise.resolve(), pedido = 0;

  // chamada depois de qualquer mudança local em cartões, campanhas ou avisos
  function salvar() { epoca++; sujo = true; return flush(); }
  function flush() { if (!escrevendo) fila = gravarTudo(); return fila; }

  // compara o que está na tela com o que o banco já tem e manda só as diferenças
  function pendentes() {
    const ops = [];
    for (const tipo of TIPOS) {
      const mapa = synced[tipo], vivos = new Set();
      for (const it of col[tipo]()) {
        vivos.add(it.id);
        const k = canon(it), s = mapa.get(it.id);
        if (!s || s.k !== k) ops.push({ tipo, id: it.id, dados: clone(it), k, v: s ? s.v : null });
      }
      for (const id of mapa.keys()) if (!vivos.has(id)) ops.push({ tipo, id, apagar: true });
    }
    // campanha apagada vai por último: o banco não apaga campanha que ainda tem cartão
    return ops.sort((a, b) => (a.apagar && a.tipo === 'campanha' ? 1 : 0) - (b.apagar && b.tipo === 'campanha' ? 1 : 0));
  }

  async function gravarTudo() {
    escrevendo = true; clearTimeout(tentar);
    const recusas = [];
    try {
      while (sujo && !recusas.length) {
        sujo = false; setSync('busy');
        for (const op of pendentes()) {
          const r = op.apagar
            ? await rpc('criativo_apagar', { p_token: sess.token, p_tipo: op.tipo, p_id: op.id })
            : await rpc('criativo_salvar', { p_token: sess.token, p_tipo: op.tipo, p_id: op.id, p_dados: op.dados, p_versao: op.v });
          if (r && r.ok) {
            if (op.apagar) { synced[op.tipo].delete(op.id); meta.delete(op.id); }
            else {
              synced[op.tipo].set(op.id, { k: op.k, v: r.versao });
              if (op.tipo === 'cartao') meta.set(op.id, { em: new Date().toISOString(), por: eu.id });
            }
            // só eu gravei desde a última leitura: não precisa buscar tudo de novo
            if (r.rev != null && rev != null && r.rev === rev + 1) rev = r.rev;
            continue;
          }
          if (r && r.error === 'sessao') { sessaoCaiu(); return; }
          recusas.push({ op, erro: (r && r.error) || 'erro' });
        }
      }
    } catch {
      // sem internet: as mudanças continuam na tela e a página tenta de novo sozinha
      sujo = true; setSync('err'); tentar = setTimeout(flush, 5000);
      return;
    } finally {
      escrevendo = false;
    }
    if (recusas.length) {
      // o banco recusou: vale o que está lá. Busca tudo de novo e conta o que aconteceu.
      sujo = false;
      await puxar(true);
      avisarRecusa(recusas);
      return;
    }
    setSync('ok');
  }

  function avisarRecusa(recusas) {
    const r = recusas[0], nome = (r.op.dados && (r.op.dados.t || r.op.dados.n)) || 'um item';
    const m = {
      conflito: `Outra pessoa mudou “${nome}” ao mesmo tempo. Ficou a versão dela: confira e refaça a sua mudança se precisar.`,
      apagado: `“${nome}” foi excluído por outra pessoa.`,
      em_uso: 'Esta campanha ainda tem materiais. Mova ou exclua os materiais antes de excluir a campanha.',
      permissao: ERRO.permissao,
      dados: 'O banco não aceitou esta mudança (texto grande demais?). Voltei ao que estava salvo.',
      limite: ERRO.limite,
    };
    toast(m[r.erro] || 'Não foi possível salvar esta mudança. Voltei ao que estava salvo.', true);
  }

  // forcar: busca tudo mesmo que o número de mudanças seja o mesmo
  async function puxar(forcar) {
    if (!sess || !sess.token) return;
    if (!forcar && (escrevendo || sujo)) return;
    const meu = ++pedido, e = epoca;
    let r;
    try { r = await rpc('criativo_dados', { p_token: sess.token, p_rev: forcar ? null : rev }); }
    catch { if (meu === pedido) { if (carregado) setSync('slow'); else semResposta(); } return; }
    if (meu !== pedido) return; // já saiu um pedido mais novo
    if (!r || !r.ok) { if (r && r.error === 'sessao') sessaoCaiu(); return; }
    if (r.convite) { mostrarConvite(r.convite); return; }
    if (r.igual) { if (!escrevendo && !sujo) setSync('ok'); return; }
    // algo mudou aqui enquanto a resposta vinha: fica para a próxima leitura
    if (!forcar && (escrevendo || sujo || e !== epoca)) return;
    aplicar(r);
    if (!escrevendo && !sujo) setSync('ok');
  }

  function aplicar(r) {
    rev = r.rev; eu = r.eu; equipe = Array.isArray(r.equipe) ? r.equipe : [];
    cards = []; camps = []; avisos = []; meta.clear();
    TIPOS.forEach((t) => synced[t].clear());
    (r.itens || []).forEach((it) => {
      const d = it.d;
      if (!d || d.id !== it.id || !synced[it.tipo]) return;
      col[it.tipo]().push(d);
      synced[it.tipo].set(it.id, { k: canon(d), v: it.v });
      if (it.tipo === 'cartao') meta.set(it.id, { em: it.em, por: it.por });
    });
    camps.sort(porOrdem); avisos.sort(porOrdem);
    const primeira = !carregado;
    carregado = true;
    if (primeira) mostrarApp();
    render();
  }

  function semResposta() {
    $('boot').textContent = 'Sem conexão. Tentando de novo…';
    setTimeout(() => { if (!carregado && sess && sess.token) puxar(true); }, 4000);
  }

  function iniciar() {
    $('login').hidden = true; $('app').hidden = true; $('boot').hidden = false; $('boot').textContent = 'Carregando…';
    rev = null; carregado = false;
    // o começo do Google Drive é pedido junto com os materiais, para um não esperar o outro
    drvCedo = DRV_URL && sess && sess.token ? { t: sess.token, pr: drvChamar('/listar', { d: '', p: '', novo: false }) } : null;
    puxar(true);
  }

  function mostrarApp() {
    $('boot').hidden = true; $('login').hidden = true; $('app').hidden = false;
    setSync('ok');
    if (location.hash === '#time') { viewAntes = view; view = 'time'; } // recarregou na página do time
    drvIniciar();
    if (!eu.nome) pedirNome(true);
  }

  // recarrega depois de uma ação na equipe (antes garante que nada local ficou sem gravar)
  async function recarregar() { if (sujo || escrevendo) await flush(); await puxar(true); }

  setInterval(() => { if (carregado && !document.hidden) puxar(false); }, 15000);
  document.addEventListener('visibilitychange', () => { if (carregado && !document.hidden) puxar(false); });
  window.addEventListener('beforeunload', (e) => { if (sujo || escrevendo || zipAtivo) { e.preventDefault(); e.returnValue = ''; } });

  /* =========================================================
     Período: ano, mês, semana
     ========================================================= */
  function faixa() {
    if (per.t === 'ano') return [`${per.y}-01-01`, `${per.y}-12-31`];
    if (per.t === 'mes') return [`${per.y}-${p2(per.m + 1)}-01`, iso(new Date(per.y, per.m + 1, 0))];
    if (per.t === 'sem') return [per.w, iso(mais(dia(per.w), 6))];
    return null;
  }
  // a semana escolhida, numerada dentro do mês em que está sendo vista
  function semanaSel() {
    const s = semanas(per.y, per.m).find((x) => x.a === per.w);
    if (s) return s;
    const d = dia(per.w); per.y = d.getFullYear(); per.m = d.getMonth(); // semana fora do mês: acerta o mês
    return semanas(per.y, per.m).find((x) => x.a === per.w);
  }
  function hashDe(p) {
    if (p.t === 'semdata') return '#sem-data';
    if (p.t === 'ano') return '#' + p.y;
    if (p.t === 'mes') return `#${p.y}/${p2(p.m + 1)}`;
    const s = semanas(p.y, p.m).find((x) => x.a === p.w);
    return `#${p.y}/${p2(p.m + 1)}/s${s ? s.n : 1}`;
  }
  function perDoHash() {
    let h = '';
    try { h = decodeURIComponent(location.hash.slice(1)); } catch { return null; }
    if (h === 'sem-data') return { t: 'semdata', y: per.y, m: per.m, w: null };
    const m = /^(\d{4})(?:\/(\d{1,2})(?:\/s(\d))?)?$/.exec(h);
    if (!m) return null;
    const y = +m[1];
    if (y < 2000 || y > 2100) return null;
    if (!m[2]) return { t: 'ano', y, m: per.m, w: null };
    const mm = +m[2] - 1;
    if (mm < 0 || mm > 11) return null;
    const s = m[3] ? semanas(y, mm)[+m[3] - 1] : null;
    return s ? { t: 'sem', y, m: mm, w: s.a } : { t: 'mes', y, m: mm, w: null };
  }
  function irPara(p) {
    per = p;
    if (pagina()) view = viewAntes;
    render();
    const h = hashDe(per);
    if (location.hash !== h) location.hash = h; // o botão "voltar" do navegador volta ao período anterior
  }
  window.addEventListener('hashchange', () => {
    if (!carregado) return;
    if (location.hash === '#time') { if (view !== 'time') abrirTime(true); return; }
    const dv = drvDoHash();
    if (dv && drv.pode === true) {
      if (dv.idx) { if (view !== 'drive' || !drv.idx) drvIndice(true); }
      else if (view !== 'drive' || drv.idx || dv.d !== drv.d || dv.p !== drv.p) drvAbrir(dv.d, dv.p, true);
      return;
    }
    const saiu = pagina();
    if (saiu) view = viewAntes;
    const p = perDoHash();
    if (p && hashDe(p) !== hashDe(per)) { per = p; render(); } else if (saiu) render();
  });
  // anterior / próximo, no nível que está na tela
  function passo(dir) {
    if (per.t === 'ano') return irPara({ t: 'ano', y: per.y + dir, m: per.m, w: null });
    if (per.t === 'mes') { const d = new Date(per.y, per.m + dir, 1); return irPara({ t: 'mes', y: d.getFullYear(), m: d.getMonth(), w: null }); }
    if (per.t === 'sem') {
      const s = mais(dia(per.w), 7 * dir), f = mais(s, 6);
      let y = per.y, m = per.m;
      const toca = (d) => d.getFullYear() === y && d.getMonth() === m;
      if (!toca(s) && !toca(f)) { const r = dir > 0 ? s : f; y = r.getFullYear(); m = r.getMonth(); }
      return irPara({ t: 'sem', y, m, w: iso(s) });
    }
  }
  function tituloPer() {
    if (per.t === 'semdata') return 'Sem data';
    if (per.t === 'ano') return String(per.y);
    if (per.t === 'mes') return `${MESES[per.m]} de ${per.y}`;
    const s = semanaSel();
    return `Semana ${s.n} · ${fmt(s.a)} a ${fmt(s.b)}`;
  }
  function anos() {
    const agora = new Date().getFullYear();
    const ys = cards.filter((c) => c.d).map((c) => +c.d.slice(0, 4)).filter((y) => y >= 2000 && y <= 2100);
    const out = [];
    for (let y = Math.min(agora - 1, per.y, ...ys); y <= Math.max(agora + 1, per.y, ...ys); y++) out.push(y);
    return out;
  }

  /* ---------- filtros ---------- */
  function base() { // tudo menos período e campanha
    const s = q.toLowerCase();
    return cards.filter((c) => {
      if (s && [c.t, c.f, c.l, c.n, c.o].concat(genteDe(c).map(nomeDe)).join(' ').toLowerCase().indexOf(s) < 0) return false;
      if (fPrio && c.p !== 'alta') return false;
      if (fFlag && !c.flag) return false;
      if (fQuem && !(Array.isArray(c.m) && c.m.includes(fQuem))) return false;
      return true;
    });
  }
  function noPeriodo(c) {
    if (per.t === 'semdata') return !c.d;
    if (!c.d) return comSemData;
    const f = faixa();
    return c.d >= f[0] && c.d <= f[1];
  }
  const daCamp = (c) => !filt || c.c === filt;
  const visiveis = () => base().filter((c) => noPeriodo(c) && daCamp(c));

  /* =========================================================
     Desenho da tela
     ========================================================= */
  const ICO_CAL = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
  const ICO_CAMP = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="7" height="16" rx="2"/><rect x="14" y="4" width="7" height="10" rx="2"/></svg>';
  const ICO_TIME = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5"/><path d="M16 5.2a3 3 0 0 1 0 5.6M18 14.4c1.6.7 2.6 2.2 3 4.6"/></svg>';
  const ICO_SAIR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9"/></svg>';

  // Lateral, como no Trello: os quadros (um por mês) e quem está logado. O time e o Drive são itens que abrem páginas.
  function renderLado() {
    const lista = base().filter(daCamp), datados = lista.filter((c) => c.d);
    const y = per.y, porMes = Array(12).fill(0);
    datados.forEach((c) => { if (+c.d.slice(0, 4) === y) porMes[+c.d.slice(5, 7) - 1]++; });
    const noAno = porMes.reduce((a, b) => a + b, 0), semData = lista.length - datados.length;
    const mesOn = per.t === 'mes' || per.t === 'sem';
    const agora = new Date(), mesAgora = y === agora.getFullYear() ? agora.getMonth() : -1;
    const noQuadro = view === 'board' || view === 'list';

    // Quadros: aparecem os meses que têm material, o mês atual e o que está aberto. Os outros ficam em "Outro mês".
    let h = `<div class="yr-step"><button data-ano="${y - 1}" aria-label="Ano anterior">‹</button>`
      + `<button class="yr-now${per.t === 'ano' ? ' on' : ''}" data-per="ano" title="Ver o ano inteiro">${y}<span>${noAno}</span></button>`
      + `<button data-ano="${y + 1}" aria-label="Próximo ano">›</button></div>`;
    for (let i = 0; i < 12; i++) {
      const aberto = mesOn && per.m === i;
      if (!porMes[i] && i !== mesAgora && !aberto) continue;
      h += `<button class="nv${aberto ? (noQuadro ? ' on' : ' sel') : ''}" data-quadro="${i}" title="Quadro de ${MESES[i]} de ${y}"><i style="--c:${i === mesAgora ? 'var(--accent)' : 'var(--line2)'}"></i>${MESES[i]}${i === mesAgora ? '<em>atual</em>' : ''}<span>${porMes[i]}</span></button>`;
    }
    h += `<button class="nv${per.t === 'semdata' ? ' on' : ''}" data-per="semdata" title="Materiais que ainda não têm data"><i style="--c:transparent"></i>Sem data<span>${semData}</span></button>`;
    h += `<button class="nv mais" data-grade aria-expanded="${gradeAberta}">${gradeAberta ? 'Fechar os meses' : 'Outro mês'}</button>`;
    if (gradeAberta) {
      h += '<div class="mgrid">' + MES3.map((n, i) => {
        const cls = [mesOn && per.m === i ? 'on' : '', porMes[i] ? '' : 'vz', i === mesAgora ? 'agora' : ''].filter(Boolean).join(' ');
        return `<button class="${cls}" data-quadro="${i}" title="${MESES[i]} de ${y}">${n}${porMes[i] ? `<span>${porMes[i]}</span>` : ''}</button>`;
      }).join('') + '</div>';
    }
    $('perNav').innerHTML = h;

    // Meu time: um item só. As pessoas, os convites e as permissões ficam na página (a lateral não cresce).
    const tm = time(), esp = equipe.length - tm.length;
    $('timeNav').innerHTML = `<button class="nv ic${view === 'time' ? ' on' : ''}" data-acao="equipe" title="${admin() && esp ? (esp === 1 ? '1 convite esperando' : esp + ' convites esperando') : 'Ver o time'}">${ICO_TIME}Meu time${admin() && esp ? '<em>convite</em>' : ''}<span>${tm.length}</span></button>`;

    // quem está logado
    $('sideUser').innerHTML = `<button class="su-eu" data-acao="nome" title="Mudar meu nome">${avatar(eu)}<span><b>${esc(nomeDe(eu))}</b><small>${papelDe(eu)}${eu.email ? ' · ' + esc(eu.email) : ''}</small></span></button>`
      + `<button class="su-sair" data-acao="sair" title="Sair" aria-label="Sair">${ICO_SAIR}</button>`;

    // semanas do mês aberto, em cima do quadro
    const wk = $('wkBar');
    if (mesOn) {
      let w = `<button class="${per.t === 'mes' ? 'on' : ''}" data-mes="${per.m}"><div>Mês inteiro<small>${MESES[per.m]}</small></div><span>${porMes[per.m]}</span></button>`;
      semanas(y, per.m).forEach((sm) => {
        const n = datados.filter((c) => c.d >= sm.a && c.d <= sm.b).length, atual = sm.a <= hoje && hoje <= sm.b;
        w += `<button class="${[per.t === 'sem' && per.w === sm.a ? 'on' : '', atual ? 'agora' : ''].filter(Boolean).join(' ')}" data-sem="${sm.a}"${atual ? ' title="Semana atual"' : ''}><div>Semana ${sm.n}<small>${fmt(sm.a)} a ${fmt(sm.b)}</small></div><span>${n}</span></button>`;
      });
      wk.innerHTML = w; wk.hidden = false;
    } else { wk.innerHTML = ''; wk.hidden = true; }

    // no celular: os mesmos três níveis em caixas de escolha
    let b = `<select id="sAno" aria-label="Ano">${anos().map((a) => `<option value="${a}"${a === y ? ' selected' : ''}>${a}</option>`).join('')}</select>`
      + `<select id="sMes" aria-label="Mês"><option value="">Ano inteiro (${noAno})</option>${MESES.map((n, i) => `<option value="${i}"${mesOn && per.m === i ? ' selected' : ''}>${n}${porMes[i] ? ` (${porMes[i]})` : ''}</option>`).join('')}</select>`;
    b += `<select id="sSem" aria-label="Semana"${mesOn ? '' : ' disabled'}><option value="">Mês inteiro</option>`;
    if (mesOn) semanas(y, per.m).forEach((sm) => { b += `<option value="${sm.a}"${per.t === 'sem' && per.w === sm.a ? ' selected' : ''}>Semana ${sm.n} · ${fmt(sm.a)} a ${fmt(sm.b)}</option>`; });
    b += `</select><button class="pbtn" data-per="hoje">Hoje</button><button class="pbtn${per.t === 'semdata' ? ' on' : ''}" data-per="semdata">Sem data (${semData})</button>`;
    $('perBar').innerHTML = b; dd($('perBar'));
  }

  // abas de campanha (só as que têm material no período) e, na lateral, Calendário e Campanhas
  function renderCamps() {
    const b = base().filter(noPeriodo);
    const usadas = camps.filter((cp) => cp.id === filt || b.some((c) => c.c === cp.id));
    let sg = `<button data-camp="" class="${filt === '' ? 'on' : ''}" role="tab">Todas <span class="n">${b.length}</span></button>`;
    usadas.forEach((cp) => {
      const n = b.filter((c) => c.c === cp.id).length;
      sg += `<button data-camp="${esc(cp.id)}" class="${filt === cp.id ? 'on' : ''}" role="tab" title="${esc(cp.d || '')}">${esc(cp.n)} <span class="n">${n}</span></button>`;
    });
    $('seg').innerHTML = sg; $('seg').hidden = view === 'camp';
    $('nav').innerHTML = `<button class="nv ic${view === 'cal' ? ' on' : ''}" data-vista="cal" title="Calendário do período aberto">${ICO_CAL}Calendário</button>`
      + `<button class="nv ic${view === 'camp' ? ' on' : ''}" data-vista="camp" title="Materiais do período, uma coluna por campanha">${ICO_CAMP}Campanhas<span>${usadas.length}</span></button>`;
  }

  function renderTopo() {
    let c = '<span class="cr1">Criativo</span><span class="cr1">/</span>';
    if (per.t === 'semdata') c += '<b>Sem data</b>';
    else if (per.t === 'ano') c += `<b>${per.y}</b>`;
    else {
      c += `<button data-per="ano">${per.y}</button><span>/</span>`;
      if (per.t === 'mes') c += `<b>${MESES[per.m]}</b>`;
      else c += `<button data-mes="${per.m}">${MESES[per.m]}</button><span>/</span><b>Semana ${semanaSel().n}</b>`;
    }
    $('crumb').innerHTML = c;

    const max = 5, noTime = time(), vis = noTime.slice(0, max);
    $('avs').innerHTML = vis.map((p) => avatar(p)).join('') + (noTime.length > max ? `<span class="av mais">+${noTime.length - max}</span>` : '');

    const b = base().filter(noPeriodo);
    const apr = b.filter((x) => x.s === 'apr').length, done = b.filter((x) => x.s === 'ok' || x.s === 'pub').length;
    const nc = new Set(b.map((x) => x.c)).size, sd = per.t === 'semdata' ? 0 : b.filter((x) => !x.d).length;
    $('h1').textContent = tituloPer();
    $('bNew').hidden = !edita();
    $('sub').textContent = `${b.length} ${b.length === 1 ? 'material' : 'materiais'} em ${nc} ${nc === 1 ? 'campanha' : 'campanhas'} · ${apr} em aprovação · ${done} ${done === 1 ? 'aprovado ou publicado' : 'aprovados ou publicados'}`
      + (sd ? ` · inclui ${sd} sem data` : '');
  }

  function renderChips() {
    let h = '', any = false;
    const chip = (label, val, key, conta) => { if (conta !== false) any = true; h += `<span class="fchip">${label} <b>${esc(val)}</b><button data-rm="${key}" aria-label="Remover filtro">×</button></span>`; };
    if (filt) chip('Campanha é', campOf(filt).n, 'camp');
    if (fPrio) chip('Prioridade é', 'alta', 'prio');
    if (fFlag) chip('Status', 'a confirmar', 'flag');
    if (fQuem) chip('Responsável é', eu && fQuem === eu.id ? 'eu' : nomeDe(pessoa(fQuem)), 'quem');
    if (q) any = true;
    if (per.t !== 'semdata' && comSemData) chip('Mostrando também', 'sem data', 'sd', false);
    h += '<span class="rel"><button class="addf" id="bAdd">+ Adicionar filtro</button><div class="pop" id="pAdd" hidden style="left:0;top:38px"><div class="hd">Filtrar por</div>'
      + `<button data-f="prio" class="${fPrio ? 'tick' : ''}">Prioridade alta</button>`
      + `<button data-f="flag" class="${fFlag ? 'tick' : ''}">A confirmar</button>`
      + `<button data-f="meus" class="${eu && fQuem === eu.id ? 'tick' : ''}">Só os meus</button>`
      + (per.t !== 'semdata' ? `<div class="hd">Mostrar</div><button data-f="sd" class="${comSemData ? 'tick' : ''}">Materiais sem data</button>` : '')
      + '</div></span>';
    if (any) h += '<button class="clear" id="bClear">Limpar tudo</button>';
    $('chips').innerHTML = h;
  }

  // modo: 'quadro' (arrasta entre etapas e tem as setas), 'camp' (arrasta para outra campanha),
  // 'dia' (arrasta para outro dia), 'fixo'. Para quem só vê, nenhum cartão arrasta.
  function cardHTML(c, modo) {
    const cp = campOf(c.c), i = stIdx(c.s), st = STATUS[i], pode = edita();
    let m = '';
    if (modo !== 'quadro') m += `<span class="tag st"><i style="background:${st.c}"></i>${esc(st.n)}</span>`;
    if (c.d) {
      let cl = '', lab = fmt(c.d) + (c.h ? ' · ' + c.h : '');
      if (c.d === hoje) { cl = ' today'; lab = 'Hoje' + (c.h ? ' · ' + c.h : ''); }
      else if (c.d < hoje && c.s !== 'pub' && c.s !== 'ok') { cl = ' late'; lab = fmt(c.d) + ' · atrasado'; }
      m += `<span class="tag${cl}">${esc(lab)}</span>`;
    }
    if (c.p === 'alta') m += '<span class="tag hi">Prioridade alta</span>';
    if (c.p === 'media') m += '<span class="tag">Prioridade média</span>';
    if (c.flag) m += '<span class="tag">a confirmar</span>';
    if (c.k && /^https:\/\//.test(c.k)) {
      // link de uma pasta do Drive: abre aqui dentro (a etiqueta com o nome da pasta) ou no Google Drive
      const pid = drvAquiPode() ? pastaDoLink(c.k) : '';
      m += pid ? `<a class="tag pasta" href="${esc(c.k)}" data-pasta-ver="${esc(pid)}" title="Abrir a pasta da arte aqui no Criativo">${ICO_DRV.pasta}<span>${esc(c.kn || 'Pasta da arte')}</span></a><a class="tag" target="_blank" rel="noopener" href="${esc(c.k)}" data-stop="1" title="Abrir a pasta no Google Drive">Drive ↗</a>`
        : `<a class="tag" target="_blank" rel="noopener" href="${esc(c.k)}" data-stop="1">Abrir arte ↗</a>`;
    }
    const sub = [c.f, c.l].filter(Boolean).join(' · '), gente = genteDe(c);
    return `<div class="card${pode ? '' : ' ro'}" data-id="${esc(c.id)}" ${modo === 'fixo' || !pode ? '' : 'draggable="true"'} tabindex="0">`
      + (modo === 'camp' ? '' : `<div class="cp" style="--c:${cor(cp.c)}"><i></i>${esc(cp.n)}</div>`) + `<div class="t">${esc(c.t)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ''}`
      + (m ? `<div class="meta">${m}</div>` : '')
      + (gente.length ? `<div class="ppl" aria-label="Responsáveis">${gente.map((p) => avatar(p, 'sm')).join('')}</div>` : '')
      + (modo === 'quadro' && pode ? `<div class="mv"><button data-mv="-1" ${i === 0 ? 'disabled' : ''} aria-label="Etapa anterior">←</button><button data-mv="1" ${i === STATUS.length - 1 ? 'disabled' : ''} aria-label="Próxima etapa">→</button></div>` : '')
      + '</div>';
  }

  function renderBoard() {
    const list = visiveis(), vazio = `<div class="empty">${edita() ? 'Solte um cartão aqui' : 'Sem material'}</div>`;
    if (view === 'camp') {
      // uma coluna por campanha: as ativas (para receber cartões) e as arquivadas que ainda têm material no período
      const cols = camps.filter((cp) => !cp.arq || list.some((c) => c.c === cp.id));
      const soltos = list.filter((c) => !camps.some((cp) => cp.id === c.c)).sort(sortCards);
      let h = cols.map((cp) => {
        const it = list.filter((c) => c.c === cp.id).sort(sortCards);
        return `<div class="col" data-cp="${esc(cp.id)}" style="--sc:${cor(cp.c)}"><div class="col-h"><i></i><button class="colbtn" data-campver="${esc(cp.id)}" title="Abrir o quadro só desta campanha">${esc(cp.n)}</button><span>${it.length}</span></div><div class="cards">`
          + (it.length ? it.map((c) => cardHTML(c, 'camp')).join('') : vazio) + '</div></div>';
      }).join('');
      if (soltos.length) h += `<div class="col" style="--sc:${SEM_CAMP.c}"><div class="col-h"><i></i>${SEM_CAMP.n}<span>${soltos.length}</span></div><div class="cards">${soltos.map((c) => cardHTML(c, 'camp')).join('')}</div></div>`;
      if (edita()) h += `<button class="addcol" data-acao="camps">${cols.length ? 'Gerenciar campanhas' : '+ Nova campanha'}</button>`;
      else if (!cols.length && !soltos.length) h = '<div class="none">Nenhuma campanha por enquanto.</div>';
      $('board').innerHTML = h;
      return;
    }
    $('board').innerHTML = STATUS.map((st) => {
      const it = list.filter((c) => stOf(c.s).k === st.k).sort(sortCards);
      return `<div class="col" data-st="${st.k}" style="--sc:${st.c}"><div class="col-h"><i></i>${esc(st.n)}<span>${it.length}</span></div><div class="cards">`
        + (it.length ? it.map((c) => cardHTML(c, 'quadro')).join('') : vazio) + '</div></div>';
    }).join('');
  }

  function renderList() {
    const list = visiveis().slice(), k = sort.k, dir = sort.dir;
    list.sort((a, b) => {
      let x, y;
      if (k === 't') { x = String(a.t).toLowerCase(); y = String(b.t).toLowerCase(); }
      else if (k === 's') { x = stIdx(a.s); y = stIdx(b.s); }
      else if (k === 'c') { x = campOf(a.c).n; y = campOf(b.c).n; }
      else if (k === 'p') { x = a.p === 'alta' ? 0 : a.p === 'media' ? 1 : 2; y = b.p === 'alta' ? 0 : b.p === 'media' ? 1 : 2; }
      else { x = (a.d || '9999') + (a.h || ''); y = (b.d || '9999') + (b.h || ''); }
      return x < y ? -dir : x > y ? dir : 0;
    });
    const th = (key, label) => `<button data-sort="${key}" class="${sort.k === key ? 'on' : ''}">${label}${sort.k === key ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</button>`;
    let h = `<div class="th">${th('t', 'Material')}${th('c', 'Campanha')}${th('s', 'Andamento')}${th('d', 'Data')}${th('p', 'Prioridade')}</div>`;
    if (!list.length) h += '<div class="none">Nenhum material neste período com esses filtros.</div>';
    list.forEach((c) => {
      const cp = campOf(c.c), st = stOf(c.s);
      let dl = 'Sem data', dc = 'dt';
      if (c.d) {
        dl = fmt(c.d) + (c.h ? ' · ' + c.h : '');
        if (c.d === hoje) { dc += ' today'; dl = 'Hoje' + (c.h ? ' · ' + c.h : ''); }
        else if (c.d < hoje && c.s !== 'pub' && c.s !== 'ok') dc += ' late';
      }
      const quem = genteDe(c).map(nomeDe).join(', ');
      h += `<div class="tr" data-id="${esc(c.id)}" tabindex="0">`
        + `<div class="a c1"><b>${esc(c.t)}</b><small>${esc([c.f, c.l, quem].filter(Boolean).join(' · '))}</small></div>`
        + `<div class="who c2" style="--c:${cor(cp.c)}"><i>${esc(cp.n.charAt(0))}</i><span>${esc(cp.n)}</span></div>`
        + `<div class="c3"><span class="pill" style="--sc:${st.c}"><i></i>${esc(st.n)}</span></div>`
        + `<div class="${dc} c4">${esc(dl)}</div>`
        + `<div class="dt c5">${c.p === 'alta' ? '<span style="color:var(--accent);font-weight:600">Alta</span>' : c.p === 'media' ? 'Média' : 'Normal'}</div></div>`;
    });
    h += `<div class="foot"><span>${list.length} de ${cards.length} materiais</span><span>Clique em uma linha para editar</span></div>`;
    $('tbl').innerHTML = h;
  }

  // Calendário: muda de forma conforme o período. Ano: 12 meses. Mês: uma coluna por semana. Semana: 7 dias.
  function renderCal() {
    const list = visiveis(), semData = list.filter((c) => !c.d);
    const nav = $('calNav'), cal = $('cal'), nd = $('nodate');
    nav.hidden = per.t === 'semdata';
    nd.innerHTML = ''; nd.removeAttribute('data-d');
    const rot = { ano: ['← Ano anterior', 'Próximo ano →'], mes: ['← Mês anterior', 'Próximo mês →'], sem: ['← Semana anterior', 'Próxima semana →'] }[per.t];
    if (rot) { $('cPrev').textContent = rot[0]; $('cNext').textContent = rot[1]; }

    if (per.t === 'semdata') {
      cal.innerHTML = list.length
        ? `<div class="nodate" style="margin-top:6px"><div class="cards">${list.slice().sort(sortCards).map((c) => cardHTML(c, 'fixo')).join('')}</div></div>`
        : '<div class="none">Nenhum material sem data.</div>';
      return;
    }

    if (per.t === 'ano') {
      $('cTitle').textContent = String(per.y);
      const agora = new Date();
      let h = '<div class="ygrid">';
      MESES.forEach((n, i) => {
        const pre = `${per.y}-${p2(i + 1)}`, it = list.filter((c) => c.d && c.d.slice(0, 7) === pre);
        const apr = it.filter((c) => c.s === 'apr').length, atr = it.filter((c) => c.d < hoje && c.s !== 'pub' && c.s !== 'ok').length;
        const barra = STATUS.map((st) => { const k = it.filter((c) => stOf(c.s).k === st.k).length; return k ? `<i style="flex:${k};background:${st.c}" title="${esc(st.n)}: ${k}"></i>` : ''; }).join('');
        const nota = !it.length ? 'Sem materiais' : [apr ? `${apr} em aprovação` : '', atr ? `${atr} ${atr === 1 ? 'atrasado' : 'atrasados'}` : ''].filter(Boolean).join(' · ') || 'Tudo em dia';
        h += `<button class="ytile${it.length ? '' : ' vz'}${per.y === agora.getFullYear() && i === agora.getMonth() ? ' agora' : ''}" data-mes="${i}">`
          + `<span class="yh"><b>${n}</b><span class="yn">${it.length || ''}</span></span><span class="ybar">${barra}</span><small>${nota}</small></button>`;
      });
      cal.innerHTML = h + '</div>';
      if (semData.length) nd.innerHTML = `<h4>Sem data definida</h4><div class="cards">${semData.map((c) => cardHTML(c, 'fixo')).join('')}</div>`;
      return;
    }

    if (per.t === 'mes') {
      $('cTitle').textContent = `${MESES[per.m]} de ${per.y}`;
      let h = '<div class="board">';
      semanas(per.y, per.m).forEach((s) => {
        const it = list.filter((c) => c.d && c.d >= s.a && c.d <= s.b).sort(sortCards), atual = s.a <= hoje && hoje <= s.b;
        h += `<div class="col" style="--sc:${atual ? 'var(--accent)' : 'var(--line2)'}"><div class="col-h"><i></i><button class="colbtn" data-sem="${s.a}" title="Abrir a semana">Semana ${s.n}</button><span>${fmt(s.a)} a ${fmt(s.b)} · ${it.length}</span></div><div class="cards">`
          + (it.length ? it.map((c) => cardHTML(c, 'fixo')).join('') : '<div class="empty">Sem material</div>') + '</div></div>';
      });
      if (semData.length) h += `<div class="col" style="--sc:var(--line2)"><div class="col-h"><i></i>Sem data<span>${semData.length}</span></div><div class="cards">${semData.map((c) => cardHTML(c, 'fixo')).join('')}</div></div>`;
      cal.innerHTML = h + '</div>';
      return;
    }

    // semana: sete dias; arrastar um cartão para outro dia muda a data
    const s = semanaSel(), fim = dia(s.b);
    $('cTitle').textContent = `Semana ${s.n} · ${fmt(s.a)} a ${fmt(s.b)}/${fim.getFullYear()}`;
    let h = '<div class="week">';
    for (let i = 0; i < 7; i++) {
      const d = mais(dia(s.a), i), ds = iso(d), it = list.filter((c) => c.d === ds).sort(sortCards);
      h += `<div class="day${ds === hoje ? ' today' : ''}" data-d="${ds}"><div class="day-h"><b>${DOW[d.getDay()]}</b><span>${fmt(ds)}</span></div><div class="cards">`
        + (it.length ? it.map((c) => cardHTML(c, 'dia')).join('') : '<div class="empty">Sem material</div>') + '</div></div>';
    }
    cal.innerHTML = h + '</div>';
    if (semData.length) { nd.setAttribute('data-d', ''); nd.innerHTML = `<h4>Sem data definida · arraste para um dia</h4><div class="cards">${semData.map((c) => cardHTML(c, 'dia')).join('')}</div>`; }
  }

  function renderAvisos() {
    let h = '<div class="hd">Avisos</div>';
    if (!avisos.length) h += '<div class="item">Nenhum aviso por enquanto.</div>';
    avisos.forEach((a) => {
      h += `<div class="item"${admin() ? ` data-aviso="${esc(a.id)}" role="button" tabindex="0" title="Editar aviso"` : ''}><b>${esc(a.t)}</b> ${esc(a.x || '')}</div>`;
    });
    if (admin()) h += '<button data-aviso="">+ Novo aviso</button>';
    $('pAv').innerHTML = h;
    $('avDot').hidden = !avisos.length || assinaturaAvisos() === ler(AKEY);
  }
  const assinaturaAvisos = () => avisos.map((a) => `${a.id}:${a.t}:${a.x || ''}`).join('|');

  function renderMenu() {
    $('pMore').innerHTML = `<div class="item"><b>${esc(nomeDe(eu))}</b><br>${esc(eu.email || '')} · ${papelDe(eu)}</div>`
      + (drv.pode === true ? '<div class="hd">Google Drive</div>'
        + (drv.drives.length || !drv.parte ? '<button data-drv-idx>Drives compartilhados</button>' : '')
        + (drv.raiz.length || !drv.parte ? '<button data-drv-d="" data-drv-p="">Meu Drive</button>' : '')
        + (drv.esp ? `<div class="item esp-m" title="${esc(espNota())}">${espHTML(true)}</div>` : '') : '')
      + '<div class="hd">Time</div><button data-acao="equipe">Meu time</button><button data-acao="camps">Campanhas</button><button data-acao="nome">Meu nome</button>'
      + '<div class="hd">Ações</div><button data-acao="resumo">Copiar resumo</button><button data-acao="exportar">Copiar dados</button>'
      + (admin() ? '<button data-acao="importar">Importar dados</button>' : '')
      + '<button data-acao="sair">Sair</button>';
  }

  function render() {
    if (!carregado) return;
    if (dragId) { renderPend = true; return; } // não redesenha no meio de um arrasto
    hoje = iso(new Date());
    if (per.t === 'sem') semanaSel();
    if (view === 'camp') filt = ''; // em Campanhas cada campanha já é uma coluna
    if (filt && !camps.some((c) => c.id === filt)) filt = '';
    if (fQuem && !pessoa(fQuem)) fQuem = '';
    const quadro = view === 'board' || view === 'camp', noDrive = view === 'drive', noTime = view === 'time';
    // saiu da página por outro caminho: o endereço volta a ser o do período, sem criar um passo no "voltar"
    // (enquanto ainda não se sabe se a pessoa vê o Drive, o endereço fica: é ele que reabre a pasta ao recarregar)
    if (!noDrive && location.hash.startsWith('#drive') && (!DRV_URL || drv.pode !== null)) history.replaceState(null, '', hashDe(per));
    if (!noTime && location.hash === '#time') history.replaceState(null, '', hashDe(per));
    renderTopo(); renderLado(); renderCamps(); renderDriveLado(); renderChips(); renderAvisos(); renderMenu();
    $('vBoard').hidden = !quadro; $('vList').hidden = view !== 'list'; $('vCal').hidden = view !== 'cal'; $('vDrive').hidden = !noDrive; $('vTime').hidden = !noTime;
    document.querySelector('.main').classList.toggle('em-pag', noDrive || noTime);
    Array.from($('views').children).forEach((b) => { b.className = b.getAttribute('data-v') === view ? 'on' : ''; });
    if (noDrive) renderDrive(); else if (noTime) renderTime(); else if (quadro) renderBoard(); else if (view === 'list') renderList(); else renderCal();
  }

  /* =========================================================
     Google Drive: na lateral, duas entradas fixas (Drives compartilhados e Meu Drive); na página, as pastas
     e os arquivos, em lista ou em grade com miniaturas.
     Quem lê o Drive é o serviço da pasta drive/ (no Easypanel). A página pede a lista mandando a sessão de
     quem está logado e recebe junto um "bilhete" daquela pasta. É com o bilhete que as miniaturas aparecem,
     a imagem e o vídeo abrem aqui dentro e o arquivo é baixado, sem a pessoa precisar entrar no Google.
     É só leitura, e cada pessoa vê as pastas que um admin escolheu para ela (em Meu time).
     ========================================================= */
  const DRV_URL = String(CFG.driveUrl || '').replace(/\/+$/, '');
  // pode: null = ainda não sei, true = vê, false = não vê, 'erro' = o serviço não respondeu, 'config' = falta ligar a conta do Google
  // idx: está na página que lista os drives compartilhados. b: o bilhete da pasta aberta.
  // parte: a pessoa vê só o que um admin escolheu. padrao: o que vê quem ainda não teve as pastas escolhidas.
  // fechado: o serviço está liberado só para admins (escolher pastas para as pessoas não teria efeito).
  // busca: o serviço sabe procurar pasta pelo nome e abrir uma pasta pelo endereço dela. esp: o espaço do Drive ({ u: usado, t: total, em }).
  const drv = { pode: null, raiz: [], drives: [], d: '', p: '', idx: false, itens: null, erro: '', cortado: false, b: '', parte: false, padrao: 'tudo', fechado: false, busca: false, esp: null, esp0: 0, vindo: false, n: 0, e: 0 };
  let drvCedo = null;            // o pedido do começo do Drive feito na entrada: { t: sessão, pr: promessa }
  const drvIndo = new Map();     // "drive|caminho" -> pedido que ainda não voltou (o mesmo lugar não é pedido duas vezes ao mesmo tempo)
  const drvGuardado = new Map(); // "drive|caminho" -> { em, itens, cortado, b }
  const DKEY = 'chama-criativo-drive'; // { modo }: lista ou grade, guardado neste navegador
  let drvModo = (() => { const g = ler(DKEY); return g && g.modo === 'grade' ? 'grade' : 'lista'; })();
  const drvLinks = new Map();    // "drive|caminho" -> endereço da pasta no Google Drive
  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const FOLHA = '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>';
  const ICO_DRV = {
    pasta: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
    drive: svg('<rect x="3" y="5" width="18" height="6" rx="2"/><rect x="3" y="13" width="18" height="6" rx="2"/><path d="M7 8h.01M7 16h.01"/>'),
    imagem: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="m4 18 5-5 4 4 3-3 4 4"/>'),
    video: svg('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>'),
    audio: svg('<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>'),
    pdf: svg(FOLHA + '<path d="M9 13h6M9 17h4"/>'),
    doc: svg(FOLHA + '<path d="M9 13h6M9 17h4"/>'),
    planilha: svg('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M4 15h16M10 4v16"/>'),
    apresentacao: svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8"/>'),
    design: svg('<path d="M12 21a9 9 0 1 1 9-9c0 2-1.5 3-3.5 3H15a2 2 0 0 0-1.5 3.3c.6.8.1 2.7-1.5 2.7z"/><path d="M7.5 12h.01M9.5 8h.01M14.5 7.5h.01"/>'),
    desenho: svg('<path d="M12 21a9 9 0 1 1 9-9c0 2-1.5 3-3.5 3H15a2 2 0 0 0-1.5 3.3c.6.8.1 2.7-1.5 2.7z"/><path d="M7.5 12h.01M9.5 8h.01M14.5 7.5h.01"/>'),
    zip: svg(FOLHA + '<path d="M10 11h2M10 14h2M10 17h2"/>'),
    outro: svg(FOLHA),
  };
  const ICO_BAIXAR = svg('<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>');
  const ICO_LISTA = svg('<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>');
  const ICO_GRADE = svg('<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>');
  const ICO_PLAY = '<i class="drv-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 6.5v11l9-5.5z"/></svg></i>';
  const GD = '<svg class="gd" viewBox="0 0 87.3 78" aria-hidden="true"><use href="#ico-gdrive"/></svg>';
  const TIPO_DRV = { imagem: 'Imagem', video: 'Vídeo', audio: 'Áudio', pdf: 'PDF', doc: 'Documento', planilha: 'Planilha', apresentacao: 'Apresentação', design: 'Arquivo de design', desenho: 'Desenho', zip: 'Compactado', outro: 'Arquivo' };
  // de quais tipos o Google costuma ter miniatura: na lista, só foto e vídeo; na grade, também PDF e arquivo de design
  const MINI_LISTA = { imagem: 1, video: 1 }, MINI_GRADE = { imagem: 1, video: 1, pdf: 1, design: 1 };
  const tamanho = (b) => {
    if (typeof b !== 'number' || b < 0) return '';
    const u = ['bytes', 'KB', 'MB', 'GB', 'TB']; let i = 0, v = b;
    while (v >= 1000 && i < u.length - 1) { v /= 1000; i++; }
    return (i === 0 ? String(v) : v.toLocaleString('pt-BR', { maximumFractionDigits: v < 10 ? 1 : 0 })) + ' ' + u[i];
  };
  const diaDe = (ts) => { const d = new Date(ts); return isNaN(d) ? '' : `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`; };
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const drvMeta = (x) => [(TIPO_DRV[x.k] || TIPO_DRV.outro) + (x.google ? ' Google' : ''), tamanho(x.tam), x.mod ? diaDe(x.mod) : ''].filter(Boolean).join(' · ');
  // endereço de um arquivo no serviço: mini (miniatura), ver (abre aqui) ou baixar
  const drvUrl = (tipo, b, x, q) => `${DRV_URL}/${tipo}/${b}/${encodeURIComponent(x.id)}${q || ''}`;
  const drvAbre = (x, b) => !!(b && x && x.id && !x.google); // dá para ver ou baixar por aqui
  // vídeo não se baixa por aqui: o botão leva direto para o download do Google Drive (de lá vem mais rápido)
  const drvFora = (x) => !!(x && x.k === 'video' && x.id && !x.google);
  const drvForaLink = (x) => 'https://drive.google.com/uc?export=download&id=' + encodeURIComponent(x.id);
  // relé: quando o serviço tem um, os arquivos chegam por ele (um ponto da rede perto da pessoa, direto do Google),
  // bem mais rápido do que dando a volta pelo serviço. Vale para assistir, ver a foto original e baixar.
  const drvRele = new Map(); // bilhete da pasta -> endereço do relé
  let releFora = 0;          // o relé falhou: até esta hora, tudo vem pelo serviço mesmo
  let zipAtivo = null;       // a pasta que o navegador está baixando agora (ver "baixar a pasta", mais abaixo)
  const RELE_OK = /^(https:\/\/[a-z0-9.-]+|http:\/\/localhost:\d+)$/i;
  const releCaiu = () => { releFora = Date.now() + 10 * 60000; };
  // quando algo não abre pelo relé, a culpa pode ser do arquivo (formato que o navegador não abre), não do relé.
  // Para saber, a página pede ao relé só o primeiro pedacinho do arquivo: se vier, o caminho todo está de pé.
  // Devolve 'vivo' (o relé entregou), 'recusou' (ele respondeu, mas não liberou) ou 'caiu' (e aí ele descansa).
  const releComo = async (url) => {
    const c = new AbortController(), h = setTimeout(() => c.abort(), 8000);
    let st = 0;
    try { st = (await fetch(url, { headers: { range: 'bytes=0-0' }, signal: c.signal, cache: 'no-store' })).status; } catch { /* sem resposta */ }
    clearTimeout(h); c.abort();
    if ([200, 206, 416].includes(st)) return 'vivo';
    if ([401, 403, 404, 415].includes(st)) return 'recusou';
    releCaiu();
    return 'caiu';
  };
  const drvPeloRele = (tipo, b, x) => { const v = drvRele.get(b); return v && Date.now() > releFora ? `${v}/${tipo}/${b}/${encodeURIComponent(x.id)}` : ''; };
  // vídeo baixa por aqui quando a pasta tem relé (o caminho rápido); sem relé, o download dele é pelo Google Drive
  // (pelo serviço seria lento demais)
  const drvVideoFora = (x, b) => drvFora(x) && !(drvAbre(x, b) && drvRele.get(b));
  const drvToca = (b, x) => ((x.ver === 'video' || x.ver === 'audio') && drvPeloRele('ver', b, x)) || drvUrl('ver', b, x);

  // endereço da página: #drives (os drives compartilhados), #drive (Meu Drive), #drive/Pasta/Subpasta, #drive@códigoDoDrive/Pasta
  const drvHash = (d, p) => '#drive' + (d ? '@' + d : '') + (p ? '/' + p.split('/').map(encodeURIComponent).join('/') : '');
  function drvDoHash() {
    if (location.hash === '#drives') return { d: '', p: '', idx: true };
    const m = /^#drive(?:@([A-Za-z0-9_-]+))?(?:\/(.*))?$/.exec(location.hash);
    if (!m) return null;
    try { return { d: m[1] || '', p: m[2] ? m[2].split('/').map(decodeURIComponent).join('/') : '', idx: false }; } catch { return { d: '', p: '', idx: false }; }
  }
  // um pedido ao serviço do Drive, sempre com a sessão de quem está logado
  async function drvChamar(rota, corpo) {
    try {
      const r = await fetch(DRV_URL + rota, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: sess && sess.token, ...corpo }) });
      const j = await r.json().catch(() => null);
      return j && typeof j === 'object' ? j : { ok: false, erro: 'drive' };
    } catch { return { ok: false, erro: 'rede' }; }
  }
  function drvPedir(d, p, novo) {
    const k = d + '|' + p, indo = drvIndo.get(k);
    if (indo && !novo) return indo;
    const pr = drvChamar('/listar', { d, p, novo: !!novo });
    drvIndo.set(k, pr);
    pr.then(() => { if (drvIndo.get(k) === pr) drvIndo.delete(k); });
    return pr;
  }
  const igual = (a, b) => a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
  function drvGuardar(d, p, r) {
    let itens = Array.isArray(r.itens) ? r.itens : [];
    const k = d + '|' + p, antes = drvGuardado.get(k);
    // nada mudou: fica a mesma lista (a página não é redesenhada, e as miniaturas não piscam)
    if (antes && igual(antes.itens, itens)) itens = antes.itens;
    const b = typeof r.b === 'string' && /^[a-f0-9]{48}$/.test(r.b) ? r.b : '';
    drvGuardado.set(k, { em: Date.now(), itens, cortado: r.cortado === true, b });
    if (b && typeof r.v === 'string' && RELE_OK.test(r.v)) { if (drvRele.size > 400) drvRele.clear(); drvRele.set(b, r.v); } else if (b) drvRele.delete(b);
    itens.forEach((x) => { if (x.pasta && x.link) drvLinks.set(d + '|' + x.c, x.link); });
    if (!d && !p) {
      const drives = Array.isArray(r.drives) ? r.drives : [];
      drv.raiz = itens.filter((x) => x.pasta); if (!igual(drv.drives, drives)) drv.drives = drives;
      drv.parte = r.parte === true; if (r.padrao === 'tudo' || r.padrao === 'nada') drv.padrao = r.padrao;
      drv.fechado = r.fechado === true; drv.busca = r.busca === true;
    }
    return drvGuardado.get(d + '|' + p);
  }
  /* Ao entrar no painel, a parte do Drive aparece na hora, sem esperar o serviço:
     - quem já entrou antes neste aparelho vê o que viu da última vez (fica guardado no navegador e sai junto com a sessão);
     - o admin, mesmo na primeira vez, já vê as duas entradas.
     Por trás, o serviço confirma se a pessoa ainda vê o Drive e manda a lista de agora. Nada aqui libera acesso:
     quem confere cada pedido é o serviço. */
  function drvLembrar() {
    const g = drvGuardado.get('|');
    if (drv.pode !== true || !eu || !g) return;
    gravar(LKEY, { id: eu.id, itens: g.itens.slice(0, 300), cortado: g.cortado || g.itens.length > 300, drives: drv.drives, parte: drv.parte, padrao: drv.padrao, fechado: drv.fechado, busca: drv.busca, em: Date.now(), esp: drv.esp ? { u: drv.esp.u, t: drv.esp.t, em: drv.esp.em || (drv.esp0 || 0) } : null });
  }
  // endereço de uma página do Drive (ao recarregar ou chegar por um link): abre essa página
  function drvPeloEndereco() { const dv = drvDoHash(); if (dv && dv.idx) drvIndice(true); else if (dv) drvAbrir(dv.d, dv.p, true); else render(); }
  async function drvIniciar() {
    if (view === 'drive') view = viewAntes;
    drv.pode = null; drv.raiz = []; drv.drives = []; drv.itens = null; drv.erro = ''; drv.idx = false; drv.b = ''; drv.parte = false; drv.fechado = false; drv.busca = false; drv.esp = null; drv.esp0 = 0; drv.vindo = false; drv.n++; drv.e++;
    drvGuardado.clear(); drvLinks.clear(); drvIndo.clear(); drvRele.clear(); psZerar(); zipParar();
    const cedo = drvCedo; drvCedo = null;
    if (!DRV_URL) return;
    const meu = drv.e;
    const pr = cedo && sess && cedo.t === sess.token ? cedo.pr : drvChamar('/listar', { d: '', p: '', novo: false });
    drvIndo.set('|', pr); pr.then(() => { if (drvIndo.get('|') === pr) drvIndo.delete('|'); });
    // 1) na hora
    const g = ler(LKEY), DIA = 86400000;
    // (lembrança de mais de um mês não vale; o número do espaço, de mais de uma semana)
    if (g && eu && g.id === eu.id && Array.isArray(g.itens) && Array.isArray(g.drives) && Date.now() - g.em < 30 * DIA) {
      drv.pode = true;
      drvGuardar('', '', g).em = 0; // aparece já, e a lista de agora entra no lugar quando chegar
      if (g.esp && typeof g.esp.u === 'number' && Date.now() - g.esp.em < 7 * DIA) { drv.esp = { u: g.esp.u, t: typeof g.esp.t === 'number' && g.esp.t > 0 ? g.esp.t : null, em: 0 }; drv.esp0 = g.esp.em; }
    } else if (admin()) { drv.pode = true; drv.vindo = true; }
    const antes = drv.pode === true;
    if (antes) { drvPeloEndereco(); drvEspaco(); }
    // 2) por trás
    const r = await pr;
    if (meu !== drv.e) return;
    drv.vindo = false;
    if (r.ok) {
      drv.pode = true; drvGuardar('', '', r); drvLembrar(); drvEspaco();
      if (antes) render(); else drvPeloEndereco();
      return;
    }
    drv.pode = r.erro === 'permissao' || r.erro === 'sessao' ? false : r.erro === 'config' ? 'config' : 'erro';
    if (drv.pode === false || drv.pode === 'config') gravar(LKEY, null);
    // o que estava na tela de memória sai: a página do Drive volta aos materiais, e a janela de escolher pasta fecha
    if (view === 'drive') view = viewAntes;
    if ($('dPasta').open) $('dPasta').close();
    if ($('dDrvP').open) $('dDrvP').close();
    render();
  }
  // abre uma pasta (do Meu Drive ou de um drive compartilhado) na página
  async function drvAbrir(d, p, semEndereco, novo) {
    if (drv.pode !== true) return;
    if (!pagina()) viewAntes = view;
    view = 'drive'; drvEspaco();
    drv.d = d; drv.p = p; drv.idx = false;
    const k = d + '|' + p, meu = ++drv.n, g = novo ? null : drvGuardado.get(k);
    if (!semEndereco && location.hash !== drvHash(d, p)) location.hash = drvHash(d, p); // o "voltar" do navegador volta à pasta anterior
    // pasta que já foi vista aparece na hora; se faz mais de um minuto, a lista de agora é buscada por trás e entra no lugar
    if (g) { drv.itens = g.itens; drv.cortado = g.cortado; drv.b = g.b; drv.erro = ''; render(); if (Date.now() - g.em < 60000) return; }
    else { drv.itens = null; drv.erro = ''; drv.b = ''; render(); }
    const r = await drvPedir(d, p, novo);
    if (meu !== drv.n) { if (r.ok && drv.pode === true) drvGuardar(d, p, r); return; } // a pessoa já abriu outra pasta: o que chegou fica guardado
    if (r.ok) { const x = drvGuardar(d, p, r); drv.itens = x.itens; drv.cortado = x.cortado; drv.b = x.b; drv.erro = ''; if (!d && !p) drvLembrar(); }
    else if (!g || r.erro === 'nao_encontrado' || r.erro === 'permissao') { drvGuardado.delete(k); drv.itens = null; drv.b = ''; drv.erro = r.erro || 'drive'; }
    // (falha passageira com a lista de antes na tela: ela continua lá)
    render();
  }
  // abre a página com a lista dos drives compartilhados
  async function drvIndice(semEndereco, novo) {
    if (drv.pode !== true) return;
    if (!pagina()) viewAntes = view;
    view = 'drive'; drvEspaco();
    drv.idx = true; drv.d = ''; drv.p = ''; drv.itens = []; drv.erro = ''; drv.b = ''; drv.cortado = false;
    const meu = ++drv.n, g = drvGuardado.get('|');
    if (!semEndereco && location.hash !== '#drives') location.hash = '#drives';
    render();
    if (!novo && g && Date.now() - g.em < 60000) return;
    const r = await drvPedir('', '', novo);
    if (r.ok && drv.pode === true) { drvGuardar('', '', r); drvLembrar(); }
    if (meu !== drv.n) return;
    if (!r.ok && (!g || novo)) drv.erro = r.erro || 'drive';
    render();
  }
  // o mouse parou em cima de uma pasta (ou o dedo encostou nela): a lista dela já vai sendo buscada, para abrir sem espera
  let drvAdiantaT = null;
  function drvAdiantar(d, p) {
    const k = d + '|' + p, g = drvGuardado.get(k);
    if (drv.pode !== true || drvIndo.has(k) || drvIndo.size >= 3 || (g && Date.now() - g.em < 60000)) return;
    const e = drv.e;
    drvPedir(d, p, false).then((r) => { if (r.ok && e === drv.e && drv.pode === true) drvGuardar(d, p, r); });
  }

  /* ---------- espaço do Google Drive: quanto já foi usado e quanto a conta tem ----------
     Aparece no rodapé da lateral, em cima de quem está logado (e no menu "Mais ações", para o celular).
     O número vem do Google. Em conta de organização ele vale para a organização inteira. */
  // como o Google mostra: 1 TB = 1024 GB
  const espTxt = (b) => {
    const u = ['bytes', 'KB', 'MB', 'GB', 'TB', 'PB']; let i = 0, v = b;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return v.toLocaleString('pt-BR', { maximumFractionDigits: i === 0 ? 0 : v < 10 ? 2 : v < 100 ? 1 : 0 }) + ' ' + u[i];
  };
  async function drvEspaco() {
    if (drv.pode !== true || drvEspaco.indo || (drv.esp && Date.now() - drv.esp.em < 10 * 60000)) return;
    drvEspaco.indo = true;
    const meu = drv.e, r = await drvChamar('/espaco', {});
    drvEspaco.indo = false;
    if (meu !== drv.e || !r.ok || typeof r.usado !== 'number' || !(r.usado >= 0)) return; // sem número, a barra só não aparece
    drv.esp = { u: r.usado, t: typeof r.total === 'number' && r.total > 0 ? r.total : null, em: Date.now() };
    drvLembrar();
    render();
  }
  // a barra (ou só o texto, em conta sem limite). curto: a versão do menu "Mais ações"
  function espHTML(curto) {
    const e = drv.pode === true ? drv.esp : null;
    if (!e) return '';
    const pct = e.t ? Math.min(100, (e.u / e.t) * 100) : null;
    const frase = e.t ? `${espTxt(e.u)} de ${espTxt(e.t)} usados` : `${espTxt(e.u)} usados`;
    const pctTxt = pct === null ? '' : pct > 0 && pct < 1 ? '<1%' : Math.round(pct) + '%';
    const barra = pct === null ? '' : `<div class="esp-b${pct >= 95 ? ' cheio' : pct >= 80 ? ' quase' : ''}" role="progressbar" aria-label="Espaço usado no Google Drive" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}" aria-valuetext="${esc(frase)}"><i style="width:${Math.max(pct, 1.5).toFixed(2)}%"></i></div>`;
    // na lateral: uma linha (ícone do Drive, o usado e o total, a porcentagem) e a barra embaixo
    return curto ? barra + `<small>${esc(frase)}${pctTxt ? ' · ' + pctTxt : ''}</small>`
      : `<div class="esp-t">${GD}<b>${esc(frase)}</b>${pctTxt ? `<span>${pctTxt}</span>` : ''}</div>` + barra;
  }
  const espNota = () => {
    const e = drv.esp;
    return e ? (e.t ? `Livre: ${espTxt(Math.max(0, e.t - e.u))}. ` : '') + 'Número informado pelo Google para a conta ligada ao Criativo. Em conta de organização, vale para a organização inteira (Drive, e-mail e fotos).' : '';
  };

  function renderDriveLado() {
    const esp = $('sideEsp'), eh = espHTML(false);
    esp.hidden = !eh; esp.title = espNota(); esp.setAttribute('aria-label', 'Espaço do Google Drive');
    if (esp.innerHTML !== eh) esp.innerHTML = eh;
    const sec = $('drvSec'), nav = $('drvNav');
    const mostra = !!DRV_URL && (drv.pode === true || ((drv.pode === 'erro' || drv.pode === 'config') && admin())); // problema no serviço: só o admin fica sabendo
    sec.hidden = !mostra; nav.hidden = !mostra;
    if (!mostra) { nav.innerHTML = ''; return; }
    if (drv.pode === 'config') { nav.innerHTML = '<p class="drv-aviso">Falta conectar a conta do Google.</p>'; return; }
    if (drv.pode === 'erro') { nav.innerHTML = '<button class="nv mais" data-drv-novo>Não carregou. Tentar de novo</button>'; return; }
    // duas entradas fixas, de uma linha só (sem contador): a lateral não cresce com as pastas nem com a quantidade de drives.
    // Quem tem pastas escolhidas por um admin vê só a entrada que tem alguma coisa.
    const aqui = view === 'drive', noComp = aqui && (drv.idx || !!drv.d), noMeu = aqui && !noComp;
    let h = '';
    if (drv.drives.length || !drv.parte) h += `<button class="nv ic${noComp ? ' on' : ''}" data-drv-idx title="Drives compartilhados do time">${ICO_DRV.drive}Drives compartilhados</button>`;
    if (drv.raiz.length || !drv.parte) h += `<button class="nv ic${noMeu ? ' on' : ''}" data-drv-d="" data-drv-p="" title="Pastas do Meu Drive">${ICO_DRV.pasta}Meu Drive</button>`;
    nav.innerHTML = h || '<p class="drv-aviso">Nenhuma pasta liberada para você ainda.</p>';
  }

  // miniatura do arquivo (quando o Google tem) ou o ícone do tipo
  function drvMini(x, grade) {
    const tem = drvAbre(x, drv.b) && !!(grade ? MINI_GRADE : MINI_LISTA)[x.k];
    return { tem, h: tem ? `<img class="drv-mini" loading="lazy" decoding="async" alt="" data-k="${esc(x.k)}" src="${esc(drvUrl('mini', drv.b, x))}">${x.k === 'video' ? ICO_PLAY : ''}` : (ICO_DRV[x.k] || ICO_DRV.outro) };
  }
  let drvPintado = []; // o que está desenhado: a lista só é refeita quando algo muda (senão as miniaturas piscariam a cada atualização do painel)
  function renderDrive() {
    const partes = drv.p ? drv.p.split('/') : [], dr = drv.d ? drv.drives.find((x) => x.id === drv.d) : null;
    const nomeDr = dr ? dr.n : drv.d ? 'Drive compartilhado' : '';
    // caminho no topo: cada pedaço volta para aquele lugar
    let c = '<button class="cr1" data-voltar>Criativo</button><span class="cr1">/</span><span class="cr1">Google Drive</span><span class="cr1">/</span>';
    if (drv.idx) c += '<b>Drives compartilhados</b>';
    else if (drv.d) c += '<button data-drv-idx>Drives compartilhados</button><span>/</span>' + (partes.length ? `<button data-drv-d="${esc(drv.d)}" data-drv-p="">${esc(nomeDr)}</button><span>/</span>` : `<b>${esc(nomeDr)}</b>`);
    else c += partes.length ? '<button data-drv-d="" data-drv-p="">Meu Drive</button><span>/</span>' : '<b>Meu Drive</b>';
    partes.forEach((n, i) => {
      c += i === partes.length - 1 ? `<b>${esc(n)}</b>` : `<button data-drv-d="${esc(drv.d)}" data-drv-p="${esc(partes.slice(0, i + 1).join('/'))}">${esc(n)}</button><span>/</span>`;
    });
    $('crumb').innerHTML = c;
    $('h1').textContent = drv.idx ? 'Drives compartilhados' : partes.length ? partes[partes.length - 1] : nomeDr || 'Meu Drive';

    const itens = drv.idx ? [] : drv.itens || [], pastas = itens.filter((x) => x.pasta).length, arqs = itens.length - pastas;
    $('sub').textContent = drv.erro ? '' : drv.idx ? (drv.drives.length ? plural(drv.drives.length, 'drive compartilhado', 'drives compartilhados') : drv.vindo ? 'Carregando…' : 'Nenhum drive compartilhado')
      : drv.itens === null ? 'Carregando…'
        : ([pastas ? plural(pastas, 'pasta', 'pastas') : '', arqs ? plural(arqs, 'arquivo', 'arquivos') : ''].filter(Boolean).join(' · ') || 'Pasta vazia') + (drv.parte && !drv.d && !drv.p ? ' · só as pastas liberadas para você' : '');

    const acima = partes.length ? partes.slice(0, -1).join('/') : null;
    const link = drv.idx ? '' : drvLinks.get(drv.d + '|' + drv.p) || (drv.d && !drv.p ? 'https://drive.google.com/drive/folders/' + encodeURIComponent(drv.d) : '');
    const modo = (k, ico, nome) => `<button data-drv-modo="${k}" class="${drvModo === k ? 'on' : ''}" aria-pressed="${drvModo === k}" title="${k === 'grade' ? 'Miniaturas grandes, lado a lado' : 'Um embaixo do outro'}">${ico}${nome}</button>`;
    $('drvBar').innerHTML = '<button class="pbtn" data-voltar>← Materiais</button>'
      + (acima !== null ? `<button class="pbtn" data-drv-d="${esc(drv.d)}" data-drv-p="${esc(acima)}">↑ Pasta acima</button>` : drv.d ? '<button class="pbtn" data-drv-idx>↑ Drives compartilhados</button>' : '')
      + '<span class="sp"></span>'
      + (drv.idx ? '' : `<div class="views drv-modo" role="group" aria-label="Como ver os arquivos">${modo('lista', ICO_LISTA, 'Lista')}${modo('grade', ICO_GRADE, 'Grade')}</div>`)
      + '<button class="pbtn" data-drv-novo>Atualizar</button>'
      + (!drv.idx && drv.p && drv.b && !drv.erro ? `<button class="pbtn drv-zip" data-drv-zip title="Baixar os arquivos desta pasta num .zip (os vídeos ficam de fora)">${ICO_BAIXAR}Baixar pasta</button>` : '')
      + (link ? `<a class="lk drv-fora" href="${esc(link)}" target="_blank" rel="noopener" data-stop="1">Abrir no Google Drive ↗</a>` : '');

    const lista = $('drvList'), marca = [drv.idx ? drv.drives : drv.itens, drvModo, drv.erro, drv.b, drv.cortado, drv.idx, drv.d, drv.vindo];
    if (lista.childElementCount && marca.every((v, i) => v === drvPintado[i])) return;
    drvPintado = marca;
    const grade = drvModo === 'grade' && !drv.idx && !drv.erro && itens.length > 0;
    const bx = (x, i) => (drvVideoFora(x, drv.b) ? `<a class="drv-bx fora" href="${esc(drvForaLink(x))}" target="_blank" rel="noopener" data-stop="1" title="Baixar pelo Google Drive" aria-label="Baixar ${esc(x.n)} pelo Google Drive">${ICO_BAIXAR}</a>`
      : drvAbre(x, drv.b) ? `<button class="drv-bx" data-drv-bx="${i}" title="Baixar" aria-label="Baixar ${esc(x.n)}">${ICO_BAIXAR}</button>` : '');
    let h;
    if (drv.erro === 'nao_encontrado') h = '<p class="drv-msg">Esta pasta não existe mais ou mudou de nome.<br><button class="lk" data-drv-d="" data-drv-p="">Voltar ao Meu Drive</button></p>';
    else if (drv.erro) h = `<p class="drv-msg">${drv.erro === 'permissao' ? 'Você não tem permissão para ver esta pasta.' : 'Não foi possível abrir o Google Drive agora.'}<br><button class="lk" data-drv-novo>Tentar de novo</button></p>`;
    else if (drv.idx) {
      h = drv.drives.map((x) => `<button class="drv-it pasta" data-drv-d="${esc(x.id)}" data-drv-p=""><span class="drv-ic">${ICO_DRV.drive}</span><span class="drv-tx"><b>${esc(x.n)}</b><small>Drive compartilhado</small></span><i class="vai">›</i></button>`).join('')
        || `<p class="drv-msg">${drv.vindo ? 'Carregando…' : 'Nenhum drive compartilhado por aqui.'}</p>`;
    } else if (drv.itens === null) h = '<p class="drv-msg">Carregando…</p>';
    else if (grade) {
      // grade: miniaturas grandes, para bater o olho no que tem na pasta
      h = itens.map((x, i) => {
        if (x.pasta) return `<button class="drv-tile pasta" data-drv-d="${esc(drv.d)}" data-drv-p="${esc(x.c)}" title="${esc(x.n)}"><span class="drv-th">${ICO_DRV.pasta}</span><b>${esc(x.n)}</b><small>Pasta</small></button>`;
        const m = drvMini(x, true);
        return `<div class="drv-tile"><button class="drv-ab" data-drv-ver="${i}" title="${esc(x.n)}"><span class="drv-th${m.tem ? ' foto' : ''}">${m.h}</span><b>${esc(x.n)}</b><small>${esc([(TIPO_DRV[x.k] || TIPO_DRV.outro) + (x.google ? ' Google' : ''), tamanho(x.tam)].filter(Boolean).join(' · '))}</small></button>${bx(x, i)}</div>`;
      }).join('');
    } else {
      // lista: um embaixo do outro, com a miniatura pequena das fotos e dos vídeos
      h = itens.map((x, i) => {
        if (x.pasta) return `<button class="drv-it pasta" data-drv-d="${esc(drv.d)}" data-drv-p="${esc(x.c)}"><span class="drv-ic">${ICO_DRV.pasta}</span><span class="drv-tx"><b>${esc(x.n)}</b><small>Pasta</small></span><i class="vai">›</i></button>`;
        const m = drvMini(x, false);
        return `<div class="drv-it arq"><button class="drv-ab" data-drv-ver="${i}"><span class="drv-ic${m.tem ? ' foto' : ''}">${m.h}</span><span class="drv-tx"><b>${esc(x.n)}</b><small>${esc(drvMeta(x))}</small></span></button>${bx(x, i) || '<span class="drv-bx0" aria-hidden="true"></span>'}</div>`;
      }).join('') || '<p class="drv-msg">Esta pasta está vazia.</p>';
    }
    if (!drv.erro && !drv.idx && drv.cortado) h += '<p class="drv-msg">A pasta tem mais itens do que cabe aqui. Abra no Google Drive para ver todos.</p>';
    lista.className = grade ? 'drv-grid' : 'drv-list';
    lista.innerHTML = h;
  }

  /* ---------- arquivo do Drive: ver aqui dentro, baixar ou abrir no Google Drive ---------- */
  const vr = { lista: [], i: -1, b: '' }; // os arquivos da pasta, qual está aberto e o bilhete da pasta
  // a lista pode estar na tela há horas: antes de abrir ou baixar, garante um bilhete que ainda vale
  async function drvFresco(x) {
    const d = drv.d, p = drv.p, g = drvGuardado.get(d + '|' + p);
    if (g && Date.now() - g.em < 3600000) return x;
    const r = await drvPedir(d, p, false);
    if (!r.ok || d !== drv.d || p !== drv.p || drv.idx) return x;
    const n = drvGuardar(d, p, r);
    drv.itens = n.itens; drv.cortado = n.cortado; drv.b = n.b; render();
    return n.itens.find((y) => !y.pasta && y.id && y.id === x.id) || x;
  }
  async function drvVer(i) {
    let x = drv.itens && drv.itens[i];
    if (!x || x.pasta) return;
    x = await drvFresco(x);
    vr.lista = (drv.itens || []).filter((y) => !y.pasta); vr.i = vr.lista.indexOf(x); vr.b = drv.b;
    if (vr.i < 0) { vr.lista = [x]; vr.i = 0; }
    pintarVer(); abrir($('dVer'));
  }
  function verPasso(dir) {
    const n = vr.i + dir;
    if (n < 0 || n >= vr.lista.length) return;
    vr.i = n; pintarVer();
  }
  // o que aparece no lugar do arquivo quando ele não abre aqui
  function verAviso(msg, k) {
    $('vrPal').innerHTML = `<div class="vr-nada"><span class="vr-ico">${ICO_DRV[k] || ICO_DRV.outro}</span><p>${esc(msg)}</p></div>`;
  }
  function pintarVer() {
    const x = vr.lista[vr.i];
    if (!x) return;
    const pode = drvAbre(x, vr.b), noGoogle = /^https:\/\/drive\.google\.com\//.test(x.link || '');
    $('vrN').textContent = x.n;
    $('vrM').textContent = drvMeta(x) + (vr.lista.length > 1 ? ` · ${vr.i + 1} de ${vr.lista.length}` : '');
    const fora = drvVideoFora(x, vr.b);
    $('vrBx').hidden = !pode || fora;
    $('vrBg').hidden = !fora; if (fora) $('vrBg').href = drvForaLink(x); else $('vrBg').removeAttribute('href');
    $('vrGd').hidden = !noGoogle; if (noGoogle) $('vrGd').href = x.link; else $('vrGd').removeAttribute('href');
    document.querySelectorAll('#dVer .vr-nav').forEach((b) => { const dir = +b.getAttribute('data-ver-passo'); b.hidden = vr.lista.length < 2; b.disabled = dir < 0 ? vr.i === 0 : vr.i === vr.lista.length - 1; });
    const previa = pode ? drvUrl('mini', vr.b, x, '?g=1') : '', inteiro = pode ? drvUrl('ver', vr.b, x) : '';
    // vídeo e áudio: pelo relé quando há um; se ele falhar, o próprio player volta para o serviço (data-volta)
    const toca = pode ? drvToca(vr.b, x) : '', volta = toca !== inteiro ? ` data-volta="${esc(inteiro)}"` : '';
    const pal = $('vrPal');
    pal.setAttribute('data-k', x.k);
    if (pode && x.ver === 'imagem') {
      // a prévia aparece na hora; quando o navegador sabe abrir o original (e ele não é enorme), troca por ele
      pal.innerHTML = `<img class="vr-img" alt="${esc(x.n)}" src="${esc(previa)}"${x.nat && (x.tam || 0) <= 40e6 ? ` data-orig="${esc(inteiro)}"` : ''}>`;
      const im = pal.firstElementChild, orig = im.getAttribute('data-orig');
      if (orig) {
        const o = new Image(), rapido = drvPeloRele('ver', vr.b, x);
        o.onload = () => { if (im.isConnected && im.getAttribute('data-orig') === orig) { im.src = o.src; im.classList.add('orig'); } };
        // não abriu pelo relé: se o relé entregou, é o navegador que não abre esta foto (fica a prévia); senão, vem pelo serviço
        if (rapido) o.onerror = () => { o.onerror = null; releComo(rapido).then((como) => { if (como !== 'vivo') o.src = orig; }); };
        o.src = rapido || orig;
      }
    } else if (pode && x.ver === 'video') pal.innerHTML = `<video class="vr-vid" controls autoplay playsinline preload="metadata" poster="${esc(previa)}" src="${esc(toca)}"${volta}></video>`;
    else if (pode && x.ver === 'audio') pal.innerHTML = `<div class="vr-nada"><span class="vr-ico">${ICO_DRV.audio}</span><audio class="vr-aud" controls autoplay src="${esc(toca)}"${volta}></audio></div>`;
    else {
      const msg = x.google ? 'Este é um documento do Google. Ele abre no Google Drive.' : drvFora(x) ? `Este vídeo não abre aqui dentro (formato de edição). ${fora ? 'Baixe pelo Google Drive' : 'Baixe'} para assistir.`
        : pode ? 'Este tipo de arquivo não abre aqui dentro. Você pode baixar ou abrir no Google Drive.' : 'Este arquivo só abre no Google Drive.';
      pal.innerHTML = `<div class="vr-nada">${pode && MINI_GRADE[x.k] ? `<img class="vr-img peq" alt="" src="${esc(previa)}">` : `<span class="vr-ico">${ICO_DRV[x.k] || ICO_DRV.outro}</span>`}<p>${msg}</p></div>`;
    }
  }
  // miniatura ou arquivo que não carregou: no lugar entra o ícone (na lista) ou a explicação (no visualizador)
  document.addEventListener('error', (e) => {
    const t = e.target;
    if (!t || !t.classList) return;
    if (t.classList.contains('drv-mini')) {
      const pai = t.parentElement, k = t.getAttribute('data-k');
      if (pai) { pai.classList.remove('foto'); pai.innerHTML = ICO_DRV[k] || ICO_DRV.outro; }
      return;
    }
    if (!t.closest || !t.closest('#vrPal')) return;
    const k = $('vrPal').getAttribute('data-k');
    const xv = vr.lista[vr.i];
    const semTocar = () => verAviso(t.classList.contains('vr-vid') ? `Este vídeo não toca no navegador (formato de edição ou arquivo muito pesado). ${!xv || drvVideoFora(xv, vr.b) ? 'Baixe pelo Google Drive' : 'Baixe'} para assistir.` : 'Não foi possível tocar este áudio aqui. Você pode baixar ou abrir no Google Drive.', k);
    // não tocou pelo relé. Se o relé entregou o arquivo, é o navegador que não toca este formato: o aviso sai na hora
    // e o relé continua valendo. Se o relé não respondeu, o player volta para o serviço, do ponto em que estava, e o
    // relé descansa 10 minutos.
    const volta = t.getAttribute && t.getAttribute('data-volta');
    if (volta && (t.classList.contains('vr-vid') || t.classList.contains('vr-aud'))) {
      const onde = t.currentTime || 0, pelo = t.currentSrc || t.getAttribute('src');
      t.removeAttribute('data-volta');
      releComo(pelo).then((como) => {
        if (!t.isConnected) return; // a pessoa já passou para outro arquivo
        if (como === 'vivo' && !onde) { semTocar(); return; }
        if (onde > 0) t.addEventListener('loadedmetadata', () => { try { t.currentTime = onde; } catch { /* começa do início */ } }, { once: true });
        t.src = volta; t.load();
        const pr = t.play(); if (pr && pr.catch) pr.catch(() => {});
      });
      return;
    }
    if (t.classList.contains('vr-img')) {
      const orig = t.getAttribute('data-orig');
      if (orig && t.getAttribute('src') !== orig) { t.src = orig; return; } // sem prévia: tenta o arquivo original
      if (t.classList.contains('peq')) { const s = document.createElement('span'); s.className = 'vr-ico'; s.innerHTML = ICO_DRV[k] || ICO_DRV.outro; t.replaceWith(s); return; }
      verAviso('Não foi possível mostrar esta imagem aqui. Você pode baixar ou abrir no Google Drive.', k);
    } else if (t.classList.contains('vr-vid') || t.classList.contains('vr-aud')) semTocar();
  }, true);

  // baixar: o arquivo vem do Google e vai direto para os downloads do navegador. Passa pelo relé quando há um e ele
  // responde (bem mais rápido); senão, pelo serviço. Vídeo só desce pelo relé: se ele não responder, o download do
  // vídeo abre no Google Drive (pelo serviço seria lento demais).
  const drvNoGoogle = (x) => {
    const a = document.createElement('a');
    a.href = drvForaLink(x); a.target = '_blank'; a.rel = 'noopener'; a.hidden = true; a.setAttribute('data-stop', '1');
    document.body.appendChild(a); a.click(); a.remove();
  };
  async function drvBaixar(x, b) {
    if (!drvAbre(x, b)) return;
    const confere = async (url) => {
      const c = new AbortController(), h = setTimeout(() => c.abort(), 8000);
      try { return (await fetch(url, { method: 'HEAD', signal: c.signal })).status; } catch { return 0; } finally { clearTimeout(h); }
    };
    const video = drvFora(x);
    const onde = async (bil) => {
      const rapido = drvPeloRele('baixar', bil, x);
      if (rapido) {
        const st = await confere(rapido);
        if ([200, 401, 403, 404].includes(st) || (st === 415 && !video)) return { url: rapido, st };
        if (st !== 415) releCaiu(); // o relé não respondeu direito: este e os próximos vão pelo serviço
      }
      if (video) return { google: true, st: 200, espera: !!rapido };
      const url = drvUrl('baixar', bil, x);
      return { url, st: await confere(url) };
    };
    let o = await onde(b);
    if (o.st === 401 || o.st === 403) {
      // o bilhete venceu (a página ficou aberta por muito tempo): pega outro e tenta de novo
      const d = drv.d, p = drv.p, r = await drvPedir(d, p, false);
      if (r.ok && typeof r.b === 'string' && r.b) {
        if (d === drv.d && p === drv.p && !drv.idx) { drv.b = drvGuardar(d, p, r).b; if ($('dVer').open) vr.b = drv.b; }
        b = r.b; o = await onde(b);
      }
    }
    const st = o.st;
    if (st !== 200) { toast(st === 404 ? 'Este arquivo não está mais nesta pasta. Atualize a lista.' : st === 0 ? 'Sem conexão para baixar agora.' : 'Não foi possível baixar agora. Tente de novo.', true); return; }
    if (o.google) {
      // vídeo sem o relé: abre o download do Google Drive em outra aba. Se a espera pelo relé foi longa, o navegador
      // pode barrar a aba nova; no próximo clique ela abre na hora (o relé já está descansando).
      drvNoGoogle(x);
      toast(o.espera ? 'O caminho rápido não respondeu. O download abre pelo Google Drive; se a aba não abrir, clique em baixar de novo.' : 'O caminho rápido está fora do ar. O download abre pelo Google Drive.', true);
      return;
    }
    if (sujo || escrevendo) await flush(); // nada fica sem salvar antes de o navegador começar o download
    const a = document.createElement('a');
    a.href = o.url; a.rel = 'noopener'; a.hidden = true; a.setAttribute('data-stop', '1');
    document.body.appendChild(a); a.click(); a.remove();
    toast(`Baixando “${x.n}”. Veja nos downloads do navegador.`, true);
  }

  // baixar a pasta aberta: o serviço conta os arquivos, a pessoa confirma e o .zip vai para os downloads do navegador.
  // Os vídeos ficam de fora (vídeo se baixa um por um, no botão de baixar de cada um; sem relé, pelo Google Drive).
  // Com o relé, o próprio navegador busca os arquivos por ele (6 de cada vez) e monta o .zip: é o caminho rápido.
  // Sem o relé (ou se ele falhar, ou se a pasta for pesada demais para o aparelho), o serviço monta o .zip, mais devagar.
  let zipIndo = false;
  const ZIP_TOQUE = 300e6, ZIP_MESA = 2e9; // até quanto o navegador junta sozinho (celular e tablet; computador)
  const ZIP_JUNTOS = 6; // quantos arquivos vêm ao mesmo tempo (cada um leva 1 a 2 segundos só para começar: juntos, a pasta anda)
  const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crcMais = (crc, u8) => { let c = crc ^ -1; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const zipCabe = (r) => typeof r.v === 'string' && RELE_OK.test(r.v) && Date.now() > releFora && Array.isArray(r.lista) && r.lista.length === r.arquivos && r.lista.length > 0
    && r.lista.every((e) => e && typeof e.i === 'string' && typeof e.c === 'string' && e.c && Number.isInteger(e.t) && e.t >= 0 && Number.isInteger(e.h) && Number.isInteger(e.d))
    && r.bytes <= (window.matchMedia && matchMedia('(hover: none) and (pointer: coarse)').matches ? ZIP_TOQUE : ZIP_MESA);
  function zipPintar() {
    if (zipPintar.h) return;
    zipPintar.h = requestAnimationFrame(() => {
      zipPintar.h = 0;
      const c = $('zipc'), z = zipAtivo;
      document.body.classList.toggle('zipando', !!z);
      if (!z) { if (c.hidePopover) { try { c.hidePopover(); } catch { /* já estava fechado */ } } c.hidden = true; return; }
      $('zipcN').textContent = `Baixando “${z.nome}”`;
      $('zipcS').textContent = z.feitos >= z.total ? 'Juntando os arquivos…' : `${z.feitos} de ${plural(z.total, 'arquivo', 'arquivos')} · ${tamanho(z.bytes) || '0 KB'} de ${tamanho(z.tudo) || '0 KB'}`;
      $('zipcB').style.width = Math.max(2, Math.min(100, z.tudo ? (z.bytes / z.tudo) * 100 : (z.feitos / z.total) * 100)).toFixed(1) + '%';
      c.hidden = false;
      if (c.showPopover && !c.matches(':popover-open')) { try { c.showPopover(); } catch { /* navegador antigo: aparece atrás das janelas */ } }
    });
  }
  function zipParar() { const z = zipAtivo; if (z) { z.parou = true; z.corta.abort(); } }
  const zipPeloServico = (r, nome) => {
    const a = document.createElement('a');
    a.href = `${DRV_URL}/zip/${r.b}`; a.rel = 'noopener'; a.hidden = true; a.setAttribute('data-stop', '1');
    document.body.appendChild(a); a.click(); a.remove();
    return typeof r.nome === 'string' && r.nome ? r.nome : nome + '.zip';
  };
  // um arquivo da pasta, pelo relé: vem em pedaços, a conferência (CRC) é feita no caminho e o navegador vai guardando
  async function zipPegar(r, e, z) {
    const url = `${r.v}/baixar/${r.b}/${encodeURIComponent(e.i)}`;
    for (let vez = 0; ; vez++) {
      let veio = 0;
      try {
        const resp = await fetch(url, { signal: z.corta.signal, cache: 'no-store' });
        if (!resp.ok || !resp.body) { const er = new Error('o relé respondeu ' + resp.status); er.status = resp.status; throw er; }
        const leitor = resp.body.getReader(), dados = [];
        let junta = [], n = 0, crc = 0;
        for (;;) {
          const { done, value } = await leitor.read();
          if (done) break;
          crc = crcMais(crc, value); veio += value.length; n += value.length; junta.push(value);
          z.bytes += value.length; zipPintar();
          if (n >= 8 << 20) { dados.push(new Blob(junta)); junta = []; n = 0; } // o navegador guarda o que já veio: não fica tudo na memória da página
        }
        if (junta.length) dados.push(new Blob(junta));
        if (veio !== e.t) throw new Error('o arquivo veio com outro tamanho');
        return { crc, dados };
      } catch (er) {
        z.bytes -= veio; zipPintar();
        if (z.corta.signal.aborted) throw er;
        // falha passageira (ou pedidos demais ao mesmo tempo): espera um pouco e tenta de novo, até 3 vezes
        if (vez >= 2 || (er.status && ![429, 500, 502, 503, 504].includes(er.status))) throw er;
        await new Promise((ok) => setTimeout(ok, 1200 * (vez + 1)));
      }
    }
  }
  async function zipAqui(r, nome) {
    const lista = r.lista, z = zipAtivo = { nome: typeof r.nome === 'string' && r.nome ? r.nome : nome + '.zip', feitos: 0, total: lista.length, bytes: 0, tudo: r.bytes, corta: new AbortController(), parou: false };
    zipPintar();
    const prontos = new Array(lista.length);
    let prox = 0;
    const braco = async () => { for (;;) { const i = prox++; if (i >= lista.length) return; prontos[i] = await zipPegar(r, lista[i], z); z.feitos++; zipPintar(); } };
    try {
      await Promise.all(Array.from({ length: Math.min(ZIP_JUNTOS, lista.length) }, braco));
      // o .zip: cada arquivo com o seu cabeçalho, depois o índice e o fecho (sem compressão: foto e PDF já são comprimidos)
      const enc = new TextEncoder(), partes = [], centro = [];
      let pos = 0, tamCentro = 0;
      lista.forEach((e, i) => {
        const nomeB = enc.encode(e.c), f = prontos[i];
        const cab = new DataView(new ArrayBuffer(30));
        cab.setUint32(0, 0x04034b50, true); cab.setUint16(4, 20, true); cab.setUint16(6, 0x0800, true); cab.setUint16(8, 0, true);
        cab.setUint16(10, e.h, true); cab.setUint16(12, e.d, true); cab.setUint32(14, f.crc, true); cab.setUint32(18, e.t, true); cab.setUint32(22, e.t, true);
        cab.setUint16(26, nomeB.length, true);
        partes.push(cab.buffer, nomeB, ...f.dados);
        const c = new DataView(new ArrayBuffer(46));
        c.setUint32(0, 0x02014b50, true); c.setUint16(4, 0x0314, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
        c.setUint16(12, e.h, true); c.setUint16(14, e.d, true); c.setUint32(16, f.crc, true); c.setUint32(20, e.t, true); c.setUint32(24, e.t, true);
        c.setUint16(28, nomeB.length, true); c.setUint32(38, (0o100644 << 16) >>> 0, true); c.setUint32(42, pos, true);
        centro.push(c.buffer, nomeB);
        tamCentro += 46 + nomeB.length;
        pos += 30 + nomeB.length + e.t;
        prontos[i] = null;
      });
      const fim = new DataView(new ArrayBuffer(22));
      fim.setUint32(0, 0x06054b50, true); fim.setUint16(8, lista.length, true); fim.setUint16(10, lista.length, true); fim.setUint32(12, tamCentro, true); fim.setUint32(16, pos, true);
      const u = URL.createObjectURL(new Blob(partes.concat(centro, [fim.buffer]), { type: 'application/zip' })), a = document.createElement('a');
      a.href = u; a.download = z.nome; a.hidden = true; a.setAttribute('data-stop', '1');
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 10 * 60000); // depois que o navegador já copiou para os downloads
      toast(`“${z.nome}” pronto. Veja nos downloads do navegador.`, true);
    } catch (er) {
      z.corta.abort(); // para os outros pedidos que ainda estavam vindo
      if (z.parou) toast('Download da pasta cancelado.');
      else if ([401, 403, 404, 415].includes(er.status)) toast('Não foi possível baixar a pasta agora. Atualize a lista e tente de novo.', true);
      else {
        // o caminho rápido falhou: a pasta desce pelo serviço, como antes
        releCaiu();
        zipPeloServico(r, nome);
        toast('O caminho rápido falhou. A pasta está baixando pelo caminho normal, mais lento. Veja nos downloads do navegador.', true);
      }
    } finally { if (zipAtivo === z) zipAtivo = null; zipPintar(); }
  }
  async function drvZip(el) {
    if (zipIndo || drv.idx || !drv.p || drv.pode !== true) return;
    if (zipAtivo) { toast('Já tem uma pasta sendo baixada. Espere terminar ou cancele.', true); return; }
    const d = drv.d, p = drv.p, nome = p.slice(p.lastIndexOf('/') + 1);
    zipIndo = true; if (el) el.setAttribute('aria-busy', 'true');
    const r = await drvChamar('/pasta', { d, p });
    zipIndo = false; if (el && el.isConnected) el.removeAttribute('aria-busy');
    const umPorUm = drvRele.get(drv.b) ? 'vídeo se baixa um por um, no botão de baixar de cada um' : 'vídeo se baixa pelo Google Drive';
    const semVideo = r.videos ? ` ${plural(r.videos, 'vídeo fica', 'vídeos ficam')} de fora: ${umPorUm}.` : '';
    if (!r.ok) {
      toast(r.erro === 'vazia' ? (r.videos ? `Nesta pasta só tem vídeo, e ${umPorUm}.` : 'Não há arquivo para baixar nesta pasta.')
        : r.erro === 'grande' ? 'Esta pasta é grande demais para baixar por aqui. Abra no Google Drive.'
          : r.erro === 'permissao' ? 'Você não tem permissão para baixar esta pasta.'
            : r.erro === 'nao_encontrado' ? 'Esta pasta não existe mais ou mudou de nome. Atualize a lista.'
              : 'Não foi possível preparar a pasta agora. Tente de novo.', true);
      return;
    }
    if (typeof r.b !== 'string' || !/^[a-f0-9]{48}$/.test(r.b)) return;
    const aqui = zipCabe(r); // dá para o navegador buscar pelo relé e montar
    ask(`Baixar a pasta “${nome}”?`, `${plural(r.arquivos, 'arquivo', 'arquivos')}, ${tamanho(r.bytes) || '0 KB'}, num único arquivo .zip.${semVideo}${r.docs ? ' Documentos do Google também ficam de fora.' : ''}${!aqui && r.bytes > 200e6 ? ' É uma pasta pesada: o download pode demorar vários minutos.' : ''}`, async () => {
      if (sujo || escrevendo) await flush(); // nada fica sem salvar antes de o navegador começar o download
      if (aqui && !zipAtivo && Date.now() > releFora) { zipAqui(r, nome); return; }
      toast(`Baixando “${zipPeloServico(r, nome)}”. Veja nos downloads do navegador.`, true);
    }, 'Baixar');
  }

  /* =========================================================
     Pasta da arte: no cartão de um material, o "link da arte" pode ser uma pasta do Google Drive.
     Dá para escolher a pasta sem sair daqui (navegando pelos drives e pelas pastas, ou procurando pelo
     nome) e, depois, abrir a pasta aqui dentro ou no Google Drive. O cartão guarda o endereço da pasta
     (k) e o nome dela (kn). Cada pessoa só enxerga as pastas que pode ver no Drive.
     ========================================================= */
  let pastaEsc = null; // a pasta escolhida no cartão que está aberto: { link, n }
  // o código da pasta, quando o endereço é de uma pasta do Google Drive
  const pastaDoLink = (k) => { const m = /^https:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]{5,200})(?:[/?#]|$)/.exec(String(k || '')); return m ? m[1] : ''; };
  const drvAquiPode = () => drv.pode === true && drv.busca; // dá para abrir aqui dentro uma pasta a partir do endereço dela
  const drvNomeDe = (d) => { const x = drv.drives.find((y) => y.id === d); return x ? x.n : 'Drive compartilhado'; };
  const psOnde = (d, p) => [d ? drvNomeDe(d) : 'Meu Drive'].concat(p ? p.split('/') : []).join(' / ');

  // embaixo do campo do link: a pasta (com "Abrir aqui" e "Abrir no Google Drive") ou só o atalho do link
  function pintarArte() {
    const k = $('fK').value.trim(), ok = /^https:\/\//.test(k), box = $('mArte');
    box.hidden = !ok;
    if (!ok) { box.className = 'arte'; box.innerHTML = ''; return; }
    const id = pastaDoLink(k);
    if (!id) { box.className = 'arte'; box.innerHTML = `<a class="lk abrir" id="mAbrir" href="${esc(k)}" target="_blank" rel="noopener" data-stop="1">Abrir arte ↗</a>`; return; }
    const nome = pastaEsc && pastaEsc.link === k ? pastaEsc.n : '';
    box.className = 'arte pasta';
    box.innerHTML = `<span class="drv-ic">${ICO_DRV.pasta}</span><span class="arte-tx"><b>${esc(nome || 'Pasta no Google Drive')}</b><small>${nome ? 'Pasta da arte' : 'O link é de uma pasta'}</small></span>`
      + (drvAquiPode() ? `<a class="b2 arte-a" href="${esc(k)}" data-pasta-ver="${esc(id)}" title="Ver a pasta aqui no Criativo">Abrir aqui</a>` : '')
      + `<a class="lk arte-a" id="mAbrir" href="${esc(k)}" target="_blank" rel="noopener" data-stop="1">Abrir no Google Drive ↗</a>`;
  }

  // abre aqui dentro a pasta de um endereço do Google Drive: o serviço diz onde ela fica
  let pastaIndo = false;
  async function pastaIr(id, el) {
    if (drv.pode !== true || pastaIndo) return;
    pastaIndo = true; if (el) el.setAttribute('aria-busy', 'true');
    const r = await drvChamar('/onde', { id });
    pastaIndo = false; if (el && el.isConnected) el.removeAttribute('aria-busy');
    if (!r.ok) {
      toast(r.erro === 'permissao' ? 'Você não tem acesso a esta pasta aqui no Criativo. Peça a um admin ou abra no Google Drive.'
        : r.erro === 'nao_encontrado' ? 'Esta pasta não aparece no Drive do Criativo (pode ter sido apagada ou ficar fora dele). Tente abrir no Google Drive.'
          : 'Não foi possível abrir a pasta agora. Tente de novo ou abra no Google Drive.', true);
      return;
    }
    const ir = () => { fecharJanelas(); drvAbrir(typeof r.d === 'string' ? r.d : '', typeof r.p === 'string' ? r.p : ''); };
    // janela do material com mudança ainda não salva: salva antes de sair dela
    if ($('dlg').open && edita() && orig && canon(lerForm()) !== canon(orig)) {
      ask('Salvar o material antes de abrir a pasta?', 'A janela do material fecha para mostrar a pasta.', () => {
        if (!$('fT').value.trim()) { toast('Escreva o nome do material antes de salvar.', true); $('fT').focus(); return; }
        if (saveModal()) ir();
      }, 'Salvar e abrir');
      return;
    }
    ir();
  }

  // ini: está no começo (drives compartilhados e pastas do Meu Drive). q: o que está escrito na busca.
  // achadas: resultado da busca (null = ainda não buscou). linhas: o que está desenhado (para o clique saber qual é).
  const pst = { d: '', p: '', ini: true, itens: null, erro: '', b: '', n: 0, q: '', achadas: null, buscando: false, bErro: '', bCortado: false, nb: 0, linhas: [], t: null };
  function psZerar() { pst.d = ''; pst.p = ''; pst.ini = true; pst.itens = null; pst.erro = ''; pst.b = ''; pst.n++; pst.q = ''; pst.achadas = null; pst.buscando = false; pst.bErro = ''; pst.nb++; clearTimeout(pst.t); }
  const psLink = () => (pst.ini ? '' : drvLinks.get(pst.d + '|' + pst.p) || (pst.d && !pst.p ? 'https://drive.google.com/drive/folders/' + encodeURIComponent(pst.d) : ''));

  function abrirPasta() {
    if (drv.pode !== true || !edita()) return;
    pst.q = ''; pst.achadas = null; pst.buscando = false; pst.bErro = ''; pst.nb++; clearTimeout(pst.t);
    $('psQ').value = ''; $('psBusca').hidden = !drv.busca;
    abrir($('dPasta'));
    // reabre onde a pessoa estava da última vez (costuma ser a pasta da mesma campanha)
    if (pst.ini) psInicio(); else psEntrar(pst.d, pst.p);
    if (drv.busca && !matchMedia('(pointer:coarse)').matches) $('psQ').focus(); // no celular, o teclado só sobe quando a pessoa toca na busca
  }
  function psInicio() {
    pst.ini = true; pst.d = ''; pst.p = ''; pst.itens = null; pst.erro = ''; pst.b = ''; pst.n++;
    pintarPasta(true);
    // o começo já veio quando o painel abriu; se faz tempo, confere de novo por trás
    const g = drvGuardado.get('|'), meu = pst.n;
    if (!g || Date.now() - g.em > 60000) drvPedir('', '', false).then((r) => { if (r.ok) { drvGuardar('', '', r); if (meu === pst.n && $('dPasta').open) pintarPasta(); } });
  }
  async function psEntrar(d, p) {
    pst.ini = false; pst.d = d; pst.p = p; pst.erro = '';
    const meu = ++pst.n, g = drvGuardado.get(d + '|' + p);
    // pasta que já foi vista aparece na hora; se faz mais de um minuto, a lista de agora é buscada por trás
    if (g) { pst.itens = g.itens; pst.b = g.b; } else { pst.itens = null; pst.b = ''; }
    pintarPasta(true);
    if (!g || Date.now() - g.em >= 60000) {
      const r = await drvPedir(d, p, false);
      if (meu !== pst.n) { if (r.ok && drv.pode === true) drvGuardar(d, p, r); return; } // a pessoa já foi para outro lugar
      const antes = pst.itens;
      if (r.ok) { const x = drvGuardar(d, p, r); pst.itens = x.itens; pst.b = x.b; }
      else if (!g || r.erro === 'nao_encontrado' || r.erro === 'permissao') { drvGuardado.delete(d + '|' + p); pst.itens = null; pst.erro = r.erro || 'drive'; }
      if (pst.itens !== antes || pst.erro) pintarPasta(!g);
    }
    // o endereço desta pasta vem na lista da pasta de cima: se ainda não passou por lá, busca agora
    if (!pst.erro && p && !psLink()) {
      const acima = p.split('/').slice(0, -1).join('/'), r = await drvPedir(d, acima, false);
      if (r.ok) drvGuardar(d, acima, r);
      if (meu === pst.n) pintarPasta();
    }
  }
  function psBuscar(ja) {
    const q = $('psQ').value.replace(/\s+/g, ' ').trim();
    clearTimeout(pst.t);
    if (q === pst.q && !ja) return;
    pst.q = q; pst.nb++;
    if (q.length < 2) { pst.achadas = null; pst.buscando = false; pst.bErro = ''; pintarPasta(true); return; }
    pst.buscando = true; pst.bErro = ''; pintarPasta();
    const meu = pst.nb;
    pst.t = setTimeout(async () => {
      const r = await drvChamar('/buscar', { q });
      if (meu !== pst.nb) return; // já está escrito outra coisa
      pst.buscando = false;
      if (r.ok && Array.isArray(r.itens)) {
        pst.achadas = r.itens.filter((x) => x && typeof x.n === 'string' && typeof x.p === 'string' && x.p && typeof x.d === 'string' && typeof x.link === 'string');
        pst.bCortado = r.cortado === true;
      } else { pst.achadas = []; pst.bErro = r.erro || 'drive'; }
      pintarPasta(true);
    }, ja ? 0 : 320);
  }
  function psEscolher(l) {
    if (!l || !l.link || !$('dlg').open) return;
    $('fK').value = l.link; pastaEsc = { link: l.link, n: l.n };
    $('dPasta').close(); pintarArte();
    const b = $('mArte').querySelector('a'); if (b) b.focus({ preventScroll: true });
  }

  // topo: muda o lugar da lista (a pessoa trocou de pasta ou terminou uma busca)
  function pintarPasta(topo) {
    const lista = $('psList'), comFoco = lista.contains(document.activeElement), buscando = pst.q.length >= 2;
    const linhas = [], cancelar = '<button type="button" class="b2" data-fechar>Cancelar</button>';
    const linha = (l) => {
      const i = linhas.push(l) - 1;
      return `<div class="ps-it"><button type="button" class="ps-ab" data-ps-i="${i}" title="Abrir para ver o que tem dentro"><span class="drv-ic">${l.drive ? ICO_DRV.drive : ICO_DRV.pasta}</span><span class="ps-tx"><b>${esc(l.n)}</b>${l.sub ? `<small>${esc(l.sub)}</small>` : ''}</span><i class="vai" aria-hidden="true">›</i></button>`
        + (l.link ? `<button type="button" class="b2 ps-es" data-ps-usar="${i}" aria-label="Escolher ${esc(l.n)}">Escolher</button>` : '') + '</div>';
    };
    let h, cam, fim;
    if (buscando) {
      cam = `<span>Pastas com <b>“${esc(pst.q)}”</b> no nome</span>`;
      if (pst.bErro) h = `<p class="drv-msg">${pst.bErro === 'muitos_pedidos' ? 'Muitas buscas seguidas. Espere um instante e tente de novo.' : 'Não foi possível buscar agora.'}<br><button type="button" class="lk" data-ps-busca>Tentar de novo</button></p>`;
      else if (!pst.achadas || (pst.buscando && !pst.achadas.length)) h = '<p class="drv-msg">Procurando…</p>';
      else if (!pst.achadas.length) h = '<p class="drv-msg">Nenhuma pasta com esse nome.<br><small>A busca olha o começo de cada palavra do nome. Sem acento, escreva a palavra inteira.</small></p>';
      else h = pst.achadas.map((x) => linha({ n: x.n, d: x.d, p: x.p, link: x.link, sub: psOnde(x.d, x.p.split('/').slice(0, -1).join('/')) })).join('')
        + (pst.bCortado ? '<p class="drv-msg">Há mais pastas com esse nome. Escreva mais um pedaço para afinar.</p>' : '');
      fim = '<span class="ps-dica">Abra a pasta para conferir ou escolha direto.</span>' + cancelar;
    } else if (pst.ini) {
      cam = `<span>${drv.busca ? 'Abra um drive ou uma pasta, ou procure pelo nome.' : 'Abra um drive ou uma pasta.'}</span>`;
      const dr = drv.drives.map((x) => linha({ n: x.n, d: x.id, p: '', link: 'https://drive.google.com/drive/folders/' + encodeURIComponent(x.id), drive: true })).join('');
      const mp = drv.raiz.map((x) => linha({ n: x.n, d: '', p: x.c, link: x.link })).join('');
      h = (dr ? '<div class="sec">Drives compartilhados</div>' + dr : '') + (mp ? '<div class="sec">Meu Drive</div>' + mp : '') || `<p class="drv-msg">${drv.vindo ? 'Carregando…' : 'Nenhuma pasta liberada para você ainda.'}</p>`;
      fim = '<span class="ps-dica">“Escolher” usa a pasta. Clicar no nome abre para ver o que tem dentro.</span>' + cancelar;
    } else {
      const partes = pst.p ? pst.p.split('/') : [], nomeDr = pst.d ? drvNomeDe(pst.d) : '';
      cam = '<button type="button" data-ps-ini>Início</button><span>/</span>'
        + (pst.d ? (partes.length ? `<button type="button" data-ps-d="${esc(pst.d)}" data-ps-p="">${esc(nomeDr)}</button><span>/</span>` : `<b>${esc(nomeDr)}</b>`) : '<span>Meu Drive</span><span>/</span>')
        + partes.map((n, i) => (i === partes.length - 1 ? `<b>${esc(n)}</b>` : `<button type="button" data-ps-d="${esc(pst.d)}" data-ps-p="${esc(partes.slice(0, i + 1).join('/'))}">${esc(n)}</button><span>/</span>`)).join('');
      if (pst.erro) h = `<p class="drv-msg">${pst.erro === 'nao_encontrado' ? 'Esta pasta não existe mais ou mudou de nome.' : pst.erro === 'permissao' ? 'Você não tem permissão para ver esta pasta.' : 'Não foi possível abrir a pasta agora.'}<br><button type="button" class="lk" data-ps-ini>Voltar ao início</button></p>`;
      else if (pst.itens === null) h = '<p class="drv-msg">Carregando…</p>';
      else {
        const pastas = pst.itens.filter((x) => x.pasta), arqs = pst.itens.filter((x) => !x.pasta);
        h = pastas.map((x) => linha({ n: x.n, d: pst.d, p: x.c, link: x.link })).join('');
        if (arqs.length) {
          // um resumo do que tem na pasta, para conferir se é a certa antes de escolher
          const fotos = arqs.filter((x) => drvAbre(x, pst.b) && MINI_GRADE[x.k]).slice(0, 7);
          h += `<div class="ps-arqs"><small>${pastas.length ? 'E ' : ''}${plural(arqs.length, 'arquivo', 'arquivos')} nesta pasta</small>`
            + (fotos.length ? `<div class="ps-fotos">${fotos.map((x) => `<span class="ps-foto" title="${esc(x.n)}"><img class="drv-mini" loading="lazy" decoding="async" alt="" data-k="${esc(x.k)}" src="${esc(drvUrl('mini', pst.b, x))}"></span>`).join('')}${arqs.length > fotos.length ? `<span class="ps-foto mais">+${arqs.length - fotos.length}</span>` : ''}</div>` : '') + '</div>';
        }
        if (!pst.itens.length) h = '<p class="drv-msg">Esta pasta está vazia.</p>';
      }
      const nome = partes.length ? partes[partes.length - 1] : nomeDr;
      fim = `<span class="drv-ic">${partes.length ? ICO_DRV.pasta : ICO_DRV.drive}</span><span class="ps-tx"><b>${esc(nome)}</b><small>${esc(psOnde(pst.d, pst.p))}</small></span>`
        + `<button type="button" class="b1" data-ps-ok${psLink() && !pst.erro ? '' : ' disabled'}>Usar esta pasta</button>`;
    }
    pst.linhas = linhas;
    $('psCam').innerHTML = cam; lista.innerHTML = h; $('psFim').innerHTML = fim;
    if (topo) lista.scrollTop = 0;
    // quem está no teclado continua na lista depois que ela é redesenhada
    if (comFoco) { const a = lista.querySelector('.ps-ab') || $('psFim').querySelector('button:not(:disabled)'); if (a) a.focus({ preventScroll: true }); }
  }

  /* =========================================================
     Cartões: abrir, salvar, mover, excluir
     ========================================================= */
  function move(id, dir) {
    const c = find(id); if (!c || !edita()) return;
    const i = stIdx(c.s) + dir; if (i < 0 || i >= STATUS.length) return;
    c.s = STATUS[i].k; c.flag = 0; salvar(); render();
  }

  /* ---------- data e horário do material: caixas com o visual do Criativo ---------- */
  let pkMes = null; // mês à mostra no calendário: { y, m }
  const dataLonga = (s) => { const p = s.split('-'); return `${p[2]}/${p[1]}/${p[0]}`; };
  function pintarPk() {
    const d = $('fD').value, h = $('fH').value;
    $('fDb').firstElementChild.textContent = d ? dataLonga(d) : 'Sem data'; $('fDb').classList.toggle('vz', !d);
    $('fHb').firstElementChild.textContent = h || 'Sem horário'; $('fHb').classList.toggle('vz', !h);
  }
  const pkAberto = () => !$('fDp').hidden || !$('fHp').hidden;
  function fecharPk() {
    $('fDp').hidden = true; $('fHp').hidden = true;
    $('fDb').setAttribute('aria-expanded', 'false'); $('fHb').setAttribute('aria-expanded', 'false');
  }
  // calendário do mês: cada linha é uma semana do painel (de segunda a domingo)
  function desenharCal() {
    const sel = $('fD').value, y = pkMes.y, m = pkMes.m;
    const ini = segunda(new Date(y, m, 1)), antes = (new Date(y, m, 1).getDay() + 6) % 7;
    const total = Math.ceil((antes + new Date(y, m + 1, 0).getDate()) / 7) * 7;
    let h = `<div class="pkh"><b>${MESES[m]} de ${y}</b><button type="button" data-pkmes="-1" aria-label="Mês anterior">‹</button><button type="button" data-pkmes="1" aria-label="Próximo mês">›</button></div>`
      + '<div class="pkg">' + ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map((x) => `<i>${x}</i>`).join('');
    for (let i = 0; i < total; i++) {
      const d = mais(ini, i), ds = iso(d);
      const cls = [d.getMonth() === m ? '' : 'fora', ds === hoje ? 'hoje' : '', ds === sel ? 'on' : ''].filter(Boolean).join(' ');
      h += `<button type="button" class="${cls}" data-pkdia="${ds}" aria-label="${d.getDate()} de ${MESES[d.getMonth()].toLowerCase()} de ${d.getFullYear()}"${ds === sel ? ' aria-pressed="true"' : ''}>${d.getDate()}</button>`;
    }
    h += `</div><div class="pkf"><button type="button" class="lk" data-pkdia="">Limpar</button><button type="button" class="lk" data-pkdia="${hoje}">Hoje</button></div>`;
    $('fDp').innerHTML = h;
  }
  // horário: uma coluna de horas e uma de minutos (de 5 em 5)
  function desenharHora() {
    const v = $('fH').value, hh = v ? v.slice(0, 2) : '', mm = v ? v.slice(3, 5) : '';
    const mins = []; for (let i = 0; i < 60; i += 5) mins.push(p2(i));
    if (mm && !mins.includes(mm)) { mins.push(mm); mins.sort(); }
    let h = '<div class="pkh"><b>Horário</b></div><div class="pkt"><div class="pkc" role="group" aria-label="Hora">';
    for (let i = 0; i < 24; i++) h += `<button type="button" class="${p2(i) === hh ? 'on' : ''}" data-pkh="${p2(i)}">${p2(i)}</button>`;
    h += '</div><div class="pkc" role="group" aria-label="Minuto">' + mins.map((x) => `<button type="button" class="${x === mm ? 'on' : ''}" data-pkm="${x}">${x}</button>`).join('');
    h += '</div></div><div class="pkf"><button type="button" class="lk" data-pkhora="">Limpar</button><button type="button" class="lk" data-pkok>Pronto</button></div>';
    const pop = $('fHp'), rolagem = Array.from(pop.querySelectorAll('.pkc')).map((c) => c.scrollTop);
    pop.innerHTML = h;
    // mantém a rolagem das colunas; na primeira vez, leva até o que está escolhido (ou até as 08h)
    pop.querySelectorAll('.pkc').forEach((c, i) => {
      const alvo = c.querySelector('.on') || (i === 0 ? c.children[8] : null);
      c.scrollTop = rolagem.length ? rolagem[i] : (alvo ? alvo.offsetTop - 68 : 0);
    });
  }

  /* ---------- caixas de escolha (campanha, andamento, prioridade, período, papel) ----------
     A lista que o navegador abre num <select> não aceita estilo. Então o <select> continua na página,
     escondido, só guardando o valor (o resto do código lê e escuta ele como antes), e quem aparece é
     um botão com uma lista no visual do Criativo. */
  const DD_SETA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  const DD_OK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  let ddDe = null;   // o <select> que está com a lista aberta
  let ddPop = null;  // a lista (uma só, que muda de lugar)
  let ddBusca = '', ddBuscaT = null, ddEsc = false; // ddEsc: o Esc desta tecla já fechou a lista
  const ddBtn = (sel) => { const b = sel.nextElementSibling; return b && b.classList.contains('dd') ? b : null; };
  const semAcento = (s) => s.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  function ddPintar(sel) {
    const b = ddBtn(sel); if (!b) return;
    const o = sel.options[sel.selectedIndex], txt = o ? o.textContent : '';
    if (b.firstElementChild.textContent !== txt) b.firstElementChild.textContent = txt;
    b.disabled = sel.disabled;
    b.setAttribute('aria-label', (b.dataset.nome ? b.dataset.nome + ': ' : '') + txt);
  }
  // monta (uma vez só) e atualiza as caixas de escolha que estiverem dentro de "raiz"
  function dd(raiz) {
    if (ddDe && !ddDe.isConnected) ddFechar();
    raiz.querySelectorAll('select').forEach((sel) => {
      if (!ddBtn(sel)) {
        const b = document.createElement('button'), rot = sel.id ? document.querySelector(`label[for="${sel.id}"]`) : null;
        b.type = 'button'; b.className = ('dd ' + sel.className).trim();
        b.innerHTML = '<span></span>' + DD_SETA;
        b.setAttribute('aria-haspopup', 'listbox'); b.setAttribute('aria-expanded', 'false');
        b.dataset.nome = sel.getAttribute('aria-label') || (rot ? rot.textContent : '');
        if (sel.id) { b.id = sel.id + 'b'; if (rot) rot.htmlFor = b.id; }
        sel.classList.add('ddn'); sel.tabIndex = -1; sel.setAttribute('aria-hidden', 'true');
        sel.after(b);
      }
      ddPintar(sel);
    });
  }
  // põe a lista embaixo do botão; sem espaço embaixo, ela abre para cima
  function ddLugar() {
    const b = ddDe && ddBtn(ddDe); if (!b) return;
    const r = b.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = window.innerHeight;
    if (r.bottom < 0 || r.top > vh) { ddFechar(); return; }
    const st = ddPop.style, rolado = ddPop.scrollTop;
    st.minWidth = Math.min(r.width, vw - 16) + 'px'; st.maxHeight = 'none'; st.left = '0px'; st.top = '0px';
    const o = ddPop.getBoundingClientRect(); // onde cai o canto (0,0) da lista: dentro de uma janela pode não ser o canto da tela
    const baixo = vh - r.bottom - 14, cima = r.top - 14, sobe = o.height > baixo && cima > baixo;
    const alt = Math.min(o.height, 320, Math.max(sobe ? cima : baixo, 96));
    let x = r.left; if (x + o.width > vw - 8) x = r.right - o.width;
    st.maxHeight = alt + 'px';
    st.left = (Math.max(8, x) - o.left) + 'px';
    st.top = ((sobe ? r.top - 6 - alt : r.bottom + 6) - o.top) + 'px';
    ddPop.scrollTop = rolado;
  }
  function ddFechar(foco) {
    if (!ddDe) return;
    const b = ddBtn(ddDe); ddDe = null;
    try { if (ddPop.hidePopover) ddPop.hidePopover(); } catch { /* já estava fechada */ }
    ddPop.hidden = true; ddPop.innerHTML = '';
    if (b) { b.setAttribute('aria-expanded', 'false'); if (foco && b.isConnected) b.focus(); }
  }
  function ddAbrir(sel) {
    const b = ddBtn(sel); if (!b || b.matches(':disabled')) return;
    ddFechar(); fecharPk(); closePops();
    if (!ddPop) {
      ddPop = document.createElement('div'); ddPop.className = 'ddpop'; ddPop.setAttribute('role', 'listbox'); ddPop.hidden = true;
      // quando o navegador tem, a lista sobe para a camada de cima da tela e nenhuma janela corta ela
      if ('popover' in ddPop) ddPop.setAttribute('popover', 'manual');
    }
    (sel.closest('dialog') || document.body).appendChild(ddPop); // dentro da janela aberta, senão ela não deixa tocar
    ddPop.setAttribute('aria-label', b.dataset.nome || 'Opções');
    ddPop.innerHTML = Array.from(sel.options).map((o, i) => `<button type="button" role="option" data-ddi="${i}" aria-selected="${o.selected}"${o.selected ? ' class="on"' : ''}${o.disabled ? ' disabled' : ''}><span>${esc(o.textContent)}</span>${DD_OK}</button>`).join('');
    ddDe = sel; ddPop.hidden = false;
    try { if (ddPop.showPopover) ddPop.showPopover(); } catch { /* fica como caixa comum, por cima da página */ }
    b.setAttribute('aria-expanded', 'true');
    ddLugar();
    const on = ddPop.querySelector('.on') || ddPop.firstElementChild;
    if (on) { on.focus({ preventScroll: true }); ddPop.scrollTop = Math.max(0, on.offsetTop - (ddPop.clientHeight - on.offsetHeight) / 2); }
  }
  function ddEscolher(i) {
    const sel = ddDe; if (!sel) return;
    const mudou = sel.selectedIndex !== i;
    ddFechar(true);
    if (mudou) { sel.selectedIndex = i; ddPintar(sel); sel.dispatchEvent(new Event('change', { bubbles: true })); }
  }
  document.addEventListener('click', (e) => {
    const t = e.target.closest ? e.target : null;
    if (!t) { ddFechar(); return; }
    const op = t.closest('.ddpop [data-ddi]');
    if (op) { ddEscolher(+op.getAttribute('data-ddi')); return; }
    const b = t.closest('.dd');
    if (b) { const sel = b.previousElementSibling, aberta = ddDe === sel; ddFechar(); if (!aberta) ddAbrir(sel); return; }
    if (!t.closest('.ddpop')) ddFechar();
  });
  // teclado: setas andam pela lista, Enter ou espaço escolhem, Esc fecha, uma letra pula para a opção
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    ddEsc = false;
    if (!ddDe) {
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && t.classList && t.classList.contains('dd')) { e.preventDefault(); ddAbrir(t.previousElementSibling); }
      return;
    }
    const ops = Array.from(ddPop.querySelectorAll('button:not(:disabled)')), i = ops.indexOf(document.activeElement);
    const ir = (n) => { const o = ops[Math.max(0, Math.min(ops.length - 1, n))]; if (o) o.focus(); };
    if (e.key === 'Escape') { e.preventDefault(); ddEsc = true; setTimeout(() => { ddEsc = false; }, 0); ddFechar(true); }
    else if (e.key === 'Tab') ddFechar(true); // o foco volta para o botão e o Tab segue dali
    else if (e.key === 'ArrowDown') { e.preventDefault(); ir(i + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); ir(i < 0 ? ops.length - 1 : i - 1); }
    else if (e.key === 'Home' || e.key === 'PageUp') { e.preventDefault(); ir(0); }
    else if (e.key === 'End' || e.key === 'PageDown') { e.preventDefault(); ir(ops.length - 1); }
    else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      clearTimeout(ddBuscaT); ddBusca += semAcento(e.key); ddBuscaT = setTimeout(() => { ddBusca = ''; }, 700);
      const achado = ops.find((o) => semAcento(o.textContent).startsWith(ddBusca));
      if (achado) achado.focus();
    }
  });
  // com a lista aberta, Esc fecha só a lista (a janela continua); janela fechada leva a lista junto
  document.addEventListener('cancel', (e) => { if (ddDe || ddEsc) { ddEsc = false; e.preventDefault(); ddFechar(true); } }, true);
  document.addEventListener('close', () => ddFechar(), true);
  document.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT') ddPintar(e.target); });
  document.addEventListener('scroll', (e) => { if (ddDe && e.target !== ddPop) ddLugar(); }, true);
  window.addEventListener('resize', ddLugar);

  function lerForm() {
    let k = $('fK').value.trim(); if (k && !/^https:\/\//.test(k)) k = '';
    return {
      t: $('fT').value.trim(), c: $('fC').value, s: $('fS').value, f: $('fF').value.trim(), l: $('fL').value.trim(),
      d: $('fD').value, h: $('fH').value, p: $('fP').value, o: $('fO').value.trim(), k, n: $('fN').value.trim(),
      // kn: o nome da pasta escolhida (só vale enquanto o link for o dela)
      kn: k && pastaEsc && pastaEsc.link === k ? pastaEsc.n : '',
      m: Array.from($('fM').querySelectorAll('.mchip.on')).map((b) => b.getAttribute('data-mid')),
    };
  }

  function openModal(id) {
    const c = id ? find(id) : null, pode = edita();
    if (id && !c) return;
    if (!c && !pode) return;
    editId = id || null;
    $('mTitle').textContent = !pode ? 'Material' : c ? 'Editar material' : 'Novo material';
    // quem só vê: o cartão abre fechado (tudo à mostra, nada para alterar)
    $('mCampos').disabled = !pode; $('mTrava').hidden = pode; $('mOk').hidden = !pode;
    $('mNo').textContent = pode ? 'Cancelar' : 'Fechar';
    const lista = camps.filter((x) => !x.arq || (c && x.id === c.c));
    $('fC').innerHTML = (c && !camps.some((x) => x.id === c.c) ? `<option value="${esc(c.c || '')}">Sem campanha</option>` : '')
      + lista.map((x) => `<option value="${esc(x.id)}">${esc(x.n)}</option>`).join('');
    $('fS').innerHTML = STATUS.map((x) => `<option value="${x.k}">${esc(x.n)}</option>`).join('');
    $('fT').value = c ? c.t : ''; $('fC').value = c ? (c.c || '') : (filt || (lista[0] ? lista[0].id : '')); $('fS').value = c ? stOf(c.s).k : 'ideia';
    $('fF').value = c ? (c.f || '') : ''; $('fL').value = c ? (c.l || '') : '';
    // material novo dentro de uma semana ou de um mês: já sugere uma data do período
    let dataNova = '';
    if (!c && (per.t === 'sem' || per.t === 'mes')) { const f = faixa(); dataNova = hoje >= f[0] && hoje <= f[1] ? hoje : (per.t === 'sem' ? f[0] : ''); }
    $('fD').value = c ? (c.d || '') : dataNova; $('fH').value = c ? (c.h || '') : '';
    fecharPk(); pintarPk();
    $('fP').value = c ? (c.p || '') : ''; dd($('dlg')); $('fO').value = c ? (c.o || '') : ''; $('fK').value = c ? (c.k || '') : ''; $('fN').value = c ? (c.n || '') : '';
    const sel = new Set(c && Array.isArray(c.m) ? c.m : []);
    $('fM').innerHTML = equipe.filter((p) => (pode && !p.pend) || sel.has(p.id)).map((p) => `<button type="button" class="mchip${sel.has(p.id) ? ' on' : ''}" data-mid="${esc(p.id)}" aria-pressed="${sel.has(p.id)}">${avatar(p, 'sm')}${esc(nomeDe(p))}</button>`).join('')
      || '<span class="mvazio">Ninguém definido</span>';
    const mt = c ? meta.get(c.id) : null, por = mt && mt.por ? pessoa(mt.por) : null;
    $('mInfo').textContent = mt && mt.em ? `Última mudança${por ? ' por ' + nomeDe(por) : ''} em ${quando(mt.em)}.` : '';
    $('mDel').style.display = c && pode ? '' : 'none';
    pastaEsc = c && typeof c.kn === 'string' && c.kn && c.k ? { link: c.k, n: c.kn } : null;
    $('bPasta').hidden = !(pode && drv.pode === true);
    pintarArte();
    orig = lerForm();
    abrir($('dlg')); if (pode) $('fT').focus();
  }

  function saveModal() {
    if (!edita()) return true;
    const d = lerForm();
    if (!d.t) return false;
    let c;
    if (editId) {
      c = find(editId);
      if (!c) { toast('Este material foi excluído por outra pessoa.', true); return true; }
      // só o que foi mexido nesta janela: o que outra pessoa mudou enquanto ela estava aberta fica como está
      Object.keys(d).forEach((k) => { if (JSON.stringify(d[k]) !== JSON.stringify(orig[k])) c[k] = d[k]; });
      c.flag = 0;
    } else {
      c = Object.assign({ id: novoId('u') }, d);
      cards.push(c);
    }
    if (Array.isArray(c.m) && !c.m.length) delete c.m;
    if (!c.kn) delete c.kn;
    salvar(); render();
    toast(base().some((x) => x === c) && noPeriodo(c) && daCamp(c) ? 'Salvo' : `Salvo. Fica em ${c.d ? fmt(c.d) : '“Sem data”'}, fora do que está na tela.`, true);
    return true;
  }

  function doImport(txt) {
    let a;
    try { a = JSON.parse(txt); } catch { a = null; }
    if (!Array.isArray(a) || !a.every((x) => x && typeof x.t === 'string' && typeof x.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(x.id))) { toast('Conteúdo inválido'); return; }
    ask(`Trocar os ${cards.length} materiais do time por ${a.length}?`, 'Os materiais que não estiverem no conteúdo colado serão excluídos para todos.', () => {
      cards = a; salvar(); render(); $('dImp').close(); toast('Dados importados');
    }, 'Importar');
  }

  function summary() {
    const list = visiveis();
    let out = `MATERIAIS · CRIATIVO CHAMA CHURCH\n${tituloPer()}${filt ? ' · ' + campOf(filt).n : ''}\n`;
    STATUS.forEach((st) => {
      const it = list.filter((c) => stOf(c.s).k === st.k).sort(sortCards); if (!it.length) return;
      out += `\n${st.n.toUpperCase()} (${it.length})\n`;
      it.forEach((c) => { out += `• ${c.t}${c.d ? ' · ' + fmt(c.d) + (c.h ? ' ' + c.h : '') : ''} [${campOf(c.c).n}]\n`; });
    });
    return out;
  }

  /* =========================================================
     Meu time: uma página (no lugar dos materiais, com o mesmo menu lateral) com as pessoas, os convites
     e, para o admin, o que cada pessoa vê no Google Drive.
     ========================================================= */
  let eqAssin = ''; // o que está desenhado na página do time: só redesenha quando muda (não apaga o que o admin está digitando)
  const assinEq = () => JSON.stringify([equipe, eu && eu.id, eu && eu.papel, drv.pode, drv.vindo, drv.padrao, drv.fechado, drv.raiz.length, drv.drives.length]);
  function abrirTime(semEndereco) {
    if (!pagina()) viewAntes = view;
    view = 'time';
    if (!semEndereco && location.hash !== '#time') location.hash = '#time'; // o "voltar" do navegador volta de onde veio
    render();
  }
  function renderTime() {
    const tm = time(), esp = equipe.length - tm.length;
    $('crumb').innerHTML = '<button class="cr1" data-voltar>Criativo</button><span class="cr1">/</span><b>Meu time</b>';
    $('h1').textContent = 'Meu time';
    $('sub').textContent = plural(tm.length, 'pessoa', 'pessoas') + (admin() && esp ? ' · ' + plural(esp, 'convite esperando', 'convites esperando') : '');
    if (assinEq() !== eqAssin || !$('eqBody').childElementCount) renderEquipe();
  }
  function renderEquipe(limpar) {
    const adm = admin(), tm = time(), esp = equipe.filter((p) => p.pend);
    // o que a pessoa vê no Drive: só o admin mexe, e só quando o Drive está ligado
    const ligado = adm && !!DRV_URL && drv.pode === true && !drv.vindo, comDrive = ligado && !drv.fechado;
    const drvDe = (p) => (!comDrive ? '' : p.papel === 'admin'
      ? `<span class="pill gdp" title="Admin vê tudo no Google Drive">${GD}Drive: tudo</span>`
      : `<button type="button" class="pill gdp" data-drv-de="${esc(p.id)}" title="Escolher o que ${esc(nomeDe(p))} vê no Google Drive">${GD}${esc(drvRotulo(p))}</button>`);
    // redesenhar não apaga o e-mail que o admin está digitando
    const digitado = !limpar && $('eqE') ? $('eqE').value : '', papelSel = !limpar && $('eqP') ? $('eqP').value : 'leitor';
    const opcoes = (atual) => ['leitor', 'editor', 'admin'].map((k) => `<option value="${k}"${k === atual ? ' selected' : ''}>${PAPEL[k]}</option>`).join('');
    let h = `<p class="dsub">${tm.length === 1 ? '1 pessoa vê' : tm.length + ' pessoas veem'} os cartões do Criativo. Cada uma entra com o próprio e-mail e um código.</p><div class="plist">`;
    tm.forEach((p) => {
      const sou = p.id === eu.id;
      h += `<div class="prow">${avatar(p)}<div class="pinfo"><b>${esc(nomeDe(p))}${sou ? ' <i>(você)</i>' : ''}</b>`
        + (adm ? `<small>${esc(p.email || '')} · ${p.acesso ? 'último acesso em ' + quando(p.acesso) : 'ainda não entrou'}</small>` : '') + '</div>'
        + `<button type="button" class="lk" data-pessoa="${esc(p.id)}" title="Ver só os materiais de ${esc(nomeDe(p))}">Materiais</button>`
        + drvDe(p)
        + (adm && !sou
          ? `<select class="psel" data-papel-de="${esc(p.id)}" aria-label="Papel de ${esc(nomeDe(p))}">${opcoes(p.papel)}</select><button type="button" class="lk del" data-rem="${esc(p.id)}">Remover</button>`
          : `<span class="pill">${papelDe(p)}</span>`)
        + '</div>';
    });
    h += '</div>';
    if (adm && esp.length) {
      h += '<div class="sec">Convites esperando</div><div class="plist" id="eqEsp">';
      esp.forEach((p) => {
        h += `<div class="prow pend">${avatar(p)}<div class="pinfo"><b>${esc(nomeDe(p))}</b><small>${p.nome ? esc(p.email || '') + ' · ' : ''}ainda não aceitou o convite</small></div>`
          + drvDe(p)
          + `<select class="psel" data-papel-de="${esc(p.id)}" aria-label="Papel de ${esc(nomeDe(p))}">${opcoes(p.papel)}</select>`
          + `<button type="button" class="lk" data-reenviar="${esc(p.id)}">Reenviar</button><button type="button" class="lk del" data-rem="${esc(p.id)}">Retirar</button></div>`;
      });
      h += '</div>';
    }
    h += '<p class="dsub papeis"><b>Só vê:</b> abre os cartões e vê tudo, sem alterar. <b>Edita:</b> cria, altera e move os materiais. <b>Admin:</b> também cuida do time, das campanhas e dos avisos.'
      + (comDrive ? ' <b>Drive:</b> toque para escolher as pastas do Google Drive que a pessoa vê.' : ligado ? ' <b>Drive:</b> por enquanto só os admins veem o Google Drive.' : '') + '</p>';
    if (adm) {
      h += `<form id="eqForm" novalidate><div class="sec">Convidar</div>
        <div class="eqfim"><div class="fld"><label for="eqE">E-mail</label><input id="eqE" type="email" maxlength="254" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="nome@email.com" value="${esc(digitado)}"></div>
        <div class="fld eqp"><label for="eqP">Papel</label><select id="eqP">${['leitor', 'editor', 'admin'].map((k) => `<option value="${k}"${k === papelSel ? ' selected' : ''}>${PAPEL_TXT[k]}</option>`).join('')}</select></div></div>
        <div class="achou" id="eqAchou" hidden></div>
        <p class="dsub">Digite o e-mail: quem já tem cadastro na Chama aparece aqui, pronto para convidar. A pessoa recebe o convite por e-mail e só entra no time quando aceitar.</p></form>`;
    } else {
      h += '<p class="dsub">Para adicionar alguém, fale com um administrador do time.</p>';
    }
    $('eqBody').innerHTML = h; dd($('eqBody'));
    eqAssin = assinEq();
    if (adm && digitado) procurar();
  }

  /* ---------- o que cada pessoa vê no Google Drive (só admin) ----------
     Fica guardado na pessoa: tudo, nada, ou só as pastas do Meu Drive e os drives compartilhados marcados.
     Quem faz valer é o serviço do Drive, a cada pedido. */
  let dp = null; // a janela aberta: { id, t: 'tudo' | 'sel' | 'nada', m: Set(pastas do Meu Drive), c: Set(códigos de drives compartilhados) }
  const drvRegra = (p) => { const r = p && p.drive; return r && typeof r === 'object' && ['tudo', 'nada', 'sel'].includes(r.t) ? r : null; };
  const drvTipo = (p) => { const r = drvRegra(p); return r ? r.t : drv.padrao === 'nada' ? 'nada' : 'tudo'; }; // sem escolha: o padrão do serviço
  function drvRotulo(p) {
    const r = drvRegra(p), t = drvTipo(p);
    if (t !== 'sel') return t === 'nada' ? 'Drive: nada' : 'Drive: tudo';
    const n = (Array.isArray(r.m) ? r.m.length : 0) + (Array.isArray(r.c) ? r.c.length : 0);
    return n ? 'Drive: ' + plural(n, 'pasta', 'pastas') : 'Drive: nada';
  }
  function abrirDrvPessoa(id) {
    const p = pessoa(id);
    if (!p || !admin() || p.papel === 'admin') return;
    const r = drvRegra(p);
    dp = { id, t: drvTipo(p), m: new Set(r && Array.isArray(r.m) ? r.m : []), c: new Set(r && Array.isArray(r.c) ? r.c : []) };
    $('dpTitle').textContent = 'Google Drive de ' + nomeDe(p);
    pintarDrvPessoa(); abrir($('dDrvP'));
  }
  function pintarDrvPessoa() {
    const p = dp && pessoa(dp.id);
    if (!p) { $('dDrvP').close(); return; }
    const op = (k, n) => `<button type="button" data-dp-t="${k}" class="${dp.t === k ? 'on' : ''}" role="radio" aria-checked="${dp.t === k}">${n}</button>`;
    let h = `<p class="dsub">Escolha o que <b>${esc(nomeDe(p))}</b> vê no Google Drive do Criativo. Vale para ver, abrir e baixar.</p>`
      + `<div class="views dp-modo" role="radiogroup" aria-label="O que a pessoa vê no Drive">${op('tudo', 'Tudo')}${op('sel', 'Só o que eu escolher')}${op('nada', 'Nada')}</div>`;
    if (dp.t === 'sel') {
      const ck = (attr, val, nome, on, nota) => `<button type="button" class="ck" role="checkbox" aria-checked="${on}" ${attr}="${esc(val)}"><i class="box">${DD_OK}</i><span>${esc(nome)}</span>${nota ? `<small>${nota}</small>` : ''}</button>`;
      // o que estava marcado e não aparece mais no Drive continua na lista, para dar para desmarcar
      const sumiuC = [...dp.c].filter((id) => !drv.drives.some((x) => x.id === id)), sumiuM = [...dp.m].filter((n) => !drv.raiz.some((x) => x.n === n));
      h += '<div class="sec">Drives compartilhados</div><div class="cklist" id="dpC">'
        + ((drv.drives.map((x) => ck('data-dp-c', x.id, x.n, dp.c.has(x.id))).join('') + sumiuC.map((id) => ck('data-dp-c', id, 'Drive que não aparece mais', true, 'saiu do Drive')).join('')) || '<p class="ckvz">Nenhum drive compartilhado.</p>')
        + '</div><div class="sec">Pastas do Meu Drive</div><div class="cklist" id="dpM">'
        + ((drv.raiz.map((x) => ck('data-dp-m', x.n, x.n, dp.m.has(x.n))).join('') + sumiuM.map((n) => ck('data-dp-m', n, n, true, 'saiu do Drive')).join('')) || '<p class="ckvz">Nenhuma pasta no Meu Drive.</p>')
        + '</div><p class="dsub">A pessoa vê cada item marcado e tudo o que está dentro dele. Os arquivos soltos no início do Meu Drive não aparecem para ela.</p>';
    } else {
      h += `<p class="dsub">${dp.t === 'tudo' ? 'Vê todos os drives compartilhados e todo o Meu Drive da conta ligada ao Criativo.' : 'O Google Drive não aparece no menu desta pessoa.'}</p>`;
    }
    $('dpBody').innerHTML = h + '<p class="dsub">A mudança vale em até meio minuto.</p>';
  }
  async function salvarDrvPessoa() {
    const p = dp && pessoa(dp.id);
    if (!p) { $('dDrvP').close(); return; }
    if (dp.t === 'sel' && !dp.m.size && !dp.c.size) { toast('Marque pelo menos uma pasta, ou escolha “Nada”.', true); return; }
    const regra = dp.t === 'sel' ? { t: 'sel', m: [...dp.m], c: [...dp.c] } : { t: dp.t };
    $('dpOk').disabled = true;
    const ok = await acaoEquipe('criativo_drive_definir', { p_id: p.id, p_drive: regra }, `Google Drive de ${nomeDe(p)} atualizado`);
    $('dpOk').disabled = false;
    if (ok) $('dDrvP').close();
  }

  // enquanto o admin digita o e-mail, procura a pessoa no banco e mostra pronta para convidar
  let buscaT = null, buscaN = 0;
  function procurar() {
    const box = $('eqAchou'), campo = $('eqE');
    if (!box || !campo) return;
    const email = campo.value.trim().toLowerCase(), meu = ++buscaN;
    clearTimeout(buscaT);
    if (!EMAIL_OK.test(email)) { box.hidden = true; box.innerHTML = ''; return; }
    pintarAchado({ email, procurando: true });
    buscaT = setTimeout(async () => {
      let r;
      try { r = await rpc('criativo_equipe_buscar', { p_token: sess.token, p_email: email }); } catch { r = null; }
      if (meu !== buscaN) return; // o e-mail já mudou
      if (r && r.error === 'sessao') { sessaoCaiu(); return; }
      pintarAchado(r && r.ok ? r : { email }); // sem resposta, dá para convidar do mesmo jeito
    }, 300);
  }

  function pintarAchado(a) {
    const box = $('eqAchou');
    if (!box) return;
    let sub = 'Ainda não tem cadastro na Chama. Recebe o convite por e-mail.', botao = '<button type="submit" class="b1">Convidar</button>';
    if (a.procurando) { sub = 'Procurando…'; botao = ''; }
    else if (a.time === 'ativo') { sub = 'Já está no time.'; botao = ''; }
    else if (a.time === 'convidado') { sub = 'Convite enviado, ainda não aceitou.'; botao = '<button type="submit" class="b1">Reenviar convite</button>'; }
    else if (a.cadastro === 'admin') sub = 'Já tem cadastro na Chama (admin do site).';
    else if (a.cadastro === 'membro') sub = 'Já tem cadastro na Chama (Área do Membro).';
    box.hidden = false;
    box.dataset.estado = a.procurando ? 'procurando' : (a.time || (a.cadastro ? 'cadastro' : 'novo'));
    box.innerHTML = `${avatar({ id: a.email, nome: a.nome || '', email: a.email })}<div class="pinfo"><b>${esc(a.nome || a.email)}</b><small>${a.nome ? esc(a.email) + ' · ' : ''}${sub}</small></div>${botao}`;
  }

  // convida (ou reenvia o convite de quem ainda não aceitou). Basta o e-mail.
  async function convidarEmail(email, papel) {
    let r;
    try { r = await rpc('criativo_equipe_salvar', { p_token: sess.token, p_id: null, p_nome: '', p_email: email, p_papel: papel }); } catch { r = { ok: false, error: 'rede' }; }
    if (r && r.error === 'sessao') { sessaoCaiu(); return false; }
    if (!r || !r.ok) { toast(ERRO[r && r.error] || 'Não foi possível convidar.', true); return false; }
    await recarregar();
    if (view === 'time') renderEquipe(true);
    toast(r.enviado
      ? `${r.reenviado ? 'Convite reenviado' : 'Convite enviado'} para ${email}. A pessoa entra no time quando aceitar.`
      : `O convite está valendo, mas o e-mail não saiu. Avise a pessoa: é só abrir chamachurch.com.br/criativo e entrar com ${email}.`, true);
    return true;
  }

  async function convidar(form) {
    const email = $('eqE').value.trim().toLowerCase(), papel = $('eqP').value, btn = form.querySelector('[type="submit"]');
    if (!EMAIL_OK.test(email)) { toast(ERRO.email); $('eqE').focus(); return; }
    const rotulo = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }
    const ok = await convidarEmail(email, papel);
    if (!ok && btn && btn.isConnected) { btn.disabled = false; btn.textContent = rotulo; }
  }

  async function acaoEquipe(nome, corpo, okMsg) {
    let r;
    try { r = await rpc(nome, Object.assign({ p_token: sess.token }, corpo)); } catch { r = { ok: false, error: 'rede' }; }
    if (r && r.error === 'sessao') { sessaoCaiu(); return false; }
    if (!r || !r.ok) { toast(ERRO[r && r.error] || 'Não foi possível concluir.', true); return false; }
    await recarregar();
    if (view === 'time') renderEquipe();
    if (okMsg) toast(okMsg);
    return true;
  }

  function pedirNome(obrigatorio) {
    $('nmN').value = eu.nome || '';
    $('nmNo').hidden = !!obrigatorio;
    $('dNome').dataset.obrigatorio = obrigatorio ? '1' : '';
    abrir($('dNome')); $('nmN').focus();
  }

  /* =========================================================
     Campanhas e avisos
     ========================================================= */
  function renderCampDlg() {
    const body = $('cpBody');
    if (campEdit === null) {
      $('cpTitle').textContent = 'Campanhas';
      let h = '<p class="dsub">As campanhas agrupam os materiais. Uma campanha arquivada some da lista de novos materiais, mas os cartões dela continuam.</p><div class="plist">';
      camps.forEach((cp) => {
        const n = cards.filter((c) => c.c === cp.id).length;
        h += `<div class="prow"><i class="cdot" style="--c:${cor(cp.c)}"></i><div class="pinfo"><b>${esc(cp.n)}${cp.arq ? ' <i>(arquivada)</i>' : ''}</b><small>${esc(cp.d || '')}</small></div>`
          + `<span class="pill">${n} ${n === 1 ? 'material' : 'materiais'}</span>${edita() ? `<button type="button" class="lk" data-cedit="${esc(cp.id)}">Editar</button>` : ''}</div>`;
      });
      if (!camps.length) h += '<div class="prow"><div class="pinfo"><small>Nenhuma campanha ainda.</small></div></div>';
      body.innerHTML = h + '</div>' + (edita() ? '<div class="mact"><button type="button" class="b1" data-cedit="">Nova campanha</button></div>' : '');
      return;
    }
    const cp = campEdit ? camps.find((x) => x.id === campEdit) : null;
    if ((campEdit && !cp) || !edita()) { campEdit = null; renderCampDlg(); return; }
    const n = cp ? cards.filter((c) => c.c === cp.id).length : 0;
    $('cpTitle').textContent = cp ? 'Editar campanha' : 'Nova campanha';
    body.innerHTML = `<form id="cpForm" novalidate>
        <div class="grid2"><div class="fld"><label for="cpN">Nome</label><input id="cpN" maxlength="60" value="${esc(cp ? cp.n : '')}"></div>
        <div class="fld"><label for="cpC">Cor</label><input id="cpC" type="color" value="${cor(cp ? cp.c : CORES[camps.length % CORES.length]).slice(0, 7)}"></div></div>
        <div class="fld"><label for="cpD">Descrição</label><textarea id="cpD" maxlength="200">${esc(cp ? cp.d || '' : '')}</textarea></div>
        ${cp ? `<label class="chk"><input type="checkbox" id="cpA"${cp.arq ? ' checked' : ''}> Arquivada (não aparece para novos materiais)</label>` : ''}
        ${cp && admin() && n ? `<p class="dsub">Para excluir esta campanha, mova ou exclua antes ${n === 1 ? 'o material dela' : 'os ' + n + ' materiais dela'}.</p>` : ''}
        <div class="mact">${cp && admin() && !n ? '<button type="button" class="del" id="cpDel">Excluir</button>' : ''}<button type="button" class="b2" id="cpBack">Voltar</button><button type="submit" class="b1">Salvar</button></div>
      </form>`;
    $('cpN').focus();
  }

  function salvarCamp() {
    if (!edita()) return;
    const n = $('cpN').value.trim();
    if (!n) { toast('Escreva o nome da campanha.'); $('cpN').focus(); return; }
    const dados = { n, c: cor($('cpC').value), d: $('cpD').value.trim() };
    if (campEdit) {
      const cp = camps.find((x) => x.id === campEdit);
      if (!cp) { toast('Esta campanha foi excluída por outra pessoa.', true); campEdit = null; renderCampDlg(); return; }
      Object.assign(cp, dados);
      if ($('cpA') && $('cpA').checked) cp.arq = true; else delete cp.arq;
    } else {
      camps.push(Object.assign({ id: novoId('c'), ord: camps.reduce((m, x) => Math.max(m, x.ord || 0), 0) + 1 }, dados));
    }
    salvar(); campEdit = null; renderCampDlg(); render(); toast('Campanha salva');
  }

  function abrirAviso(id) {
    if (!admin()) return;
    const a = id ? avisos.find((x) => x.id === id) : null;
    if (id && !a) return;
    avisoId = a ? a.id : null;
    $('avTitle').textContent = a ? 'Editar aviso' : 'Novo aviso';
    $('avT').value = a ? a.t : ''; $('avX').value = a ? (a.x || '') : '';
    $('avDel').style.display = a ? '' : 'none';
    abrir($('dAviso')); $('avT').focus();
  }

  /* =========================================================
     Eventos
     ========================================================= */
  const closePops = () => document.querySelectorAll('.pop').forEach((p) => { p.hidden = true; });
  const toggle = (id) => { const p = $(id), was = p.hidden; closePops(); p.hidden = !was; };
  const guardarUi = () => gravar(UKEY, { view: pagina() ? viewAntes : view, semData: comSemData });

  const ACOES = {
    equipe: () => abrirTime(),
    camps: () => { campEdit = null; renderCampDlg(); abrir($('dCamp')); },
    nome: () => pedirNome(false),
    resumo: () => copy(summary(), 'Resumo copiado'),
    exportar: () => copy(JSON.stringify(cards), 'Dados copiados'),
    importar: () => { if (!admin()) return; $('iTxt').value = ''; abrir($('dImp')); },
    sair: () => sair(),
  };

  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t.closest) return;
    if (t.closest('[data-stop]')) return;
    if (!t.closest('.pop') && !t.closest('#bAv') && !t.closest('#bMore') && !t.closest('#bAdd')) closePops();

    const tm = t.closest('[data-tema]');
    if (tm) { const n = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'; try { localStorage.setItem(TKEY, n); } catch { /* sem storage */ } tema(n); return; }
    const fe = t.closest('[data-fechar]');
    if (fe) { const d = fe.closest('dialog'); if (d) d.close(); return; }

    // pasta da arte: abrir aqui dentro (no cartão ou na janela do material) e a janela de escolher a pasta
    const pv = t.closest('[data-pasta-ver]');
    if (pv) {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return; // com Ctrl ou Cmd o navegador abre o endereço do Google em outra aba
      e.preventDefault(); closePops(); pastaIr(pv.getAttribute('data-pasta-ver'), pv); return;
    }
    if (t.closest('#bPasta')) { fecharPk(); abrirPasta(); return; }
    if (t.closest('#dPasta')) {
      const pi = t.closest('[data-ps-i]'), pu = t.closest('[data-ps-usar]'), pd = t.closest('[data-ps-d]');
      if (pu) psEscolher(pst.linhas[+pu.getAttribute('data-ps-usar')]);
      else if (pi) {
        const l = pst.linhas[+pi.getAttribute('data-ps-i')];
        if (l) {
          if (l.link) drvLinks.set(l.d + '|' + l.p, l.link);
          // entrou numa pasta achada pela busca: a busca sai de cena e a pasta aparece
          if (pst.q) { $('psQ').value = ''; pst.q = ''; pst.achadas = null; pst.buscando = false; pst.bErro = ''; pst.nb++; clearTimeout(pst.t); }
          psEntrar(l.d, l.p);
        }
      } else if (t.closest('[data-ps-ok]')) {
        const partes = pst.p ? pst.p.split('/') : [];
        psEscolher({ link: psLink(), n: partes.length ? partes[partes.length - 1] : drvNomeDe(pst.d) });
      } else if (t.closest('[data-ps-ini]')) psInicio();
      else if (pd) psEntrar(pd.getAttribute('data-ps-d') || '', pd.getAttribute('data-ps-p') || '');
      else if (t.closest('[data-ps-busca]')) psBuscar(true);
      return;
    }

    // data e horário do material
    const pb = t.closest('.pkbtn');
    if (pb) {
      const data = pb.id === 'fDb', pop = $(data ? 'fDp' : 'fHp'), abre = pop.hidden;
      fecharPk();
      if (abre) {
        if (data) { const b = $('fD').value || hoje; pkMes = { y: +b.slice(0, 4), m: +b.slice(5, 7) - 1 }; desenharCal(); pop.hidden = false; }
        else { pop.innerHTML = ''; pop.hidden = false; desenharHora(); }
        pb.setAttribute('aria-expanded', 'true');
      }
      return;
    }
    const pm = t.closest('[data-pkmes]');
    if (pm) { const d = new Date(pkMes.y, pkMes.m + +pm.getAttribute('data-pkmes'), 1); pkMes = { y: d.getFullYear(), m: d.getMonth() }; desenharCal(); return; }
    const pd = t.closest('[data-pkdia]');
    if (pd) { $('fD').value = pd.getAttribute('data-pkdia'); pintarPk(); fecharPk(); $('fDb').focus(); return; }
    const ph = t.closest('[data-pkh]');
    if (ph) { const v = $('fH').value; $('fH').value = ph.getAttribute('data-pkh') + ':' + (v ? v.slice(3, 5) : '00'); pintarPk(); desenharHora(); return; }
    const pn = t.closest('[data-pkm]');
    if (pn) { const v = $('fH').value; $('fH').value = (v ? v.slice(0, 2) : '12') + ':' + pn.getAttribute('data-pkm'); pintarPk(); fecharPk(); $('fHb').focus(); return; }
    if (t.closest('[data-pkhora]')) { $('fH').value = ''; pintarPk(); fecharPk(); $('fHb').focus(); return; }
    if (t.closest('[data-pkok]')) { fecharPk(); $('fHb').focus(); return; }
    if (!t.closest('.pkpop')) fecharPk();

    // janelas
    const mc = t.closest('.mchip');
    if (mc) { const on = !mc.classList.contains('on'); mc.classList.toggle('on', on); mc.setAttribute('aria-pressed', String(on)); return; }
    const rm0 = t.closest('[data-rem]');
    if (rm0) {
      const p = pessoa(rm0.getAttribute('data-rem')); if (!p) return;
      if (p.pend) ask(`Retirar o convite de ${nomeDe(p)}?`, 'O convite deixa de valer. Você pode convidar de novo depois.', () => acaoEquipe('criativo_equipe_remover', { p_id: p.id }, 'Convite retirado'), 'Retirar convite');
      else ask(`Remover ${nomeDe(p)} da equipe?`, 'A pessoa perde o acesso na hora. Os materiais continuam como estão.', () => acaoEquipe('criativo_equipe_remover', { p_id: p.id }, 'Pessoa removida'), 'Remover');
      return;
    }
    const rv = t.closest('[data-reenviar]');
    if (rv) {
      const p = pessoa(rv.getAttribute('data-reenviar')); if (!p || !p.email) return;
      rv.disabled = true; rv.textContent = 'Enviando…';
      convidarEmail(p.email, p.papel).then((ok) => { if (!ok && rv.isConnected) { rv.disabled = false; rv.textContent = 'Reenviar'; } });
      return;
    }
    const ce = t.closest('[data-cedit]');
    if (ce) { campEdit = ce.getAttribute('data-cedit'); renderCampDlg(); return; }
    if (t.closest('#cpBack')) { campEdit = null; renderCampDlg(); return; }
    if (t.closest('#cpDel')) {
      const id = campEdit, cp = camps.find((x) => x.id === id); if (!cp) return;
      ask(`Excluir a campanha “${cp.n}”?`, '', () => { camps = camps.filter((x) => x.id !== id); if (filt === id) filt = ''; salvar(); campEdit = null; renderCampDlg(); render(); toast('Campanha excluída'); }, 'Excluir');
      return;
    }
    const av = t.closest('[data-aviso]');
    if (av) { closePops(); abrirAviso(av.getAttribute('data-aviso')); return; }
    const ac = t.closest('[data-acao]');
    if (ac) { closePops(); const f = ACOES[ac.getAttribute('data-acao')]; if (f) f(); return; }

    // Google Drive: abrir um lugar, trocar entre lista e grade, ver ou baixar um arquivo, atualizar
    if (t.closest('[data-drv-idx]')) { closePops(); drvIndice(); return; }
    const dm = t.closest('[data-drv-modo]');
    if (dm) { drvModo = dm.getAttribute('data-drv-modo') === 'grade' ? 'grade' : 'lista'; gravar(DKEY, { modo: drvModo }); render(); return; }
    const dv = t.closest('[data-drv-ver]');
    if (dv) { drvVer(+dv.getAttribute('data-drv-ver')); return; }
    const db = t.closest('[data-drv-bx]');
    if (db) { const x = drv.itens && drv.itens[+db.getAttribute('data-drv-bx')]; if (x) drvBaixar(x, drv.b); return; }
    const vp = t.closest('[data-ver-passo]');
    if (vp) { verPasso(+vp.getAttribute('data-ver-passo')); return; }
    if (t.closest('#vrBx')) { const x = vr.lista[vr.i]; if (x) drvBaixar(x, vr.b); return; }
    const dz = t.closest('[data-drv-zip]');
    if (dz) { drvZip(dz); return; }
    if (t.closest('#zipcX')) { zipParar(); return; }
    // o que cada pessoa vê no Drive (janela do admin)
    const de = t.closest('[data-drv-de]');
    if (de) { abrirDrvPessoa(de.getAttribute('data-drv-de')); return; }
    const dt = t.closest('[data-dp-t]');
    if (dt && dp) { dp.t = dt.getAttribute('data-dp-t'); pintarDrvPessoa(); return; }
    const ck = t.closest('#dpBody .ck');
    if (ck && dp) {
      const comp = ck.hasAttribute('data-dp-c'), val = ck.getAttribute(comp ? 'data-dp-c' : 'data-dp-m'), grupo = comp ? dp.c : dp.m, on = !grupo.has(val);
      if (on) grupo.add(val); else grupo.delete(val);
      ck.setAttribute('aria-checked', String(on));
      return;
    }
    const dp0 = t.closest('[data-drv-p]');
    if (dp0) { closePops(); drvAbrir(dp0.getAttribute('data-drv-d') || '', dp0.getAttribute('data-drv-p') || ''); return; }
    if (t.closest('[data-voltar]')) { view = viewAntes; render(); return; }
    if (t.closest('[data-drv-novo]')) { if (drv.pode !== true) drvIniciar(); else if (drv.idx) drvIndice(true, true); else drvAbrir(drv.d, drv.p, true, true); return; }

    // lateral: quadro de um mês, outras vistas e pessoas do time
    const qd = t.closest('[data-quadro]');
    if (qd) {
      if (view !== 'board' && view !== 'list') { view = 'board'; guardarUi(); }
      gradeAberta = false;
      irPara({ t: 'mes', y: per.y, m: +qd.getAttribute('data-quadro'), w: null });
      return;
    }
    if (t.closest('[data-grade]')) { gradeAberta = !gradeAberta; render(); return; }
    const vs = t.closest('[data-vista]');
    if (vs) { view = vs.getAttribute('data-vista'); guardarUi(); render(); return; }
    const ps = t.closest('[data-pessoa]');
    if (ps) {
      // na página do time, "Materiais" leva aos materiais só dessa pessoa
      const id = ps.getAttribute('data-pessoa');
      if (pagina()) { fQuem = id; view = viewAntes; } else fQuem = fQuem === id ? '' : id;
      render(); return;
    }
    const cv = t.closest('[data-campver]');
    if (cv) { filt = cv.getAttribute('data-campver'); view = 'board'; guardarUi(); render(); return; }

    // período
    const pr = t.closest('[data-per]');
    if (pr) {
      const k = pr.getAttribute('data-per');
      if (k === 'hoje') irPara(semanaDeHoje());
      else if (k === 'ano') irPara({ t: 'ano', y: per.y, m: per.m, w: null });
      else if (k === 'semdata') irPara({ t: 'semdata', y: per.y, m: per.m, w: null });
      return;
    }
    const an = t.closest('[data-ano]');
    if (an) { const y = +an.getAttribute('data-ano'); irPara(per.t === 'mes' ? { t: 'mes', y, m: per.m, w: null } : { t: 'ano', y, m: per.m, w: null }); return; }
    const ms = t.closest('[data-mes]');
    if (ms) { irPara({ t: 'mes', y: per.y, m: +ms.getAttribute('data-mes'), w: null }); return; }
    const sm = t.closest('[data-sem]');
    if (sm) { irPara({ t: 'sem', y: per.y, m: per.m, w: sm.getAttribute('data-sem') }); return; }
    if (t.closest('#cPrev')) { passo(-1); return; }
    if (t.closest('#cNext')) { passo(1); return; }

    // filtros e visões
    const cm = t.closest('[data-camp]');
    if (cm) { filt = cm.getAttribute('data-camp'); render(); return; }
    const rm = t.closest('[data-rm]');
    if (rm) {
      const k = rm.getAttribute('data-rm');
      if (k === 'camp') filt = ''; if (k === 'prio') fPrio = false; if (k === 'flag') fFlag = false; if (k === 'quem') fQuem = '';
      if (k === 'sd') { comSemData = false; guardarUi(); }
      render(); return;
    }
    const ff = t.closest('[data-f]');
    if (ff) {
      const f = ff.getAttribute('data-f');
      if (f === 'prio') fPrio = !fPrio; if (f === 'flag') fFlag = !fFlag; if (f === 'meus') fQuem = eu && fQuem !== eu.id ? eu.id : '';
      if (f === 'sd') { comSemData = !comSemData; guardarUi(); }
      render(); return;
    }
    if (t.closest('#bClear')) { filt = ''; fPrio = fFlag = false; fQuem = ''; q = ''; $('q').value = ''; render(); return; }
    if (t.closest('#bAdd')) { toggle('pAdd'); return; }
    if (t.closest('#bAv')) { toggle('pAv'); if (!$('pAv').hidden) { gravar(AKEY, assinaturaAvisos()); $('avDot').hidden = true; } return; }
    if (t.closest('#bMore')) { toggle('pMore'); return; }
    if (t.closest('#bNew')) { openModal(null); return; }
    const vw = t.closest('[data-v]');
    if (vw) { view = vw.getAttribute('data-v'); guardarUi(); render(); return; }
    const so = t.closest('[data-sort]');
    if (so) { const key = so.getAttribute('data-sort'); if (sort.k === key) sort.dir = -sort.dir; else { sort.k = key; sort.dir = 1; } render(); return; }
    const mv = t.closest('[data-mv]');
    if (mv) { move(mv.closest('.card').getAttribute('data-id'), +mv.getAttribute('data-mv')); return; }
    const cd = t.closest('.card,.tr');
    if (cd) openModal(cd.getAttribute('data-id'));
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'sAno') irPara(per.t === 'mes' || per.t === 'sem' ? { t: 'mes', y: +t.value, m: per.m, w: null } : { t: 'ano', y: +t.value, m: per.m, w: null });
    else if (t.id === 'sMes') irPara(t.value === '' ? { t: 'ano', y: per.y, m: per.m, w: null } : { t: 'mes', y: per.y, m: +t.value, w: null });
    else if (t.id === 'sSem') irPara(t.value === '' ? { t: 'mes', y: per.y, m: per.m, w: null } : { t: 'sem', y: per.y, m: per.m, w: t.value });
    else if (t.hasAttribute && t.hasAttribute('data-papel-de')) {
      const p = pessoa(t.getAttribute('data-papel-de')), novo = t.value;
      if (!p || !PAPEL[novo]) return;
      const frase = p.pend
        ? { admin: 'vai entrar como admin', editor: 'vai entrar editando os materiais', leitor: 'vai entrar só vendo os materiais' }[novo]
        : { admin: 'agora é admin', editor: 'agora edita os materiais', leitor: 'agora só vê os materiais' }[novo];
      acaoEquipe('criativo_equipe_salvar', { p_id: p.id, p_nome: '', p_email: '', p_papel: novo }, `${nomeDe(p)} ${frase}`)
        .then((ok) => { if (!ok && view === 'time') renderEquipe(); });
    }
  });

  document.addEventListener('input', (e) => {
    const id = e.target.id;
    if (id === 'eqE') procurar();
    else if (id === 'fK') pintarArte();
    else if (id === 'psQ') psBuscar();
  });

  document.addEventListener('submit', (e) => {
    const f = e.target;
    if (f.id === 'eqForm') { e.preventDefault(); convidar(f); }
    else if (f.id === 'cpForm') { e.preventDefault(); salvarCamp(); }
    else if (f.id === 'dpForm') { e.preventDefault(); salvarDrvPessoa(); }
  });

  // o mouse parou em cima de uma pasta do Drive (ou o dedo encostou nela): a lista já vai sendo buscada
  const drvAlvo = (t) => {
    const el = t && t.closest ? t.closest('[data-drv-p], [data-ps-i]') : null;
    if (!el) return null;
    if (el.hasAttribute('data-drv-p')) return { el, d: el.getAttribute('data-drv-d') || '', p: el.getAttribute('data-drv-p') || '' };
    const l = pst.linhas[+el.getAttribute('data-ps-i')];
    return l ? { el, d: l.d, p: l.p } : null;
  };
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const a = drvAlvo(e.target);
    clearTimeout(drvAdiantaT);
    if (a) drvAdiantaT = setTimeout(() => { if (a.el.isConnected && a.el.matches(':hover')) drvAdiantar(a.d, a.p); }, 90);
  });
  document.addEventListener('touchstart', (e) => { const a = drvAlvo(e.target); if (a) drvAdiantar(a.d, a.p); }, { passive: true });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePops();
    // no visualizador, as setas passam para o arquivo anterior ou o próximo (no vídeo, elas são do vídeo)
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && $('dVer').open && !/^(VIDEO|AUDIO|INPUT|TEXTAREA)$/.test(e.target.tagName || '')) { e.preventDefault(); verPasso(e.key === 'ArrowLeft' ? -1 : 1); }
    // janela de escolher a pasta: Enter busca na hora; as setas andam pela lista
    if ($('dPasta').open && e.target.closest && e.target.closest('#dPasta')) {
      const naBusca = e.target.id === 'psQ', linhas = Array.from($('psList').querySelectorAll('.ps-ab')), i = linhas.indexOf(e.target.closest('.ps-ab'));
      if (naBusca && e.key === 'Enter') { e.preventDefault(); psBuscar(true); }
      else if (e.key === 'ArrowDown' && (naBusca || i >= 0) && linhas[i + 1]) { e.preventDefault(); linhas[i + 1].focus(); }
      else if (e.key === 'ArrowUp' && i >= 0) { e.preventDefault(); if (i > 0) linhas[i - 1].focus(); else if (!$('psBusca').hidden) $('psQ').focus(); }
    }
    if (e.key === 'Enter') { const el = e.target; if (el.classList && (el.classList.contains('card') || el.classList.contains('tr') || el.hasAttribute('data-aviso')) && el.tagName !== 'BUTTON') el.click(); }
  });

  // arrastar: no quadro muda a etapa; em Campanhas muda a campanha; no calendário da semana muda o dia
  const alvo = (e) => (e.target.closest ? e.target.closest('.col[data-st],.col[data-cp],.day[data-d],.nodate[data-d]') : null);
  const limpaArrasto = () => document.querySelectorAll('.drag,.over').forEach((x) => x.classList.remove('drag', 'over'));
  document.addEventListener('dragstart', (e) => {
    const c = e.target.closest && e.target.closest('.card[draggable]'); if (!c) return;
    dragId = c.getAttribute('data-id'); c.classList.add('drag');
    try { e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'move'; } catch { /* navegador antigo */ }
  });
  document.addEventListener('dragend', () => { dragId = null; limpaArrasto(); if (renderPend) { renderPend = false; render(); } });
  document.addEventListener('dragover', (e) => {
    const a = alvo(e); if (!a || !dragId) return;
    e.preventDefault();
    document.querySelectorAll('.over').forEach((x) => x.classList.remove('over'));
    a.classList.add('over');
  });
  document.addEventListener('drop', (e) => {
    const a = alvo(e); if (!a || !dragId) return;
    e.preventDefault();
    const c = find(dragId); dragId = null; renderPend = false;
    if (c && edita()) {
      if (a.hasAttribute('data-st')) {
        const s = a.getAttribute('data-st');
        if (stOf(c.s).k !== s) { c.s = s; c.flag = 0; salvar(); toast('Movido para ' + stOf(s).n); }
      } else if (a.hasAttribute('data-cp')) {
        const k = a.getAttribute('data-cp');
        if ((c.c || '') !== k) { c.c = k; salvar(); toast('Movido para ' + campOf(k).n); }
      } else {
        const d = a.getAttribute('data-d');
        if ((c.d || '') !== d) { c.d = d; salvar(); toast(d ? 'Movido para ' + fmt(d) : 'Ficou sem data'); }
      }
    }
    render();
  });

  $('q').addEventListener('input', function () { q = this.value.trim(); render(); });
  // fechou o visualizador: o vídeo ou o áudio para de tocar
  $('dVer').addEventListener('close', () => { $('vrPal').innerHTML = ''; vr.lista = []; vr.i = -1; });
  $('dDrvP').addEventListener('close', () => { dp = null; });
  // fechou a janela de escolher a pasta: a busca que estava no meio do caminho não volta a aparecer
  $('dPasta').addEventListener('close', () => { clearTimeout(pst.t); pst.nb++; pst.buscando = false; $('psList').innerHTML = ''; });
  $('dlg').addEventListener('close', () => { pastaEsc = null; });
  $('form').addEventListener('submit', (e) => { e.preventDefault(); if (saveModal()) $('dlg').close(); });
  // com o calendário ou o horário aberto, Esc fecha só a caixa (a janela do material continua)
  $('dlg').addEventListener('cancel', (e) => { if (pkAberto()) { e.preventDefault(); fecharPk(); } });
  $('dlg').addEventListener('close', fecharPk);
  $('mDel').addEventListener('click', () => {
    const id = editId; if (!id) return;
    ask('Excluir este material?', 'Ele some para todo o time.', () => { cards = cards.filter((c) => c.id !== id); salvar(); render(); $('dlg').close(); toast('Excluído'); }, 'Excluir');
  });
  $('iYes').addEventListener('click', () => doImport($('iTxt').value));
  $('avForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = $('avT').value.trim(); if (!t) return;
    const x = $('avX').value.trim();
    const a = avisoId ? avisos.find((v) => v.id === avisoId) : null;
    if (a) { a.t = t; a.x = x; } else avisos.push({ id: novoId('a'), t, x, ord: avisos.reduce((m, v) => Math.max(m, v.ord || 0), 0) + 1 });
    salvar(); render(); $('dAviso').close(); toast('Aviso salvo');
  });
  $('avDel').addEventListener('click', () => {
    const id = avisoId; if (!id) return;
    ask('Excluir este aviso?', '', () => { avisos = avisos.filter((v) => v.id !== id); salvar(); render(); $('dAviso').close(); toast('Aviso excluído'); }, 'Excluir');
  });
  $('nmForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const n = $('nmN').value.trim().replace(/\s+/g, ' ');
    if (n.length < 2) { toast(ERRO.nome); $('nmN').focus(); return; }
    if (await acaoEquipe('criativo_meu_nome', { p_nome: n }, 'Nome salvo')) { $('dNome').dataset.obrigatorio = ''; $('dNome').close(); }
  });
  // no primeiro acesso o nome é obrigatório: Esc não fecha a janela
  $('dNome').addEventListener('cancel', (e) => { if ($('dNome').dataset.obrigatorio) e.preventDefault(); });

  /* ---------- tema claro / escuro ---------- */
  const ICON_MOON = '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>';
  const ICON_SUN = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  function tema(t) {
    document.documentElement.setAttribute('data-theme', t);
    document.querySelectorAll('[data-tema]').forEach((b) => { b.innerHTML = t === 'dark' ? ICON_SUN : ICON_MOON; b.title = t === 'dark' ? 'Tema claro' : 'Tema escuro'; });
  }
  tema(document.documentElement.getAttribute('data-theme') || 'light');

  /* ---------- começo ---------- */
  dd(document);
  if (!CFG.supabaseUrl || !CFG.supabaseKey) { $('boot').textContent = 'O Criativo ainda não foi conectado ao banco de dados.'; return; }
  per = perDoHash() || mesAtual();
  if (sess && sess.token) iniciar(); else mostrarLogin(sess && sess.email, '');
})();
