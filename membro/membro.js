/* =========================================================
   Área do Membro · Chama Church
   Login com e-mail + código de acesso (tabela própria "members").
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
     LOGIN
     ======================================================= */
  // Etapa 1: e-mail e "Entrar". Etapa 2: código de 6 números, um em cada quadradinho.
  // Sempre começa pelo e-mail (já preenchido, se a pessoa entrou antes neste aparelho).
  function showLogin(note = '', kind = 'error', step = 'email') {
    showLoginStep(step, getSession()?.email || '', note, kind);
  }

  function showLoginStep(step, email, note = '', kind = 'error') {
    const wa = SETTINGS.whatsapp;
    const lost = wa ? `<a href="${esc(waUrl(wa, `Olá! Preciso do meu código de acesso para a Área do Membro${email ? ` (${email})` : ''}.`))}" target="_blank" rel="noopener">Não tenho ou perdi meu código</a>` : '';
    const msg = note ? `<p class="${kind === 'ok' ? 'a-ok' : 'a-error'}" role="alert">${esc(note)}</p>` : '';
    const body = step === 'email' ? `
        <p class="a-auth__sub">Entre com o e-mail que você cadastrou na igreja.</p>
        <form novalidate data-step="email">
          ${msg}
          <label class="a-field"><span>E-mail</span><input type="email" name="email" autocomplete="email" inputmode="email" placeholder="seuemail@exemplo.com" required value="${esc(email)}"></label>
          <button class="btn btn--white" type="submit">Entrar</button>
        </form>
        <div class="a-auth__links">${lost}<a href="../index.html">Voltar ao site</a></div>` : `
        <p class="a-auth__sub">Digite o código de 6 números que a igreja te enviou.</p>
        <div class="m-otp-email"><span>${esc(email)}</span><button type="button" class="a-linkbtn" data-change-email>Trocar e-mail</button></div>
        <form novalidate data-step="code">
          ${msg}
          <div class="m-otp" role="group" aria-label="Código de acesso de 6 números">
            ${Array.from({ length: 6 }, (_, i) => `<input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" size="1" ${i === 0 ? 'autocomplete="one-time-code"' : 'autocomplete="off"'} aria-label="Número ${i + 1} de 6" data-otp="${i}">`).join('')}
          </div>
          <button class="btn btn--white" type="submit">Confirmar</button>
        </form>
        <div class="a-auth__links">${lost}<a href="../index.html">Voltar ao site</a></div>`;
    app.innerHTML = `
      <div class="a-auth"><div class="a-auth__card">
        <a href="../index.html"><img class="a-auth__logo" src="${LOGO}" alt="Chama Church"></a>
        <h1>Área do Membro</h1>
        ${body}
      </div></div>`;
    const form = app.querySelector('form');

    if (step === 'email') {
      form.elements.email.focus();
      if (form.elements.email.value) form.elements.email.select();
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const value = form.elements.email.value.trim().toLowerCase();
        if (!form.reportValidity() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
          showLoginStep('email', value, 'Confira o e-mail: parece que está incompleto.');
          return;
        }
        showLoginStep('code', value);
      });
      return;
    }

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
    app.querySelector('[data-change-email]').addEventListener('click', () => showLoginStep('email', email));

    let busy = false;
    async function submit() {
      if (busy) return;
      if (code().length !== 6) { boxes[code().length].focus(); return; }
      busy = true;
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Conferindo…';
      boxes.forEach((b) => { b.disabled = true; });
      try {
        const r = await rpc('member_login', { p_email: email, p_code: code() });
        if (!r.ok) {
          const msgs = {
            invalido: 'Código incorreto. Confira e tente de novo.',
            bloqueado: 'Muitas tentativas erradas. Espere 15 minutos e tente de novo.',
            muitas_tentativas: 'Muitas tentativas erradas. Espere 15 minutos e tente de novo.',
          };
          showLoginStep('code', email, msgs[r.error] || 'Não foi possível entrar.');
          const card = app.querySelector('.m-otp');
          card?.classList.add('is-wrong');
          return;
        }
        setSession({ token: r.token, email });
        await loadDashboard();
      } catch {
        showLoginStep('code', email, 'Sem conexão com o servidor. Verifique a internet e tente de novo.');
      }
    }
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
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
    return MENU.map((it) => {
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
