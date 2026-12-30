/* =========================================================
   Área do Membro · Chama Church
   Login com e-mail + código enviado por e-mail (tabela própria "members").
   Quem é novo completa o cadastro e espera a igreja aprovar.
   Tudo passa por funções protegidas no banco (member_*).
   ========================================================= */
(() => {
  'use strict';

  const CFG = window.CHAMA_CONFIG || {};
  const app = document.getElementById('app');
  const toastEl = document.getElementById('toast');
  const LOGO = '../assets/img/logo-branco.png';
  const KEY = 'chama-membro';
  const KIND = { dizimo: 'Dízimo', oferta: 'Oferta', missoes: 'Missões', outro: 'Outro' };
  const METHOD = { pix: 'PIX', cartao: 'Cartão', dinheiro: 'Dinheiro', transferencia: 'Transferência', outro: 'Outro' };

  /* ---------- utilitários ---------- */
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
  const money = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const pad = (n) => String(n).padStart(2, '0');
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const fmtDate = (iso, opts = { day: '2-digit', month: 'short', year: 'numeric' }) =>
    new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR', opts).replace(/\./g, '');
  const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '');
  // leitura do plano: abre no leitor do site (a não ser que o admin tenha colocado outro link)
  const bibleUrl = (item) => safeUrl(item.link_url) || `../biblia/?q=${encodeURIComponent(item.reference)}&item=${encodeURIComponent(item.id)}${item.done_at ? '&lida=1' : ''}`;
  const bibleTarget = (item) => (safeUrl(item.link_url) ? 'target="_blank" rel="noopener"' : '');
  const waUrl = (number, text) => `https://wa.me/${String(number || '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;

  function toast(text, isError = false) {
    toastEl.textContent = text;
    toastEl.classList.toggle('is-error', isError);
    toastEl.classList.add('is-on');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove('is-on'), 3200);
  }

  const getSession = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
  const setSession = (s) => { try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch { /* sem storage */ } };

  if (!CFG.supabaseUrl || !CFG.supabaseKey) {
    app.innerHTML = `<div class="a-auth"><div class="a-auth__card"><img class="a-auth__logo" src="${LOGO}" alt="Chama Church"><h1>Área do Membro</h1><p class="a-auth__sub">A Área do Membro ainda não foi conectada ao banco de dados.</p></div></div>`;
    return;
  }
  const API = `${CFG.supabaseUrl.replace(/\/$/, '')}/rest/v1`;
  const headers = { apikey: CFG.supabaseKey, 'Content-Type': 'application/json' };

  async function rpc(name, body) {
    const res = await fetch(`${API}/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`rpc ${name}: ${res.status}`);
    return res.json();
  }

  let SETTINGS = {};
  async function loadSettings() {
    try {
      const res = await fetch(`${API}/settings?select=data&id=eq.1`, { headers });
      const rows = await res.json();
      SETTINGS = rows?.[0]?.data || {};
    } catch { SETTINGS = {}; }
  }

  /* =======================================================
     LOGIN E CADASTRO
     ======================================================= */
  // 1. E-mail e "Entrar": o banco manda um código de 6 números para o e-mail.
  // 2. Código, um número em cada quadradinho. Membro aprovado entra.
  // 3. E-mail novo: completa o cadastro (nome, WhatsApp, unidade) e espera a igreja aprovar.
  // Sempre começa pelo e-mail (já preenchido, se a pessoa entrou antes neste aparelho).
  let resendAt = 0;      // quando o "Reenviar código" volta a funcionar (hora em ms)
  let resendTick = null;
  let SEND_FAILED = '';  // e-mail cujo último pedido de código não conseguiu sair (o banco conta esse pedido mesmo assim)
  let SIGNUP = null;     // cadastro em andamento: { email, token }. Fica só na memória.
  let UNITS = null;      // nomes das unidades, para o cadastro

  const NO_NET = 'Sem conexão com o servidor. Verifique a internet e tente de novo.';
  const CODE_SENT = 'Enviamos um código de 6 números para o seu e-mail. Se não chegar em 1 minuto, confira a caixa de spam.';
  const CODE_RESENT = 'Enviamos um novo código para o seu e-mail. Se não chegar em 1 minuto, confira a caixa de spam.';
  const CODE_WAIT = 'Já enviamos um código há pouco. Confira seu e-mail (e o spam).';
  // "aguarde" logo depois de um envio que falhou: não dá para dizer que o código foi enviado
  const CODE_UNSURE = 'Não conseguimos confirmar o envio do código. Se o e-mail chegar, digite o código aqui. Se não chegar, toque em “Reenviar código” quando liberar.';
  const LOCKED = 'Muitas tentativas erradas. Espere 15 minutos e tente de novo.';
  const REQUEST_ERR = {
    email: 'Confira o e-mail: parece que está incompleto.',
    muitos_pedidos: 'Muitos pedidos de código. Espere alguns minutos e tente de novo.',
    bloqueado: LOCKED,
    envio: 'Não conseguimos enviar o e-mail agora. Tente de novo em instantes.',
    rede: NO_NET,
  };
  const LOGIN_ERR = {
    invalido: 'Código incorreto. Confira e tente de novo.',
    expirado: 'Esse código venceu. Toque em “Reenviar código” para receber outro.',
    bloqueado: LOCKED,
    muitas_tentativas: LOCKED,
  };
  const SIGNUP_ERR = {
    nome: ['name', 'Digite o seu nome completo.'],
    telefone: ['phone', 'Confira o WhatsApp: digite com o DDD, por exemplo (92) 99999-9999.'],
    unidade: ['unit', 'Escolha uma unidade da lista.'],
    rede: [null, NO_NET],
  };

  function showLogin(note = '', kind = 'error', step = 'email') {
    showLoginStep(step, getSession()?.email || '', note, kind);
  }

  function showLoginStep(step, email, note = '', kind = 'error') {
    if (step === 'code') showCodeStep(email, note, kind);
    else if (step === 'pending') showPending(email);
    else showEmailStep(email, note, kind);
  }

  const noteHTML = (note, kind = 'error') => (note ? `<p class="${kind === 'ok' ? 'a-ok' : 'a-error'}" role="alert">${esc(note)}</p>` : '');
  const helpLink = (email, text) => {
    const wa = SETTINGS.whatsapp;
    if (!wa) return '';
    const msg = text || `Olá! Preciso de ajuda para entrar na Área do Membro${email ? ` (${email})` : ''}.`;
    return `<a href="${esc(waUrl(wa, msg))}" target="_blank" rel="noopener">Precisa de ajuda? Fale com a igreja</a>`;
  };
  const linksHTML = (email, text) => `<div class="a-auth__links">${helpLink(email, text)}<a href="../index.html">Voltar ao site</a></div>`;

  // cartão do login (logo, título e conteúdo da etapa)
  function authCard(title, body) {
    clearInterval(resendTick);
    app.innerHTML = `
      <div class="a-auth"><div class="a-auth__card">
        <a href="../index.html"><img class="a-auth__logo" src="${LOGO}" alt="Chama Church"></a>
        <h1 tabindex="-1">${esc(title)}</h1>
        ${body}
      </div></div>`;
  }

  // pede o código por e-mail; nunca dá erro (sem internet devolve error: 'rede')
  async function requestCode(email) {
    let r;
    try {
      r = (await rpc('member_request_code', { p_email: email })) || { ok: false, error: 'envio' };
    } catch {
      return { ok: false, error: 'rede' };
    }
    // o banco conta o pedido mesmo quando o e-mail não sai, então o "Reenviar" também espera 1 minuto
    if (r.ok || r.error === 'envio') resendAt = Date.now() + 60000;
    else if (r.error === 'aguarde') resendAt = Date.now() + Math.max(1, Number(r.wait) || 60) * 1000;
    if (r.error === 'aguarde' && SEND_FAILED === email) r = { ...r, unsure: true };
    if (r.ok) SEND_FAILED = '';
    else if (r.error === 'envio') SEND_FAILED = email;
    return r;
  }
  // aviso da etapa do código quando o banco pede para esperar
  const waitNote = (r) => (r.unsure ? [CODE_UNSURE, 'error'] : [CODE_WAIT, 'ok']);

  /* ---------- etapa 1: e-mail ---------- */
  function showEmailStep(email, note = '', kind = 'error') {
    authCard('Área do Membro', `
      <p class="a-auth__sub">Entre ou faça seu cadastro com o seu e-mail.</p>
      <form novalidate data-step="email">
        ${noteHTML(note, kind)}
        <label class="a-field"><span>E-mail</span><input type="email" name="email" autocomplete="email" inputmode="email" placeholder="seuemail@exemplo.com" required value="${esc(email)}"></label>
        <button class="btn btn--white" type="submit">Entrar</button>
      </form>
      ${linksHTML(email)}`);
    const form = app.querySelector('form');
    const input = form.elements.email;
    input.focus();
    if (input.value) input.select();
    let busy = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      const value = input.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        showEmailStep(value, REQUEST_ERR.email);
        return;
      }
      busy = true;
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Enviando código…';
      input.readOnly = true;
      const r = await requestCode(value);
      if (r.ok) showCodeStep(value, CODE_SENT, 'ok');
      else if (r.error === 'aguarde') showCodeStep(value, ...waitNote(r));
      else showEmailStep(value, REQUEST_ERR[r.error] || REQUEST_ERR.envio);
    });
  }

  /* ---------- etapa 2: código de 6 números ---------- */
  function showCodeStep(email, note = '', kind = 'error', wrong = false) {
    authCard('Área do Membro', `
      <p class="a-auth__sub">Digite o código de 6 números que enviamos para:</p>
      <div class="m-otp-email"><span>${esc(email)}</span><button type="button" class="a-linkbtn" data-change-email>Trocar e-mail</button></div>
      <form novalidate data-step="code">
        ${noteHTML(note, kind)}
        <div class="m-otp" role="group" aria-label="Código de acesso de 6 números">
          ${Array.from({ length: 6 }, (_, i) => `<input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" size="1" ${i === 0 ? 'autocomplete="one-time-code"' : 'autocomplete="off"'} aria-label="Número ${i + 1} de 6" data-otp="${i}">`).join('')}
        </div>
        <button class="btn btn--white" type="submit">Confirmar</button>
        <button class="m-resend" type="button" data-resend></button>
      </form>
      ${linksHTML(email)}`);
    const form = app.querySelector('form');
    if (wrong) app.querySelector('.m-otp').classList.add('is-wrong');

    // ----- os 6 quadradinhos do código -----
    const boxes = [...app.querySelectorAll('[data-otp]')];
    const code = () => boxes.map((b) => b.value).join('');
    const paint = () => boxes.forEach((b) => b.classList.toggle('is-filled', !!b.value));
    const fill = (digits, from = 0) => {
      const d = String(digits).replace(/\D/g, '').slice(0, 6 - from).split('');
      d.forEach((n, k) => { boxes[from + k].value = n; });
      paint();
      const next = boxes[Math.min(5, from + d.length)];
      next.focus();
      next.select();
      if (code().length === 6) submit();
    };
    boxes.forEach((box, i) => {
      box.addEventListener('focus', () => box.select());
      box.addEventListener('input', () => {
        const v = box.value.replace(/\D/g, '');
        if (v.length > 1) { fill(v, i); return; }   // colou ou o celular preencheu de uma vez
        box.value = v;
        paint();
        if (v && i < 5) boxes[i + 1].focus();
        if (code().length === 6) submit();
      });
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !box.value && i > 0) { e.preventDefault(); boxes[i - 1].value = ''; boxes[i - 1].focus(); paint(); }
        else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); boxes[i - 1].focus(); }
        else if (e.key === 'ArrowRight' && i < 5) { e.preventDefault(); boxes[i + 1].focus(); }
      });
      box.addEventListener('paste', (e) => {
        const t = (e.clipboardData || window.clipboardData)?.getData('text') || '';
        if (!/\d/.test(t)) return;
        e.preventDefault();
        fill(t, i);
      });
    });
    boxes[0].focus();
    app.querySelector('[data-change-email]').addEventListener('click', () => showEmailStep(email));

    let busy = false;

    // ----- "Reenviar código" com contagem regressiva -----
    const resend = form.querySelector('[data-resend]');
    const paintResend = () => {
      if (!resend.isConnected) { clearInterval(resendTick); return; }
      if (busy) return;
      const left = Math.ceil((resendAt - Date.now()) / 1000);
      resend.disabled = left > 0;
      resend.textContent = left > 0 ? `Reenviar código em ${left} s` : 'Reenviar código';
      if (left <= 0) clearInterval(resendTick);
    };
    paintResend();
    resendTick = setInterval(paintResend, 1000);
    resend.addEventListener('click', async () => {
      if (busy || resend.disabled) return;
      busy = true;
      resend.disabled = true;
      resend.textContent = 'Enviando código…';
      const r = await requestCode(email);
      if (r.ok) showCodeStep(email, CODE_RESENT, 'ok');
      else if (r.error === 'aguarde') showCodeStep(email, ...waitNote(r));
      else showCodeStep(email, REQUEST_ERR[r.error] || REQUEST_ERR.envio);
    });

    async function submit() {
      if (busy) return;
      if (code().length !== 6) { boxes[code().length].focus(); return; }
      busy = true;
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Conferindo…';
      resend.disabled = true;
      boxes.forEach((b) => { b.disabled = true; });
      let r;
      try {
        r = await rpc('member_login', { p_email: email, p_code: code() });
      } catch {
        showCodeStep(email, NO_NET);
        return;
      }
      if (r.ok) {
        setSession({ token: r.token, email });
        await loadDashboard();
        return;
      }
      if (r.error === 'cadastro') {
        SIGNUP = { email, token: r.signup_token };
        await showSignup();
        return;
      }
      if (r.error === 'pendente') { setSession({ email }); showPending(email); return; }
      if (r.error === 'inativo') { showEmailStep(email, 'Seu acesso à Área do Membro está desligado. Fale com a igreja.'); return; }
      showCodeStep(email, LOGIN_ERR[r.error] || 'Não foi possível entrar. Tente de novo.', 'error', r.error !== 'expirado');
    }
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  }

  /* ---------- etapa 3: cadastro (e-mail novo) ---------- */
  async function loadUnits() {
    if (UNITS) return UNITS;
    try {
      const res = await fetch(`${API}/units?select=name&active=eq.true&order=position`, { headers });
      if (!res.ok) throw new Error(`units: ${res.status}`);
      const rows = await res.json();
      UNITS = [...new Set((rows || []).map((u) => String(u.name || '').trim()).filter((n) => n && n !== 'Online'))];
      return UNITS;
    } catch {
      return null;
    }
  }

  const fmtPhone = (v) => {
    const d = String(v || '').replace(/\D/g, '');
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return String(v || '').trim();
  };

  async function showSignup() {
    const s = SIGNUP;
    if (!s) { showLogin(); return; }
    const units = await loadUnits();
    const unitOpts = units
      ? `<option value="">Escolha a sua unidade</option>${units.map((u) => `<option value="${esc(u)}">${esc(u)}</option>`).join('')}<option value="Online">Online</option>`
      : '<option value="">Prefiro não dizer</option><option value="Online">Online</option>';
    authCard('Complete seu cadastro', `
      <p class="a-auth__sub">É a sua primeira vez aqui. Depois de enviar, a igreja confere e libera o seu acesso.</p>
      <div class="m-otp-email"><span>${esc(s.email)}</span><button type="button" class="a-linkbtn" data-change-email>Trocar e-mail</button></div>
      <form novalidate data-step="signup">
        <label class="a-field"><span>Nome completo</span><input type="text" name="name" autocomplete="name" autocapitalize="words" maxlength="120" required></label>
        <label class="a-field"><span>WhatsApp</span><input type="text" name="phone" autocomplete="tel" inputmode="tel" placeholder="(92) 99999-9999" maxlength="20" required></label>
        <label class="a-field"><span>Unidade</span><select name="unit">${unitOpts}</select></label>
        <button class="btn btn--white" type="submit">Enviar cadastro</button>
      </form>
      ${linksHTML(s.email)}`);
    const form = app.querySelector('form');
    const f = form.elements;
    const btn = form.querySelector('[type="submit"]');
    f.name.focus();
    app.querySelector('[data-change-email]').addEventListener('click', () => { SIGNUP = null; showEmailStep(s.email); });
    f.phone.addEventListener('blur', () => { f.phone.value = fmtPhone(f.phone.value); });
    form.addEventListener('input', (e) => e.target.removeAttribute?.('aria-invalid'));

    const fail = (error) => {
      const [field, text] = SIGNUP_ERR[error] || [null, 'Não foi possível enviar o cadastro. Tente de novo.'];
      form.querySelector('.a-error')?.remove();
      form.insertAdjacentHTML('afterbegin', noteHTML(text));
      if (field) { f[field].setAttribute('aria-invalid', 'true'); f[field].focus(); }
    };

    let busy = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      const name = f.name.value.trim().replace(/\s+/g, ' ');
      const phone = f.phone.value.replace(/\D/g, '');
      if (name.length < 3 || !/\p{L}/u.test(name)) { fail('nome'); return; }
      if (phone.length < 10 || phone.length > 13) { fail('telefone'); return; }
      busy = true;
      btn.disabled = true;
      btn.textContent = 'Enviando cadastro…';
      let r;
      try {
        r = await rpc('member_signup', { p_email: s.email, p_token: s.token, p_name: name, p_phone: phone, p_unit: f.unit.value });
      } catch {
        r = { ok: false, error: 'rede' };
      }
      if (r.ok || r.error === 'pendente') {
        SIGNUP = null;
        setSession({ email: s.email });
        showPending(s.email);
        return;
      }
      if (r.error === 'sessao') { SIGNUP = null; showEmailStep(s.email, 'O tempo para completar o cadastro acabou. Entre de novo com o seu e-mail.'); return; }
      if (r.error === 'ja_cadastrado') { SIGNUP = null; showEmailStep(s.email, 'Este e-mail já tem cadastro. Entre de novo.'); return; }
      busy = false;
      btn.disabled = false;
      btn.textContent = 'Enviar cadastro';
      fail(r.error);
    });
  }

  /* ---------- cadastro em análise ---------- */
  function showPending(email) {
    authCard('Cadastro em análise', `
      <div class="m-pending">
        <span class="m-pending__icon">${icon('m-clock')}</span>
        <p>Recebemos o seu cadastro (<strong>${esc(email)}</strong>). A igreja vai conferir e liberar o seu acesso. Você vai receber um e-mail quando estiver tudo certo.</p>
      </div>
      ${linksHTML(email, `Olá! Fiz meu cadastro na Área do Membro (${email}) e estou esperando a liberação do acesso.`)}`);
    app.querySelector('h1').focus();
  }

  /* =======================================================
     PAINEL
     ======================================================= */
  let DATA = null;
  let year = new Date().getFullYear();

  async function loadDashboard() {
    const s = getSession();
    if (!s?.token) { showLogin(); return; }
    try {
      const r = await rpc('member_dashboard', { p_token: s.token });
      if (!r.ok) {
        setSession({ email: s.email });
        showLogin('Sua sessão terminou. Entre de novo.', 'ok');
        return;
      }
      DATA = r;
      renderDashboard();
    } catch {
      app.innerHTML = `<div class="a-auth"><div class="a-auth__card"><img class="a-auth__logo" src="${LOGO}" alt="Chama Church"><h1>Sem conexão</h1><p class="a-auth__sub">Não foi possível carregar a sua área. Verifique a internet e tente de novo.</p><button class="btn btn--white" type="button" onclick="location.reload()" style="width:100%">Tentar de novo</button></div></div>`;
    }
  }

  async function logout() {
    const s = getSession();
    try { if (s?.token) await rpc('member_logout', { p_token: s.token }); } catch { /* segue */ }
    setLeader(false);
    closeGRForm();
    setSession({ email: s?.email });
    showLogin('Você saiu da Área do Membro.', 'ok');
  }

  /* ---------- menu lateral e páginas ---------- */
  const MENU = [
    { k: 'inicio', label: 'Início', icon: 'm-home' },
    { group: 'contribuicao', label: 'Contribuição', icon: 'm-give', items: [
      { k: 'contribuir', label: 'Contribuir' },
      { k: 'contribuicoes', label: 'Minhas contribuições' },
    ] },
    { group: 'biblia', label: 'Bíblia', icon: 'm-book', items: [
      { k: 'planos', label: 'Planos de leitura' },
      { k: 'anotacoes', label: 'Marcações e anotações' },
      { href: '../biblia/', label: 'Abrir a Bíblia', ext: true },
    ] },
    { group: 'voluntario', label: 'Voluntário', icon: 'm-serve', items: [
      { k: 'voluntario', label: 'Área do voluntário' },
      { k: 'escala', label: 'Minha escala', soon: true },
    ] },
    { k: 'meu-gr', label: 'Meu GR', icon: 'm-pin', leader: true },   // só aparece para quem é líder de GR
  ];
  // submenu aberto (só um por vez); começa aberto o que tem a página atual
  let openGroup = null;
  const groupOf = (k) => MENU.find((it) => it.group && it.items.some((x) => x.k === k))?.group || null;
  const PAGES = {
    inicio: { title: '', render: renderHome },
    contribuir: { title: 'Contribuir', sub: 'Dízimos e ofertas por PIX ou cartão.', render: () => card('data-give', () => renderGive('pix')) },
    contribuicoes: { title: 'Minhas contribuições', sub: 'O que a tesouraria já registrou.', render: () => card('data-history', renderHistory) },
    planos: { title: 'Planos de leitura', sub: 'Escolha um plano da igreja e faça um dia de cada vez: estudo e leituras da Bíblia.', render: () => card('data-reading', renderReading) },
    anotacoes: { title: 'Marcações e anotações', sub: 'Os versículos que você marcou e o que anotou na Bíblia.', render: () => card('data-marks', renderMarks) },
    voluntario: { title: 'Área do voluntário', sub: 'Seus times e, em breve, a sua escala.', render: renderVolunteer },
    'meu-gr': { title: 'Meu GR', sub: 'As pessoas do seu GR e o dia, o horário e o endereço, para ele aparecer no mapa de GRs.', render: renderMyGR },
    escala: { title: 'Minha escala', sub: 'Em breve.', render: renderSchedule },
    dados: { title: 'Meus dados', sub: 'Como a igreja te encontra.', render: () => card('data-me', renderMe) },
  };
  const pageKey = () => { const k = location.hash.slice(1); return PAGES[k] ? k : 'inicio'; };
  const mainEl = () => app.querySelector('[data-main]');

  // uma página com um card só (o card reaproveita o conteúdo que já existia)
  function card(attr, fill) {
    mainEl().insertAdjacentHTML('beforeend', `<section class="m-card m-card--page" ${attr}></section>`);
    fill();
  }

  function menuHTML(current) {
    const link = (it) => (it.href
      ? `<a href="${esc(it.href)}">${it.icon ? icon(it.icon) : ''}<span>${esc(it.label)}</span>${it.ext ? icon('m-ext') : ''}</a>`
      : `<a href="#${it.k}" ${it.k === current ? 'aria-current="page"' : ''}>${it.icon ? icon(it.icon) : ''}<span>${esc(it.label)}</span>${it.soon ? '<em class="m-soon">em breve</em>' : ''}</a>`);
    return MENU.filter((it) => !it.leader || isLeader()).map((it) => {
      if (!it.group) return link(it);
      const open = openGroup === it.group;
      const here = it.items.some((x) => x.k === current);
      return `
        <button type="button" class="m-nav__grp${here ? ' has-current' : ''}" data-grp="${it.group}" aria-expanded="${open}" aria-controls="grp-${it.group}">${icon(it.icon)}<span>${esc(it.label)}</span>${icon('m-chev')}</button>
        <div class="m-nav__subs" id="grp-${it.group}" ${open ? '' : 'hidden'}>${it.items.map(link).join('')}</div>`;
    }).join('');
  }

  function bindMenu() {
    const nav = app.querySelector('[data-nav]');
    nav.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => setMenu(false)));
    nav.querySelectorAll('[data-grp]').forEach((btn) => btn.addEventListener('click', () => {
      openGroup = openGroup === btn.dataset.grp ? null : btn.dataset.grp;
      nav.querySelectorAll('[data-grp]').forEach((b) => {
        const on = b.dataset.grp === openGroup;
        b.setAttribute('aria-expanded', String(on));
        document.getElementById(`grp-${b.dataset.grp}`).hidden = !on;
      });
    }));
  }

  function renderDashboard() {
    const m = DATA.member;
    const initials = (m.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
    app.innerHTML = `
      <header class="a-top m-top">
        <button class="m-menubtn" type="button" data-menu-open aria-label="Abrir o menu" aria-controls="m-side" aria-expanded="false">${icon('m-menu')}</button>
        <a href="../index.html"><img class="a-top__logo" src="${LOGO}" alt="Chama Church"></a>
        <span class="a-top__tag">Área do membro</span>
      </header>
      <div class="m-layout">
        <aside class="m-side" id="m-side" aria-label="Menu da Área do Membro">
          <div class="m-side__head">
            <div class="m-side__user"><span class="m-avatar" aria-hidden="true">${esc(initials)}</span><span><strong>${esc(m.name)}</strong><small>${esc(m.unit || 'Chama Church')}</small></span></div>
            <button class="m-menuclose" type="button" data-menu-close aria-label="Fechar o menu">${icon('m-close')}</button>
          </div>
          <nav class="m-nav" data-nav></nav>
          <div class="m-nav m-side__foot">
            <a href="#dados" data-foot-dados>${icon('m-user')}<span>Meus dados</span></a>
            <a href="../index.html">${icon('m-site')}<span>Ir para o site</span></a>
            <button type="button" data-logout>${icon('m-out')}<span>Sair</span></button>
          </div>
        </aside>
        <div class="m-backdrop" data-menu-close hidden></div>
        <main class="m-main" data-main></main>
      </div>`;
    app.querySelector('[data-logout]').addEventListener('click', logout);
    app.querySelectorAll('[data-menu-open]').forEach((b) => b.addEventListener('click', () => setMenu(true)));
    app.querySelectorAll('[data-menu-close]').forEach((b) => b.addEventListener('click', () => setMenu(false)));
    app.querySelector('[data-foot-dados]').addEventListener('click', () => setMenu(false));
    PLANS = null;
    showPage();
    checkLeader();
  }

  // menu no celular (abre por cima da página)
  function setMenu(open) {
    document.body.classList.toggle('m-menu-open', open);
    app.querySelector('[data-menu-open]')?.setAttribute('aria-expanded', String(open));
    const back = app.querySelector('.m-backdrop');
    if (back) back.hidden = !open;
  }

  function showPage() {
    if (!DATA) return;
    const k = pageKey();
    const P = PAGES[k];
    closeGRForm();
    if (groupOf(k)) openGroup = groupOf(k);
    app.querySelector('[data-nav]').innerHTML = menuHTML(k);
    bindMenu();
    const dados = app.querySelector('[data-foot-dados]');
    if (k === 'dados') dados.setAttribute('aria-current', 'page'); else dados.removeAttribute('aria-current');
    const main = mainEl();
    main.innerHTML = P.title ? `<header class="m-page__head"><h1>${esc(P.title)}</h1>${P.sub ? `<p>${esc(P.sub)}</p>` : ''}</header>` : '';
    main.dataset.page = k;
    P.render();
    document.title = `${P.title || 'Início'} · Área do Membro · Chama Church`;
    window.scrollTo({ top: 0 });
  }
  window.addEventListener('hashchange', showPage);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });

  /* ---------- Meu GR: o líder cadastra o endereço e o dia do GR dele ---------- */
  // "é líder" fica guardado neste aparelho só para o menu aparecer na hora; quem decide é o banco, a cada pedido
  const LEADER_KEY = 'chama-membro-gr';
  const isLeader = () => { try { return localStorage.getItem(LEADER_KEY) === '1'; } catch { return false; } };
  const setLeader = (on) => { try { on ? localStorage.setItem(LEADER_KEY, '1') : localStorage.removeItem(LEADER_KEY); } catch { /* sem storage */ } };
  let grForm = null;   // formulário aberto (tem um mapa dentro)
  let grIndex = 0;     // qual GR está aberto, para quem lidera mais de um
  let grAba = null;    // aba aberta em Meu GR ('pessoas' ou 'dados'); null = a página escolhe
  let grKind = 'membro';   // membro ou visitante: o último escolhido ao colocar uma pessoa
  function closeGRForm() { if (grForm) { grForm.fim(); grForm = null; } }

  async function loadMyGRs() {
    const r = await rpc('member_gr_get', { p_token: getSession()?.token || '' });
    if (r?.ok) setLeader((r.grs || []).length > 0);
    return r;
  }

  // logo depois de entrar: se o menu estava errado (virou líder ou deixou de ser), acerta sem recarregar
  async function checkLeader() {
    if (pageKey() === 'meu-gr') return;   // a própria página já confere
    const before = isLeader();
    try { await loadMyGRs(); } catch { return; }
    if (before !== isLeader() && DATA && app.querySelector('[data-nav]')) {
      app.querySelector('[data-nav]').innerHTML = menuHTML(pageKey());
      bindMenu();
    }
  }

  async function renderMyGR() {
    const main = mainEl();
    main.insertAdjacentHTML('beforeend', '<section class="m-card m-card--page" data-mygr><div class="m-empty">Carregando o seu GR…</div></section>');
    const box = main.querySelector('[data-mygr]');
    const F = window.CHAMA_GR_FORM;
    let r;
    try { r = await loadMyGRs(); } catch { r = null; }
    if (!box.isConnected) return;
    if (r && !r.ok) { setSession({ email: getSession()?.email }); showLogin('Sua sessão terminou. Entre de novo.', 'ok'); return; }
    if (!r || !F) { box.innerHTML = '<div class="m-empty">Não foi possível carregar o seu GR agora. Verifique a internet e tente de novo.<br><button class="btn btn--gray btn--sm" type="button" data-retry>Tentar de novo</button></div>'; box.querySelector('[data-retry]').addEventListener('click', showPage); return; }
    const nav = app.querySelector('[data-nav]');
    if (nav) { nav.innerHTML = menuHTML('meu-gr'); bindMenu(); }
    const grs = r.grs || [];
    if (!grs.length) {
      const wa = SETTINGS.whatsapp;
      box.innerHTML = `<div class="m-empty">Você ainda não está como líder de um GR.<br>Se você lidera um GR, peça para a igreja liberar o seu cadastro aqui.${wa ? `<br><a class="btn btn--white btn--sm" href="${esc(waUrl(wa, 'Olá! Sou líder de GR e quero cadastrar o meu GR no mapa.'))}" target="_blank" rel="noopener">Falar com a igreja</a>` : ''}</div>`;
      return;
    }
    if (grIndex >= grs.length) grIndex = 0;
    const typeOf = (g) => (r.types || []).find((t) => t.id === g.type_id) || { name: 'GR', color: '#ffffff' };
    const color = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#ffffff');

    const sessaoCaiu = () => { setSession({ email: getSession()?.email }); showLogin('Sua sessão terminou. Entre de novo.', 'ok'); };

    function open(i) {
      closeGRForm();
      grIndex = i;
      const g = grs[i];
      g.people = g.people || [];
      const t = typeOf(g);
      const status = !g.active ? ['wait', 'Escondido pela igreja: não aparece no mapa'] : g.lat == null ? ['wait', 'Falta marcar o ponto: ainda não aparece no mapa'] : ['ok', 'Aparecendo no mapa de GRs'];
      // sem o ponto no mapa, o que falta é o endereço; com o GR já no mapa, o dia a dia são as pessoas
      const aba0 = grAba || (g.lat == null ? 'dados' : 'pessoas');
      box.innerHTML = `
        ${grs.length > 1 ? `<div class="gr-tipos m-grpick" role="group" aria-label="Qual GR">${grs.map((x, j) => `<button type="button" data-pick="${j}" aria-pressed="${j === i}"><span class="gr-dot" style="--c:${color(typeOf(x).color)}"></span>${esc(typeOf(x).name)}${x.name ? ` · ${esc(x.name)}` : ''}</button>`).join('')}</div>` : ''}
        <div class="m-grhead">
          <span class="m-grtype"><span class="gr-dot" style="--c:${color(t.color)}"></span>GR de ${esc(t.name)}</span>
          <span class="a-badge${status[0] === 'wait' ? ' a-badge--wait' : ''}" data-gr-status>${esc(status[1])}</span>
        </div>
        <div class="gr-tipos m-grabas" role="group" aria-label="O que você quer ver">
          <button type="button" data-aba="pessoas">Pessoas do GR<span class="m-grabas__n" data-gr-n>${g.people.length}</span></button>
          <button type="button" data-aba="dados">Endereço e horário</button>
        </div>
        <div data-aba-pessoas hidden></div>
        <form novalidate data-gr-form hidden>
          <div data-gr-fields></div>
          <div class="m-grfoot">
            <a class="a-linkbtn" href="../grs/#${esc(g.id)}" target="_blank" rel="noopener" data-gr-see ${g.lat == null || !g.active ? 'hidden' : ''}>Ver no mapa de GRs</a>
            <button type="submit" class="btn btn--white">Salvar</button>
          </div>
        </form>`;
      box.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => open(+b.dataset.pick)));
      const form = box.querySelector('[data-gr-form]');
      const pessoasEl = box.querySelector('[data-aba-pessoas]');
      let myForm = null;

      // as duas abas ficam montadas: trocar de uma para a outra não perde o que estava escrito
      function mostrarAba(qual) {
        box.querySelectorAll('[data-aba]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.aba === qual)));
        pessoasEl.hidden = qual !== 'pessoas';
        form.hidden = qual !== 'dados';
        // o formulário tem um mapa dentro: só é montado quando aparece (um mapa escondido nasce sem tamanho)
        if (qual === 'dados' && !myForm) { myForm = F.montar(box.querySelector('[data-gr-fields]'), g, { cor: color(t.color) }); grForm = myForm; }
      }
      box.querySelectorAll('[data-aba]').forEach((b) => b.addEventListener('click', () => { grAba = b.dataset.aba; mostrarAba(grAba); }));
      montarPessoas(pessoasEl, g, () => { box.querySelector('[data-gr-n]').textContent = g.people.length; });
      mostrarAba(aba0);

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const bad = myForm.conferir();
        if (bad) { toast(bad, true); return; }
        const btn = form.querySelector('[type="submit"]');
        btn.disabled = true;
        btn.textContent = 'Salvando…';
        try {
          const res = await rpc('member_gr_save', { p_token: getSession()?.token || '', p: { id: g.id, ...myForm.ler() } });
          if (!res?.ok) {
            if (res?.error === 'sessao') { sessaoCaiu(); return; }
            toast(F.ERROS[res?.error] || 'Não foi possível salvar. Tente de novo.', true);
            return;
          }
          Object.assign(g, res.gr);
          const shown = g.active && g.lat != null;
          const st = box.querySelector('[data-gr-status]');
          st.textContent = !g.active ? 'Escondido pela igreja: não aparece no mapa' : shown ? 'Aparecendo no mapa de GRs' : 'Falta marcar o ponto: ainda não aparece no mapa';
          st.classList.toggle('a-badge--wait', !shown);
          box.querySelector('[data-gr-see]').hidden = !shown;
          toast(shown ? 'Salvo! O seu GR já aparece no mapa.' : g.active ? 'Salvo. Falta marcar o ponto no mapa para o GR aparecer.' : 'Salvo.');
        } catch {
          toast(NO_NET, true);
        } finally {
          btn.disabled = false;
          btn.textContent = 'Salvar';
        }
      });
    }

    /* ----- pessoas do GR: o líder coloca os membros e os visitantes do GR dele ----- */
    function montarPessoas(el, g, aoMudar) {
      const TIPO = { membro: 'Membro', visitante: 'Visitante' };
      const ERROS = {
        nome: 'Escreva o nome da pessoa.',
        telefone: 'Confira o WhatsApp: escreva com o DDD, por exemplo (92) 99999-9999.',
        tipo: 'Escolha se a pessoa é membro ou visitante.',
        cheio: 'A lista deste GR já está com 200 pessoas. Tire quem saiu para colocar mais.',
        sumiu: 'Essa pessoa já não está na lista.',
        permissao: 'Você não tem permissão para mexer neste GR.',
      };
      let editando = null;   // a pessoa que está no formulário (null = pessoa nova)
      el.innerHTML = `
        <p class="m-pessoas__sobre">Coloque aqui quem participa do seu GR: os membros e os visitantes. Só você e a igreja veem esta lista.</p>
        <form class="m-pessoa-form" novalidate data-p-form>
          <div class="grf-linha">
            <label class="a-field"><span>Nome</span>
              <input type="text" data-p="name" maxlength="80" placeholder="Nome da pessoa" autocomplete="off">
            </label>
            <label class="a-field"><span>WhatsApp (opcional)</span>
              <input type="text" data-p="phone" inputmode="tel" maxlength="16" placeholder="(92) 99999-9999" autocomplete="off">
            </label>
          </div>
          <label class="a-field"><span>Observação (opcional)</span>
            <input type="text" data-p="note" maxlength="200" placeholder="Ex.: veio com a Carla" autocomplete="off">
          </label>
          <div class="m-pessoa-form__fim">
            <div class="gr-tipos" role="group" aria-label="Membro ou visitante">
              <button type="button" data-kind="membro">Membro</button>
              <button type="button" data-kind="visitante">Visitante</button>
            </div>
            <span class="m-pessoa-form__btns">
              <button type="button" class="a-linkbtn" data-p-cancel hidden>Cancelar</button>
              <button type="submit" class="btn btn--white" data-p-ok>Adicionar</button>
            </span>
          </div>
        </form>
        <div class="m-pessoas__topo"><h3>Quem está no GR</h3><span data-p-resumo></span></div>
        <div data-p-lista></div>`;
      const form = el.querySelector('[data-p-form]');
      const campo = (k) => form.querySelector(`[data-p="${k}"]`);
      const okBtn = form.querySelector('[data-p-ok]');
      const cancelBtn = form.querySelector('[data-p-cancel]');
      const listaEl = el.querySelector('[data-p-lista]');
      const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

      function porTipo(k) {
        grKind = k;
        form.querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === k)));
      }
      function limpar() {
        editando = null;
        ['name', 'phone', 'note'].forEach((k) => { campo(k).value = ''; });
        okBtn.textContent = 'Adicionar';
        cancelBtn.hidden = true;
        listaEl.querySelectorAll('.is-edit').forEach((x) => x.classList.remove('is-edit'));
      }
      function lista() {
        const ps = g.people;
        const mem = ps.filter((x) => x.kind === 'membro').length;
        el.querySelector('[data-p-resumo]').textContent = ps.length ? `${plural(ps.length, 'pessoa', 'pessoas')} · ${plural(mem, 'membro', 'membros')} · ${plural(ps.length - mem, 'visitante', 'visitantes')}` : '';
        listaEl.innerHTML = ps.length ? `<ul class="m-pessoas">${ps.map((x) => `
          <li class="m-pessoa${x.id === editando ? ' is-edit' : ''}" data-pessoa="${esc(x.id)}">
            <div class="m-pessoa__quem">
              <strong>${esc(x.name)}</strong>
              <span class="m-pessoa__tipo m-pessoa__tipo--${x.kind === 'membro' ? 'membro' : 'visitante'}">${TIPO[x.kind] || 'Visitante'}</span>
            </div>
            ${x.phone || x.note ? `<div class="m-pessoa__info">${[x.phone ? `<a href="${esc(waUrl(x.phone, ''))}" target="_blank" rel="noopener">${esc(F.foneMasc(x.phone))}</a>` : '', esc(x.note)].filter(Boolean).join(' · ')}</div>` : ''}
            <div class="m-pessoa__acoes">
              ${x.kind === 'visitante' ? '<button type="button" data-p-act="virar">Virou membro</button>' : ''}
              <button type="button" data-p-act="editar">Editar</button>
              <button type="button" data-p-act="tirar">Tirar do GR</button>
            </div>
          </li>`).join('')}</ul>` : '<div class="m-empty">Ainda não tem ninguém na lista. Comece pelo nome da primeira pessoa, aqui em cima.</div>';
        aoMudar();
      }

      // manda ao banco e troca a lista pela que o banco devolve; devolve true se deu certo
      async function mandar(nome, corpo) {
        try {
          const res = await rpc(nome, { p_token: getSession()?.token || '', ...corpo });
          if (!res?.ok) {
            if (res?.error === 'sessao') { sessaoCaiu(); return false; }
            toast(ERROS[res?.error] || 'Não foi possível salvar. Tente de novo.', true);
            if (res?.error !== 'sumiu') return false;
            // a lista daqui estava velha: busca a de agora
            const r = await loadMyGRs().catch(() => null);
            const novo = (r?.grs || []).find((x) => x.id === g.id);
            if (novo) { g.people = novo.people || []; limpar(); lista(); }
            return false;
          }
          g.people = res.people || [];
          return true;
        } catch {
          toast(NO_NET, true);
          return false;
        }
      }

      campo('phone').addEventListener('input', (e) => { e.target.value = F.foneMasc(e.target.value); });
      form.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => porTipo(b.dataset.kind)));
      cancelBtn.addEventListener('click', () => { limpar(); campo('name').focus(); });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = campo('name').value.trim().replace(/\s+/g, ' ');
        const phone = campo('phone').value.replace(/\D/g, '');
        if (!name) { toast(ERROS.nome, true); campo('name').focus(); return; }
        if (phone && !/^\d{10,13}$/.test(phone)) { toast(ERROS.telefone, true); campo('phone').focus(); return; }
        const era = editando;
        okBtn.disabled = true;
        okBtn.textContent = era ? 'Salvando…' : 'Adicionando…';
        const ok = await mandar('member_gr_person_save', { p: { id: era || '', gr_id: g.id, name, phone, kind: grKind, note: campo('note').value.trim() } });
        okBtn.disabled = false;
        if (!el.isConnected) return;
        if (!ok) { okBtn.textContent = editando ? 'Salvar' : 'Adicionar'; return; }
        limpar();
        lista();
        toast(era ? 'Salvo.' : `${name} está na lista do GR.`);
        if (!era) campo('name').focus();   // para colocar a próxima pessoa em seguida
      });

      listaEl.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-p-act]');
        if (!b) return;
        const x = g.people.find((y) => y.id === b.closest('[data-pessoa]').dataset.pessoa);
        if (!x) return;
        const act = b.dataset.pAct;
        if (act === 'editar') {
          editando = x.id;
          campo('name').value = x.name;
          campo('phone').value = F.foneMasc(x.phone);
          campo('note').value = x.note;
          porTipo(x.kind === 'membro' ? 'membro' : 'visitante');
          okBtn.textContent = 'Salvar';
          cancelBtn.hidden = false;
          listaEl.querySelectorAll('[data-pessoa]').forEach((li) => li.classList.toggle('is-edit', li.dataset.pessoa === x.id));
          form.scrollIntoView({ block: 'center', behavior: 'smooth' });
          campo('name').focus({ preventScroll: true });
          return;
        }
        if (act === 'tirar' && !b.classList.contains('is-certeza')) {
          // primeiro toque pergunta, o segundo tira
          b.classList.add('is-certeza');
          b.textContent = 'Tirar mesmo?';
          setTimeout(() => { if (b.isConnected) { b.classList.remove('is-certeza'); b.textContent = 'Tirar do GR'; } }, 4000);
          return;
        }
        b.disabled = true;
        const ok = act === 'virar'
          ? await mandar('member_gr_person_save', { p: { id: x.id, gr_id: g.id, name: x.name, phone: x.phone, kind: 'membro', note: x.note } })
          : await mandar('member_gr_person_remove', { p_id: x.id });
        if (!el.isConnected) return;
        if (!ok) { b.disabled = false; return; }
        if (editando === x.id) limpar();
        lista();
        toast(act === 'virar' ? `${x.name} agora é membro do GR.` : `${x.name} saiu da lista do GR.`);
      });

      porTipo(grKind);
      lista();
    }
    open(grIndex);
  }

  /* ---------- início: resumo de tudo ---------- */
  async function renderHome() {
    const m = DATA.member;
    const first = (m.name || '').split(' ')[0];
    const yearNow = new Date().getFullYear();
    const rows = (DATA.contributions || []).filter((c) => +String(c.date).slice(0, 4) === yearNow);
    const total = rows.reduce((t, c) => t + c.amount_cents, 0);
    const serving = DATA.serving || [];
    const marks = DATA.marks_total || (DATA.marks || []).length;
    const notes = DATA.notes_total || (DATA.notes || []).length;
    const main = mainEl();
    main.innerHTML = `
      <div class="m-hello">
        <h1>Olá, ${esc(first)}</h1>
        <p>${m.unit ? `${esc(m.unit)} · ` : ''}Que bom ter você em casa.</p>
      </div>
      <div class="m-dash">
        <section class="m-tile m-tile--wide" data-home-plan aria-label="Plano de leitura">
          <p class="m-tile__label">${icon('m-plan')}Plano de leitura</p>
          <p class="m-tile__text">Carregando…</p>
        </section>
        <a class="m-tile" href="#contribuicoes">
          <p class="m-tile__label">${icon('m-receipt')}Contribuições em ${yearNow}</p>
          <p class="m-tile__big">${money(total)}</p>
          <p class="m-tile__text">${rows.length} ${rows.length === 1 ? 'contribuição registrada' : 'contribuições registradas'}</p>
        </a>
        <a class="m-tile" href="#voluntario">
          <p class="m-tile__label">${icon('m-serve')}Onde eu sirvo</p>
          ${serving.length
    ? `<p class="m-tile__big">${esc(serving[0].team)}</p><p class="m-tile__text">${serving.length > 1 ? `e mais ${serving.length - 1} ${serving.length === 2 ? 'time' : 'times'}` : esc([serving[0].role, serving[0].unit].filter(Boolean).join(' · ') || 'Seu time')}</p>`
    : '<p class="m-tile__big">Nenhum time ainda</p><p class="m-tile__text">Veja os times e comece a servir</p>'}
        </a>
        <a class="m-tile" href="#anotacoes">
          <p class="m-tile__label">${icon('m-bookmark')}Bíblia</p>
          <p class="m-tile__big">${marks} ${marks === 1 ? 'marcação' : 'marcações'}</p>
          <p class="m-tile__text">${notes} ${notes === 1 ? 'anotação' : 'anotações'}</p>
        </a>
        <a class="m-tile" href="#contribuir">
          <p class="m-tile__label">${icon('m-give')}Contribuir</p>
          <p class="m-tile__big">Dízimos e ofertas</p>
          <p class="m-tile__text">PIX e cartão</p>
        </a>
        <a class="m-tile" href="#escala">
          <p class="m-tile__label">${icon('m-calendar')}Minha escala</p>
          <p class="m-tile__big">Em breve</p>
          <p class="m-tile__text">Seus dias de servir, num lugar só</p>
        </a>
      </div>`;
    // plano de leitura em destaque
    const box = main.querySelector('[data-home-plan]');
    try {
      if (!PLANS) {
        const r = await rpc('plans_list', { p_token: getSession()?.token || null });
        PLANS = r.ok ? r.plans || [] : [];
      }
    } catch { PLANS = null; }
    if (!box.isConnected) return;
    const mine = (PLANS || []).filter((x) => x.started_at && !x.finished_at);
    const x = mine[0];
    if (x) {
      const pct = x.days ? Math.round((x.done / x.days) * 100) : 0;
      box.innerHTML = `
        <p class="m-tile__label">${icon('m-plan')}Seu plano de leitura</p>
        <p class="m-tile__big">${esc(x.title)}</p>
        <p class="m-tile__text">Dia ${x.next_day || 1} de ${x.days} · ${pct}% concluído</p>
        <div class="m-progress__bar"><span style="width:${pct}%"></span></div>
        <div class="m-tile__btns"><a class="btn btn--white btn--sm" href="${esc(planLink(x.id, x.next_day || 1))}">Continuar · Dia ${x.next_day || 1}</a><a class="btn btn--gray btn--sm" href="#planos">Ver planos</a></div>`;
    } else {
      const n = (PLANS || []).length;
      box.innerHTML = `
        <p class="m-tile__label">${icon('m-plan')}Plano de leitura</p>
        <p class="m-tile__big">${n ? 'Comece um plano' : 'Nenhum plano ainda'}</p>
        <p class="m-tile__text">${n ? `${n} ${n === 1 ? 'plano disponível' : 'planos disponíveis'} da igreja: um dia de cada vez, com estudo e leituras.` : 'Quando a igreja publicar um plano, ele aparece aqui.'}</p>
        ${n ? '<div class="m-tile__btns"><a class="btn btn--white btn--sm" href="#planos">Ver planos</a></div>' : ''}`;
    }
  }

  /* ---------- área do voluntário ---------- */
  function renderVolunteer() {
    const list = DATA.serving || [];
    const wa = SETTINGS.whatsapp;
    mainEl().insertAdjacentHTML('beforeend', `
      ${list.length ? `<div class="m-teams">${list.map((t) => `
        <article class="m-team">
          <span class="m-team__icon">${icon('m-serve')}</span>
          <div>
            <h2>${esc(t.team)}</h2>
            ${t.role ? `<p><strong>Função:</strong> ${esc(t.role)}</p>` : ''}
            ${t.unit ? `<p><strong>Unidade:</strong> ${esc(t.unit)}</p>` : ''}
            ${t.schedule ? `<p><strong>Quando:</strong> ${esc(t.schedule)}</p>` : ''}
          </div>
        </article>`).join('')}</div>`
    : `<section class="m-card m-card--page"><div class="m-empty">Você ainda não está em nenhum time de voluntários.<br><a class="btn btn--white btn--sm" href="../servir/#times">Conhecer os times</a></div></section>`}
      <div class="m-dash m-dash--two">
        <a class="m-tile" href="#escala">
          <p class="m-tile__label">${icon('m-calendar')}Minha escala</p>
          <p class="m-tile__big">Em breve</p>
          <p class="m-tile__text">Os cultos em que você está escalado, num lugar só.</p>
        </a>
        <a class="m-tile" href="../servir/#times">
          <p class="m-tile__label">${icon('m-serve')}Times de voluntários</p>
          <p class="m-tile__big">${list.length ? 'Servir em outro time' : 'Quero servir'}</p>
          <p class="m-tile__text">Recepção, kids, mídia, louvor e ação social.</p>
        </a>
      </div>
      ${wa ? `<a class="m-link" href="${esc(waUrl(wa, 'Olá! Tenho uma dúvida sobre o meu time de voluntários.'))}" target="_blank" rel="noopener">${icon('m-whatsapp')}Falar com a igreja sobre o meu time</a>` : ''}`);
  }

  /* ---------- minha escala (em breve) ---------- */
  function renderSchedule() {
    const list = (DATA.serving || []).filter((t) => t.schedule);
    mainEl().insertAdjacentHTML('beforeend', `
      <section class="m-card m-card--page m-soonbox">
        <span class="m-soonbox__icon">${icon('m-calendar')}</span>
        <h2>A escala vai ficar aqui</h2>
        <p>Em breve você vai ver os cultos em que está escalado, confirmar presença e pedir troca com alguém do time, tudo por aqui.</p>
        ${list.length ? `<div class="m-soonbox__now"><p class="m-label">Por enquanto, o que está combinado</p>${list.map((t) => `<p><strong>${esc(t.team)}</strong> · ${esc(t.schedule)}</p>`).join('')}</div>` : ''}
      </section>`);
  }

  /* ---------- contribuir ---------- */
  function renderGive(tab) {
    const s = SETTINGS;
    const box = app.querySelector('[data-give]');
    const pix = `
      <p class="m-label">Chave PIX${s.pix_type ? ` · ${esc(s.pix_type)}` : ''}</p>
      <div class="m-pix">
        <code>${esc(s.pix_key || '—')}</code>
        ${s.pix_key ? `<button class="btn btn--white btn--sm" type="button" data-copy>${icon('m-copy')}<span>Copiar chave</span></button>` : ''}
      </div>
      <dl class="m-bank">
        <div><dt>Banco</dt><dd>${esc(s.bank_name || '—')}</dd></div>
        <div><dt>Agência</dt><dd>${esc(s.bank_agency || '—')}</dd></div>
        <div><dt>Conta</dt><dd>${esc(s.bank_account || '—')}</dd></div>
      </dl>
      <p class="m-note">Favorecido: <strong>${esc(s.bank_holder || 'Chama Church')}</strong>. Depois de contribuir, a tesouraria registra no seu histórico.</p>`;
    const card = safeUrl(s.card_url)
      ? `<div class="m-cardpay"><p>Contribua com cartão de crédito ou débito numa página de pagamento segura.</p><a class="btn btn--white" href="${esc(safeUrl(s.card_url))}" target="_blank" rel="noopener">Contribuir com cartão ${icon('m-ext')}</a><p class="m-note">Depois do pagamento, a tesouraria registra no seu histórico.</p></div>`
      : `<div class="m-empty">Em breve você vai poder contribuir com cartão por aqui.<br>Por enquanto, use o PIX.</div>`;
    box.innerHTML = `
      <div class="m-card__head"><div><h2 id="t-give">Contribuir</h2><p>Dízimos e ofertas</p></div></div>
      <div class="m-tabs" role="tablist" aria-label="Forma de contribuir">
        <button type="button" role="tab" aria-selected="${tab === 'pix'}" data-tab="pix">PIX</button>
        <button type="button" role="tab" aria-selected="${tab === 'card'}" data-tab="card">Cartão</button>
      </div>
      <div role="tabpanel">${tab === 'pix' ? pix : card}</div>`;
    box.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => renderGive(b.dataset.tab)));
    box.querySelector('[data-copy]')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      try { await navigator.clipboard.writeText(s.pix_key); } catch {
        const ta = document.createElement('textarea'); ta.value = s.pix_key; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
      }
      btn.querySelector('span').textContent = 'Copiado!';
      setTimeout(() => { btn.querySelector('span').textContent = 'Copiar chave'; }, 2000);
    });
  }

  /* ---------- histórico ---------- */
  function renderHistory() {
    const list = DATA.contributions || [];
    const years = [...new Set([new Date().getFullYear(), ...list.map((c) => +String(c.date).slice(0, 4))])].sort((a, b) => b - a);
    const rows = list.filter((c) => +String(c.date).slice(0, 4) === year);
    const total = rows.reduce((t, c) => t + c.amount_cents, 0);
    const box = app.querySelector('[data-history]');
    box.innerHTML = `
      <div class="m-card__head"><div><h2 id="t-history">Minhas contribuições</h2><p>O que a tesouraria já registrou</p></div></div>
      ${years.length > 1 ? `<div class="m-years">${years.map((y) => `<button type="button" aria-pressed="${y === year}" data-year="${y}">${y}</button>`).join('')}</div>` : ''}
      <div class="m-total"><strong>${money(total)}</strong><span>em ${year} · ${rows.length} ${rows.length === 1 ? 'contribuição' : 'contribuições'}</span></div>
      ${rows.length ? `<div class="m-rows">${rows.map((c) => `
        <div class="m-row">
          <span class="m-row__date">${fmtDate(c.date)}</span>
          <span class="m-row__what"><strong>${esc(KIND[c.kind] || c.kind)}</strong><span>${esc(METHOD[c.method] || c.method)}</span></span>
          <span class="m-row__value">${money(c.amount_cents)}</span>
        </div>`).join('')}</div>` : `<div class="m-empty">Nenhuma contribuição registrada em ${year}.</div>`}`;
    box.querySelectorAll('[data-year]').forEach((b) => b.addEventListener('click', () => { year = +b.dataset.year; renderHistory(); }));
  }

  /* ---------- planos de leitura (montados no admin; feitos na Bíblia do site) ---------- */
  let PLANS = null;
  const planLink = (id, day) => `../biblia/?plano=${encodeURIComponent(id)}${day ? `&dia=${day}` : ''}`;
  const photoStyle = (url) => {
    const m = String(url || '').match(/#pos=(\d{1,3}(?:\.\d+)?),(\d{1,3}(?:\.\d+)?)(?:&z=(\d(?:\.\d+)?))?$/);
    if (!m) return '';
    return ` style="object-position:${+m[1]}% ${+m[2]}%;transform-origin:${+m[1]}% ${+m[2]}%;--z:${Math.min(4, Math.max(1, +(m[3] || 1)))}"`;
  };
  const planImg = (x) => `<span class="m-pl__img">${x.image_url ? `<img src="${esc(x.image_url)}" alt="" loading="lazy"${photoStyle(x.image_url)}>` : icon('m-book')}</span>`;

  async function renderReading() {
    const box = app.querySelector('[data-reading]');
    if (!box) return;
    const head = `<div class="m-card__head"><div><h2 id="t-reading">Planos de leitura</h2><p>Escolha um plano da igreja e faça um dia de cada vez: estudo e leituras da Bíblia.</p></div><a class="btn btn--gray btn--sm" href="../biblia/?aba=plano">${icon('m-book')}Abrir a Bíblia</a></div>`;
    if (!PLANS) {
      box.innerHTML = `${head}<div class="m-empty">Carregando os planos…</div>`;
      try {
        const r = await rpc('plans_list', { p_token: getSession()?.token || null });
        PLANS = r.ok ? r.plans || [] : [];
      } catch {
        box.innerHTML = `${head}<div class="m-empty">Não foi possível carregar os planos agora.</div>`;
        return;
      }
    }
    if (!PLANS.length) { box.innerHTML = `${head}<div class="m-empty">A igreja ainda não publicou planos de leitura.</div>`; return; }
    const mine = PLANS.filter((x) => x.started_at);
    const others = PLANS.filter((x) => !x.started_at);
    const short = (t) => { const v = String(t || '').replace(/\s+/g, ' ').trim(); return v.length > 110 ? `${v.slice(0, 107)}…` : v; };
    box.innerHTML = `${head}
      ${mine.length ? `<h3 class="m-sub">Meus planos</h3><div class="m-plans">${mine.map((x) => {
        const pct = x.days ? Math.round((x.done / x.days) * 100) : 0;
        return `
        <div class="m-pl">
          ${planImg(x)}
          <div class="m-pl__body">
            <strong>${esc(x.title)}</strong>
            <span>${x.finished_at ? `Concluído em ${fmtDate(x.finished_at, { day: '2-digit', month: 'short', year: 'numeric' })}` : `Dia ${x.next_day || 1} de ${x.days} · ${x.done} ${x.done === 1 ? 'concluído' : 'concluídos'}`}</span>
            <div class="m-progress__bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
          </div>
          <a class="btn ${x.finished_at ? 'btn--gray' : 'btn--white'} btn--sm" href="${esc(planLink(x.id, x.finished_at ? null : x.next_day || 1))}">${x.finished_at ? 'Ver plano' : 'Continuar'}</a>
        </div>`;
      }).join('')}</div>` : ''}
      ${others.length ? `<h3 class="m-sub">${mine.length ? 'Outros planos da igreja' : 'Planos da igreja'}</h3><div class="m-plans">${others.map((x) => `
        <div class="m-pl">
          ${planImg(x)}
          <div class="m-pl__body">
            <strong>${esc(x.title)}</strong>
            <span>${x.days} ${x.days === 1 ? 'dia' : 'dias'}${x.description ? ` · ${esc(short(x.description))}` : ''}</span>
          </div>
          <div class="m-pl__btns">
            <a class="btn btn--gray btn--sm" href="${esc(planLink(x.id))}">Ver plano</a>
            <button class="btn btn--white btn--sm" type="button" data-join="${esc(x.id)}">Começar</button>
          </div>
        </div>`).join('')}</div>` : ''}`;
    box.querySelectorAll('[data-join]').forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const r = await rpc('member_plan_join', { p_token: getSession()?.token, p_plan: btn.dataset.join, p_join: true });
        if (!r.ok) throw new Error(r.error);
        location.href = planLink(btn.dataset.join, 1);
      } catch (err) {
        btn.disabled = false;
        if (String(err.message) === 'sessao') { showLogin('Sua sessão terminou. Entre de novo.', 'ok'); return; }
        toast('Não foi possível começar o plano. Tente de novo.', true);
      }
    }));
  }

  /* ---------- marcações e anotações na Bíblia ---------- */
  function renderMarks() {
    const marks = DATA.marks || [];
    const notes = DATA.notes || [];
    const totalMarks = DATA.marks_total || marks.length;
    const totalNotes = DATA.notes_total || notes.length;
    const BIB = window.CHAMA_BIBLIA;
    const label = (u) => (BIB ? BIB.label(u) : u);
    const markLink = (u) => { const [b, c, v] = String(u).split('.'); return `../biblia/?r=${b}.${c}&vs=${v}`; };
    const noteLabel = (n) => {
      const [b, c] = String(n.chapter).split('.');
      const vs = (n.verses || []).slice().sort((x, y) => x - y);
      const range = vs.length > 1 && vs[vs.length - 1] - vs[0] === vs.length - 1 ? `${vs[0]}–${vs[vs.length - 1]}` : vs.join(', ');
      return `${BIB?.byId(b)?.name || b} ${c}:${range}`;
    };
    const parts = [];
    if (totalMarks) parts.push(`${totalMarks} ${totalMarks === 1 ? 'versículo marcado' : 'versículos marcados'}`);
    if (totalNotes) parts.push(`${totalNotes} ${totalNotes === 1 ? 'anotação' : 'anotações'}`);
    app.querySelector('[data-marks]').innerHTML = `
      <div class="m-card__head">
        <div><h2 id="t-marks">Minhas marcações e anotações</h2><p>${parts.length ? parts.join(' · ') : 'Toque num versículo na Bíblia para marcar ou anotar'}</p></div>
        <a class="btn btn--gray btn--sm" href="../biblia/?aba=anotacoes">${icon('m-book')}Abrir a Bíblia</a>
      </div>
      ${notes.length ? `<div class="m-notes">${notes.map((n) => `
        <a class="m-note" href="../biblia/?r=${esc(n.chapter)}&vs=${esc((n.verses || [])[0] || '')}&aba=anotacoes">
          <strong><span class="m-dot${n.color ? ` m-dot--${esc(n.color)}` : ''}"></span>${esc(noteLabel(n))}</strong>
          <span>${esc(n.content)}</span>
        </a>`).join('')}</div>` : ''}
      ${marks.length ? `<div class="m-marks">${marks.map((m) => `
        <a class="m-mark" href="${esc(markLink(m.usfm))}"><span class="m-dot m-dot--${esc(m.color)}"></span>${esc(label(m.usfm))}</a>`).join('')}</div>` : ''}
      ${!marks.length && !notes.length ? '<div class="m-empty">Você ainda não marcou nem anotou nenhum versículo.</div>' : ''}`;
  }

  /* ---------- meus dados ---------- */
  function renderMe() {
    const m = DATA.member;
    const wa = SETTINGS.whatsapp;
    app.querySelector('[data-me]').innerHTML = `
      <div class="m-card__head"><div><h2 id="t-me">Meus dados</h2><p>Como a igreja te encontra</p></div></div>
      <dl class="m-data">
        <div><dt>Nome</dt><dd>${esc(m.name)}</dd></div>
        <div><dt>E-mail</dt><dd>${esc(m.email)}</dd></div>
        <div><dt>Telefone</dt><dd>${esc(m.phone || '—')}</dd></div>
        <div><dt>Unidade</dt><dd>${esc(m.unit || '—')}</dd></div>
      </dl>
      ${wa ? `<a class="m-link" href="${esc(waUrl(wa, `Olá! Quero atualizar meus dados na Área do Membro (${m.email}).`))}" target="_blank" rel="noopener">${icon('m-whatsapp')}Pedir para atualizar meus dados</a>` : ''}`;
  }

  /* ---------- início ---------- */
  (async () => {
    await loadSettings();
    if (getSession()?.token) await loadDashboard();
    else showLogin();
  })();
})();
