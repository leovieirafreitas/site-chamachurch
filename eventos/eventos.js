/* =========================================================
   Eventos e ingressos · Chama Church (/eventos)
   - lista de eventos e página de cada evento (capa, descrição, ingressos)
   - conta de quem compra: e-mail + senha, com o e-mail confirmado por código
     (NÃO é a Área do Membro: é qualquer pessoa, de qualquer igreja)
   - pedido, pagamento por Pix (Mercado Pago) e "Meus ingressos"
   Tudo passa por funções protegidas no banco (tickets_* e ticket_*), ver supabase/eventos.sql.
   Endereços:  /eventos/            lista (com um evento só, já abre nele)
               /eventos/?e=<slug>   um evento
               #entrar #criar-conta #esqueci #codigo #ingressos #conta #pedido=<código>
   ========================================================= */
(() => {
  'use strict';

  const CFG = window.CHAMA_CONFIG || {};
  const app = document.getElementById('app');
  const toastEl = document.getElementById('toast');
  const SESS = 'chama-ingressos';            // sessão de quem compra (neste aparelho)
  const CACHE = 'chama-eventos-v1';          // o que já foi visto, para a tela aparecer na hora
  const CART = 'chama-ingressos-carrinho';   // ingressos escolhidos (some ao fechar a aba)
  const NEXT = 'chama-ingressos-depois';     // para onde ir depois de entrar
  const CODE = 'chama-ingressos-codigo';     // confirmação de e-mail em andamento
  const TZ = 'America/Manaus';

  /* ---------- utilitários ---------- */
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id) => `<svg class="i" aria-hidden="true"><use href="#${id}"/></svg>`;
  const money = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const price = (cents) => (cents > 0 ? money(cents) : 'Gratuito');
  const safeUrl = (u) => { const s = String(u || '').trim(); return /^https?:\/\//i.test(s) || /^\/[^/\\]/.test(s) ? s : ''; };
  // posição escolhida no admin para a foto ("Posicionar foto"): vai no fim do link, ex.: foto.jpg#pos=50,30&z=1.25
  // (x e y = ponto da foto que fica no lugar, em %; z = quanto aproximar). Sem isso, a foto fica centralizada.
  const photoStyle = (url) => {
    const m = String(url || '').match(/#pos=(\d{1,3}(?:\.\d+)?),(\d{1,3}(?:\.\d+)?)(?:&z=(\d(?:\.\d+)?))?$/);
    if (!m) return '';
    const x = Math.min(100, +m[1]); const y = Math.min(100, +m[2]); const z = Math.min(4, Math.max(1, +(m[3] || 1)));
    return ` style="object-position:${x}% ${y}%;transform-origin:${x}% ${y}%;--z:${z}"`;
  };
  const codeFmt = (c) => String(c || '').replace(/(.{4})(?=.)/g, '$1-');
  const onlyDigits = (v) => String(v || '').replace(/\D/g, '');
  const maskCpf = (v) => { const d = onlyDigits(v).slice(0, 11); return d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1-$2'); };
  const maskPhone = (v) => {
    let d = onlyDigits(v);
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    d = d.slice(0, 11);
    if (d.length <= 2) return d.length ? `(${d}` : '';
    if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  };
  const fmt = (iso, opts) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, ...opts }).format(new Date(iso));
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const hour = (iso) => { const [h, m] = fmt(iso, { hour: '2-digit', minute: '2-digit', hour12: false }).split(':'); return m === '00' ? `${Number(h)}h` : `${Number(h)}h${m}`; };
  // quando é o evento, por extenso, sempre na hora de Manaus
  function when(e) {
    if (e.when_text) return e.when_text;
    if (!e.starts_at) return '';
    if (e.ends_at && fmt(e.starts_at, { dateStyle: 'short' }) !== fmt(e.ends_at, { dateStyle: 'short' })) {
      const sameMonth = fmt(e.starts_at, { month: 'numeric', year: 'numeric' }) === fmt(e.ends_at, { month: 'numeric', year: 'numeric' });
      const from = fmt(e.starts_at, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'long' });
      return `${from} a ${fmt(e.ends_at, { day: 'numeric', month: 'long', year: 'numeric' })}, a partir das ${hour(e.starts_at)}`;
    }
    return `${cap(fmt(e.starts_at, { weekday: 'long' }))}, ${fmt(e.starts_at, { day: 'numeric', month: 'long', year: 'numeric' })}, às ${hour(e.starts_at)}`;
  }
  const dateTime = (iso) => `${fmt(iso, { day: '2-digit', month: '2-digit', year: 'numeric' })} às ${hour(iso)}`;

  function toast(text, isError = false) {
    toastEl.textContent = text;
    toastEl.classList.toggle('is-error', isError);
    toastEl.classList.add('is-on');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove('is-on'), 3400);
  }
  const store = (area, key) => ({
    get() { try { return JSON.parse(area.getItem(key) || 'null'); } catch { return null; } },
    set(v) { try { v == null ? area.removeItem(key) : area.setItem(key, JSON.stringify(v)); } catch { /* sem lugar para guardar */ } },
  });
  const sess = store(localStorage, SESS);
  const cartStore = store(sessionStorage, CART);
  const nextStore = store(sessionStorage, NEXT);
  const codeStore = store(sessionStorage, CODE);
  const cacheAll = store(localStorage, CACHE);
  const cacheGet = (k) => (cacheAll.get() || {})[k];
  const cacheSet = (k, v) => { const c = cacheAll.get() || {}; if (v == null) delete c[k]; else c[k] = v; cacheAll.set(c); };

  if (!CFG.supabaseUrl || !CFG.supabaseKey) {
    app.innerHTML = '<main class="ev-wrap"><div class="ev-empty"><strong>Eventos</strong>Esta página ainda não foi conectada ao banco de dados.</div></main>';
    return;
  }
  const API = `${CFG.supabaseUrl.replace(/\/$/, '')}/rest/v1`;
  async function rpc(name, body, bearer) {
    const res = await fetch(`${API}/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: CFG.supabaseKey, 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify(body || {}),
    });
    if (!res.ok) throw new Error(`rpc ${name}: ${res.status}`);
    return res.json();
  }
  // admin logado neste navegador (para ver a prévia de um evento que ainda é rascunho)
  function adminToken() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!/^sb-.+-auth-token$/.test(k)) continue;
        const s = JSON.parse(localStorage.getItem(k));
        if (s && s.access_token && (s.expires_at || 0) * 1000 > Date.now() + 5000) return s.access_token;
      }
    } catch { /* sem sessão de admin */ }
    return '';
  }
  const NET = 'Não deu para falar com o servidor. Confira a internet e tente de novo.';

  /* ---------- carrinho ---------- */
  let cart = cartStore.get() || { slug: '', items: {} };
  const cartCount = () => Object.values(cart.items).reduce((a, b) => a + b, 0);
  const saveCart = () => cartStore.set(cartCount() ? cart : null);

  /* ---------- telas ---------- */
  let seq = 0;           // muda a cada troca de tela: resposta atrasada de uma tela antiga é ignorada
  let timers = [];       // contagens e consultas da tela atual
  let onShow = null;     // o que fazer quando a aba volta a aparecer
  const every = (ms, fn) => { const t = setInterval(fn, ms); timers.push(t); return t; };
  function clearLive() { timers.forEach(clearInterval); timers = []; onShow = null; }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && onShow) onShow(); });

  function route() {
    let h = location.hash.replace(/^#/, '');
    try { h = decodeURIComponent(h); } catch { /* fica como veio */ }
    if (h.startsWith('pedido=')) return { v: 'pedido', code: h.slice(7).toUpperCase().replace(/[^A-Z0-9]/g, '') };
    if (['entrar', 'criar-conta', 'esqueci', 'codigo', 'ingressos', 'conta'].includes(h)) return { v: h };
    return { v: 'evento', slug: (new URLSearchParams(location.search).get('e') || '').toLowerCase() };
  }
  const go = (hash) => { if (location.hash.replace(/^#/, '') === hash) render(); else location.hash = hash; };

  function shell(inner, { narrow = false } = {}) {
    const s = sess.get();
    return `<header class="ev-top"><div class="ev-top__in">
      <a class="ev-top__logo" href="../" aria-label="Chama Church, início"><img src="../assets/img/logo-branco.png" alt="Chama Church" width="900" height="300"></a>
      <a class="ev-top__name" href="./">Eventos</a>
      <div class="ev-top__actions">${s
        ? `<a class="btn btn--gray" href="#ingressos">${icon('e-ticket')}Meus ingressos</a><a class="btn btn--gray" href="#conta" aria-label="Minha conta" title="Minha conta">${icon('e-user')}</a>`
        : `<a class="btn btn--gray" href="#entrar">${icon('e-user')}Entrar</a>`}</div>
    </div></header><main class="ev-wrap${narrow ? ' ev-wrap--narrow' : ''}">${inner}</main>`;
  }
  const skeleton = () => shell('<div class="ev-sk" style="height:38px;width:60%;margin-bottom:18px"></div><div class="ev-sk" style="aspect-ratio:16/9;max-height:420px"></div><div class="ev-sk" style="height:120px;margin-top:18px"></div>');
  const failed = (text = NET) => shell(`<div class="ev-empty"><strong>Não deu para carregar</strong>${esc(text)}<br><br><button class="btn btn--white" type="button" data-retry>Tentar de novo</button></div>`);

  function render() {
    seq++;
    clearLive();
    window.scrollTo(0, 0);
    const r = route();
    if (r.v === 'evento') return viewEvents(r.slug);
    if (r.v === 'entrar') return viewLogin();
    if (r.v === 'criar-conta') return viewSignup();
    if (r.v === 'esqueci') return viewForgot();
    if (r.v === 'codigo') return viewCode();
    if (r.v === 'ingressos') return viewMine();
    if (r.v === 'conta') return viewAccount();
    if (r.v === 'pedido') return viewOrder(r.code);
  }
  window.addEventListener('hashchange', render);
  app.addEventListener('click', (e) => { if (e.target.closest('[data-retry]')) render(); });

  /* =======================================================
     LISTA DE EVENTOS
     ======================================================= */
  async function viewEvents(slug) {
    if (slug) return viewEvent(slug);
    const my = seq;
    document.title = 'Eventos · Chama Church';
    let list = cacheGet('list');
    if (list && list.length === 1) return openOnly(list[0].slug);
    app.innerHTML = list ? drawList(list) : skeleton();
    try {
      list = await rpc('tickets_events');
    } catch {
      if (my === seq && !cacheGet('list')) app.innerHTML = failed();
      return;
    }
    cacheSet('list', list);
    if (my !== seq) return;
    if (list.length === 1) return openOnly(list[0].slug);
    app.innerHTML = drawList(list);
  }
  // com um evento só, /eventos já abre nele
  function openOnly(slug) {
    history.replaceState(null, '', `?e=${encodeURIComponent(slug)}`);
    viewEvent(slug, true);
  }
  const SALES = { em_breve: 'Em breve', encerrado: 'Vendas encerradas', fechado: 'Vendas fechadas', rascunho: 'Rascunho' };
  function drawList(list) {
    if (!list.length) {
      return shell('<h1 class="ev-h1">Eventos</h1><div class="ev-empty" style="margin-top:24px"><strong>Nenhum evento com ingressos agora</strong>Quando abrir um novo evento, ele aparece aqui.</div>');
    }
    return shell(`<h1 class="ev-h1">Eventos</h1><p class="ev-sub">Escolha um evento para ver os detalhes e garantir o seu ingresso.</p>
      <div class="ev-list">${list.map((e) => {
        const cover = safeUrl(e.cover_url);
        const w = when(e);
        return `<a class="ev-card" href="?e=${encodeURIComponent(e.slug)}">
          <div class="ev-card__cover">${cover ? `<img src="${esc(cover)}" alt="" loading="lazy"${photoStyle(cover)}>` : ''}</div>
          <div class="ev-card__body">
            <h2>${esc(e.title)}</h2>
            ${w ? `<p class="ev-muted">${esc(w)}</p>` : ''}
            ${e.venue ? `<p class="ev-muted">${esc(e.venue)}</p>` : ''}
            <div class="ev-card__foot">
              <span class="ev-card__price">${e.from_cents == null ? '' : e.from_cents > 0 ? `A partir de ${money(e.from_cents)}` : 'Gratuito'}</span>
              ${e.sales === 'aberto' ? `<span class="btn btn--sm btn--white">Ver ingressos</span>` : `<span class="ev-badge">${esc(SALES[e.sales] || '')}</span>`}
            </div>
          </div></a>`;
      }).join('')}</div>`);
  }

  /* =======================================================
     UM EVENTO
     ======================================================= */
  let current = null;       // o evento na tela: { event, types }
  let autoBuy = false;      // acabou de entrar com ingressos escolhidos: conclui a compra sozinho
  let boxMsg = '';          // aviso dentro da caixa de ingressos

  async function viewEvent(slug, only = false) {
    const my = seq;
    const list = cacheGet('list');
    only = only || !!(list && list.length === 1 && list[0].slug === slug);
    let data = cacheGet(`ev:${slug}`);
    if (data) drawEvent(data, only); else app.innerHTML = skeleton();
    let fresh;
    try {
      fresh = await rpc('tickets_event', { p_slug: slug });
      if (!fresh.ok && adminToken()) fresh = await rpc('tickets_event', { p_slug: slug }, adminToken());
    } catch {
      if (my === seq && !data) app.innerHTML = failed();
      return;
    }
    if (my !== seq) return;
    if (!fresh.ok) {
      cacheSet(`ev:${slug}`, null);
      current = null;
      app.innerHTML = shell(`<div class="ev-empty"><strong>Evento não encontrado</strong>Esse endereço não existe mais ou o evento saiu do ar.<br><br><a class="btn btn--white" href="./">Ver os eventos</a></div>`);
      return;
    }
    if (fresh.event.sales !== 'rascunho') cacheSet(`ev:${slug}`, fresh);
    data = fresh;
    drawEvent(data, only);
    if (autoBuy) { autoBuy = false; if (cartCount() && cart.slug === slug) buy(); }
  }

  function linkify(text) {
    return esc(text).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  }
  function drawEvent(data, only) {
    current = data;
    const e = data.event;
    document.title = `${e.title} · Chama Church`;
    // o que estava escolhido continua, ajustado ao que ainda existe
    if (cart.slug !== e.slug) cart = { slug: e.slug, items: {} };
    for (const id of Object.keys(cart.items)) {
      const t = data.types.find((x) => x.id === id);
      const max = t && !t.sold_out && e.sales === 'aberto' ? t.max : 0;
      if (cart.items[id] > max) cart.items[id] = max;
      if (!cart.items[id]) delete cart.items[id];
    }
    saveCart();
    const cover = safeUrl(e.cover_url);
    const w = when(e);
    const maps = safeUrl(e.maps_url);
    const open = e.sales === 'aberto' || e.sales === 'rascunho';
    const allOut = open && data.types.length > 0 && data.types.every((t) => t.sold_out);
    const state = e.sales === 'em_breve' ? `As vendas abrem em ${e.sales_start ? dateTime(e.sales_start) : 'breve'}.`
      : e.sales === 'encerrado' ? 'As vendas deste evento estão encerradas.'
      : e.sales === 'fechado' ? 'As vendas deste evento estão fechadas.'
      : allOut ? 'Os ingressos deste evento estão esgotados.' : '';
    const types = data.types.map((t) => {
      const off = t.sold_out || !open;
      return `<div class="ev-type${off ? ' is-off' : ''}">
        <div class="ev-type__info">
          <div class="ev-type__name">${esc(t.name)}</div>
          ${t.description ? `<div class="ev-type__desc">${esc(t.description)}</div>` : ''}
          <div class="ev-type__price">${price(t.price_cents)}${t.few && !off ? '<span class="ev-type__few">Últimos ingressos</span>' : ''}</div>
        </div>
        ${t.sold_out ? '<span class="ev-badge">Esgotado</span>' : open ? `<div class="ev-step" data-type="${esc(t.id)}" data-max="${t.max}" data-price="${t.price_cents}">
          <button type="button" data-step="-1" aria-label="Tirar um: ${esc(t.name)}">−</button>
          <output aria-live="polite">${cart.items[t.id] || 0}</output>
          <button type="button" data-step="1" aria-label="Colocar mais um: ${esc(t.name)}">+</button>
        </div>` : ''}
      </div>`;
    }).join('');
    app.innerHTML = shell(`
      ${only ? '' : `<a class="ev-back" href="./">${icon('e-back')}Eventos</a>`}
      ${e.sales === 'rascunho' ? '<div class="ev-msg" style="margin-bottom:18px"><strong>Prévia.</strong> Este evento ainda é um rascunho: só você, que está logado no admin, consegue ver. Para publicar, ligue “Publicado” no admin.</div>' : ''}
      <div class="ev-event">
        <div>
          <div class="ev-cover">${cover ? `<img src="${esc(cover)}" alt="Capa do evento ${esc(e.title)}"${photoStyle(cover)}>` : ''}</div>
          <div class="ev-event__head">
            <h1 class="ev-h1">${esc(e.title)}</h1>
            ${e.summary ? `<p class="ev-sub">${esc(e.summary)}</p>` : ''}
            <div class="ev-meta">
              ${w ? `<div class="ev-meta__row"><svg aria-hidden="true"><use href="#e-calendar"/></svg><div>${esc(w)}</div></div>` : ''}
              ${e.venue || e.address ? `<div class="ev-meta__row"><svg aria-hidden="true"><use href="#e-pin"/></svg><div>${esc(e.venue || e.address)}${e.venue && e.address ? `<small>${esc(e.address)}</small>` : ''}${maps ? `<small><a class="ev-link" href="${esc(maps)}" target="_blank" rel="noopener">Ver no mapa</a></small>` : ''}</div></div>` : ''}
            </div>
          </div>
          ${e.description ? `<div class="ev-desc"><h2>Sobre o evento</h2>${e.description.split(/\n\s*\n/).map((p) => `<p>${linkify(p.trim()).replace(/\n/g, '<br>')}</p>`).join('')}</div>` : ''}
        </div>
        <aside class="ev-box" id="ingressos-do-evento" aria-label="Ingressos">
          <h2>Ingressos</h2>
          ${state ? `<p class="ev-muted">${esc(state)}</p>` : ''}
          ${data.types.length ? `<div class="ev-types">${types}</div>` : '<p class="ev-muted" style="margin-top:8px">Os ingressos deste evento ainda não foram abertos.</p>'}
          ${open && data.types.length && !allOut ? `<div class="ev-total"><span class="ev-muted">Total</span><strong data-total>${money(0)}</strong></div>
            <div data-box-msg></div>
            <button class="btn btn--white" type="button" data-buy disabled>Escolha os ingressos</button>
            <p class="ev-box__note">Pagamento por Pix. Os ingressos chegam por e-mail, com QR code.</p>` : ''}
        </aside>
      </div>
      <div class="ev-bar" data-bar><div class="ev-bar__sum"><small data-bar-n></small><strong data-bar-total></strong></div><button class="btn btn--white" type="button" data-buy>Continuar</button></div>`);
    refreshTotals();
  }
  function refreshTotals() {
    if (!current) return;
    const n = cartCount();
    const total = current.types.reduce((a, t) => a + (cart.items[t.id] || 0) * t.price_cents, 0);
    app.querySelectorAll('.ev-step').forEach((s) => {
      const q = cart.items[s.dataset.type] || 0;
      s.querySelector('output').textContent = q;
      s.querySelector('[data-step="-1"]').disabled = q <= 0;
      s.querySelector('[data-step="1"]').disabled = q >= Number(s.dataset.max);
    });
    const t = app.querySelector('[data-total]');
    if (t) t.textContent = money(total);
    const label = !n ? 'Escolha os ingressos' : total > 0 ? `Comprar · ${money(total)}` : 'Garantir ingresso';
    app.querySelectorAll('.ev-box [data-buy]').forEach((b) => { b.disabled = !n; b.textContent = label; });
    const bar = app.querySelector('[data-bar]');
    if (bar) {
      bar.classList.toggle('is-on', n > 0);
      bar.querySelector('[data-bar-n]').textContent = `${n} ${n === 1 ? 'ingresso' : 'ingressos'}`;
      bar.querySelector('[data-bar-total]').textContent = total > 0 ? money(total) : 'Gratuito';
    }
    const m = app.querySelector('[data-box-msg]');
    if (m) m.innerHTML = boxMsg ? `<div class="ev-msg ev-msg--error">${esc(boxMsg)}</div>` : '';
  }
  app.addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]');
    if (b && current) {
      const s = b.closest('.ev-step');
      const id = s.dataset.type;
      const q = Math.max(0, Math.min(Number(s.dataset.max), (cart.items[id] || 0) + Number(b.dataset.step)));
      if (q) cart.items[id] = q; else delete cart.items[id];
      cart.slug = current.event.slug;
      boxMsg = '';
      saveCart();
      refreshTotals();
      return;
    }
    if (e.target.closest('[data-buy]')) buy();
  });

  const BUY_ERR = {
    evento: 'Este evento não está mais disponível.',
    em_breve: 'As vendas deste evento ainda não abriram.',
    encerrado: 'As vendas deste evento já foram encerradas.',
    fechado: 'As vendas deste evento estão fechadas.',
    itens: 'Escolha pelo menos um ingresso.',
    muitos_pedidos: 'Você fez muitos pedidos em pouco tempo. Espere um pouco e tente de novo.',
    indisponivel: 'Um dos ingressos escolhidos saiu de venda. Confira e escolha de novo.',
    limite_pedido: 'Dá para levar até 50 ingressos por pedido. Para mais, faça outro pedido depois.',
  };
  async function buy() {
    if (!current || !cartCount()) return;
    saveCart();
    if (current.event.sales === 'rascunho') {
      boxMsg = 'Este evento ainda é um rascunho. Ligue “Publicado” no admin para começar a vender.';
      return refreshTotals();
    }
    const s = sess.get();
    if (!s) { nextStore.set('comprar'); return go('entrar'); }
    const my = seq;
    const btns = [...app.querySelectorAll('[data-buy]')];
    btns.forEach((b) => { b.disabled = true; b.textContent = 'Reservando…'; });
    let r;
    try {
      r = await rpc('ticket_order_create', { p_token: s.token, p_event: current.event.id,
        p_items: Object.entries(cart.items).map(([type, qty]) => ({ type, qty })) });
    } catch {
      if (my === seq) { boxMsg = NET; refreshTotals(); }
      return;
    }
    if (my !== seq) return;
    if (r.ok) {
      cart = { slug: '', items: {} };
      saveCart();
      cacheSet('me', null);
      orders[r.code] = r.order;
      return go(`pedido=${r.code}`);
    }
    if (r.error === 'sessao') { sess.set(null); nextStore.set('comprar'); return go('entrar'); }
    if (r.error === 'cpf') { nextStore.set('comprar'); toast('Confira o seu CPF para continuar.', true); return go('conta'); }
    const t = current.types.find((x) => x.id === r.type);
    boxMsg = r.error === 'esgotado' ? (r.left > 0 ? `Só ${r.left === 1 ? 'resta 1 ingresso' : `restam ${r.left} ingressos`} de “${t ? t.name : 'um dos tipos'}”. Ajuste a quantidade.` : `“${t ? t.name : 'Um dos ingressos'}” acabou de esgotar.`)
      : r.error === 'limite' ? `Dá para levar até ${r.max} de “${t ? t.name : 'cada ingresso'}” por pedido.`
      : BUY_ERR[r.error] || 'Não deu para fazer o pedido. Tente de novo.';
    refreshTotals();
    viewEvent(current.event.slug, !app.querySelector('.ev-back'));   // mostra o que sobrou de verdade
  }

  /* =======================================================
     CONTA: entrar, criar, confirmar o e-mail, esqueci a senha
     ======================================================= */
  const AUTH_ERR = {
    invalido: 'E-mail ou senha incorretos.',
    inativo: 'Esta conta está desativada. Fale com a igreja.',
    bloqueado: 'Muitas tentativas. Espere 15 minutos e tente de novo.',
    muitas_tentativas: 'Muitas tentativas a partir desta rede. Espere 15 minutos e tente de novo.',
    muitos_pedidos: 'Muitos pedidos de código. Tente de novo mais tarde.',
    envio: 'Não deu para enviar o e-mail agora. Tente de novo em instantes.',
    email: 'Confira o e-mail: parece que está incompleto.',
    nome: 'Escreva o seu nome completo (nome e sobrenome).',
    cpf: 'Esse CPF não é válido. Confira os números.',
    telefone: 'Confira o WhatsApp, com o DDD.',
    senha: 'A senha precisa ter pelo menos 8 letras ou números.',
    ja_existe: 'Este e-mail já tem conta. Entre com a sua senha.',
    atual: 'A senha atual não confere.',
    sessao: 'A sua sessão venceu. Entre de novo.',
  };
  const authErr = (code) => AUTH_ERR[code] || 'Não deu certo. Tente de novo.';
  const msgBox = (text, ok = false) => (text ? `<div class="ev-msg ${ok ? 'ev-msg--ok' : 'ev-msg--error'}" role="alert">${esc(text)}</div>` : '');
  let lastEmail = (sess.get() || {}).email || '';

  function afterLogin(r) {
    sess.set({ token: r.token, name: r.name, email: r.email });
    lastEmail = r.email;
    codeStore.set(null);
    const next = nextStore.get();
    nextStore.set(null);
    if (next === 'comprar' && cartCount()) { autoBuy = true; return go(''); }
    if (typeof next === 'string' && next.startsWith('pedido=')) return go(next);
    go(next === 'conta' ? 'conta' : cartCount() ? '' : 'ingressos');
  }
  // formulário: trava o botão enquanto envia e mostra o erro em cima
  function bindForm(form, fn) {
    const btn = form.querySelector('[type="submit"]');
    const label = btn.textContent;
    const box = form.querySelector('[data-msg]');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = 'Aguarde…';
      box.innerHTML = '';
      let err = '';
      try { err = (await fn(Object.fromEntries(new FormData(form)))) || ''; } catch { err = NET; }
      if (!form.isConnected) return;
      btn.disabled = false;
      btn.textContent = label;
      if (err) { box.innerHTML = msgBox(err); box.scrollIntoView({ block: 'nearest' }); }
    });
    form.querySelectorAll('[data-show]').forEach((b) => b.addEventListener('click', () => {
      const i = b.parentElement.querySelector('input');
      i.type = i.type === 'password' ? 'text' : 'password';
      b.textContent = i.type === 'password' ? 'Mostrar' : 'Esconder';
    }));
    form.querySelectorAll('[data-mask="cpf"]').forEach((i) => i.addEventListener('input', () => { i.value = maskCpf(i.value); }));
    form.querySelectorAll('[data-mask="phone"]').forEach((i) => i.addEventListener('input', () => { i.value = maskPhone(i.value); }));
  }
  const passField = (name, label, auto, hint = '') => `<label class="ev-field"><span>${label}</span><div class="ev-pass"><input type="password" name="${name}" autocomplete="${auto}" required minlength="8" maxlength="72"><button type="button" data-show>Mostrar</button></div>${hint ? `<small>${hint}</small>` : ''}</label>`;

  function viewLogin() {
    if (sess.get()) return afterLogin(sess.get());
    document.title = 'Entrar · Eventos · Chama Church';
    app.innerHTML = shell(`<div class="ev-auth">
      <h1>Entrar</h1>
      <p class="ev-auth__sub">${cartCount() ? 'Entre ou crie a sua conta para concluir a compra.' : 'Entre para ver os seus ingressos.'}</p>
      <form class="ev-form" novalidate>
        <div data-msg></div>
        <label class="ev-field"><span>E-mail</span><input type="email" name="email" autocomplete="email" inputmode="email" required value="${esc(lastEmail)}"></label>
        ${passField('password', 'Senha', 'current-password')}
        <button class="btn btn--white" type="submit">Entrar</button>
      </form>
      <div class="ev-auth__links"><a class="ev-link" href="#criar-conta">Criar conta</a><a class="ev-link" href="#esqueci">Esqueci a senha</a></div>
    </div>`, { narrow: true });
    const form = app.querySelector('form');
    bindForm(form, async (f) => {
      lastEmail = f.email.trim();
      if (!lastEmail || !f.password) return 'Preencha o e-mail e a senha.';
      const r = await rpc('ticket_login', { p_email: lastEmail, p_password: f.password });
      if (r.ok) { afterLogin(r); return ''; }
      if (r.error === 'confirmar') {
        const e = r.envio || {};
        if (!e.ok && e.error !== 'aguarde') return authErr(e.error);
        codeStore.set({ email: lastEmail.toLowerCase(), purpose: 'confirmar', until: Date.now() + (e.wait || 60) * 1000, note: 'Falta confirmar o seu e-mail. Enviamos um código para ele.' });
        go('codigo');
        return '';
      }
      return authErr(r.error);
    });
    form.elements[lastEmail ? 'password' : 'email'].focus();
  }

  function viewSignup() {
    if (sess.get()) return afterLogin(sess.get());
    document.title = 'Criar conta · Eventos · Chama Church';
    app.innerHTML = shell(`<div class="ev-auth">
      <h1>Criar conta</h1>
      <p class="ev-auth__sub">É rápido. Com a conta você compra e guarda os seus ingressos.</p>
      <form class="ev-form" novalidate>
        <div data-msg></div>
        <label class="ev-field"><span>Nome completo</span><input type="text" name="name" autocomplete="name" required maxlength="120"></label>
        <label class="ev-field"><span>E-mail</span><input type="email" name="email" autocomplete="email" inputmode="email" required value="${esc(lastEmail)}"><small>Os ingressos chegam neste e-mail.</small></label>
        <div class="ev-two">
          <label class="ev-field"><span>CPF</span><input type="text" name="cpf" inputmode="numeric" autocomplete="off" data-mask="cpf" placeholder="000.000.000-00" required></label>
          <label class="ev-field"><span>WhatsApp</span><input type="text" name="phone" inputmode="tel" autocomplete="tel-national" data-mask="phone" placeholder="(92) 90000-0000" required></label>
        </div>
        <small class="ev-muted" style="margin-top:-8px">O CPF é pedido pelo Mercado Pago para gerar o Pix.</small>
        ${passField('password', 'Crie uma senha', 'new-password', 'Pelo menos 8 letras ou números.')}
        <button class="btn btn--white" type="submit">Criar conta</button>
      </form>
      <div class="ev-auth__links"><span class="ev-muted">Já tem conta?</span><a class="ev-link" href="#entrar">Entrar</a></div>
    </div>`, { narrow: true });
    const form = app.querySelector('form');
    bindForm(form, async (f) => {
      lastEmail = f.email.trim();
      const r = await rpc('ticket_signup', { p: { name: f.name, email: lastEmail, cpf: f.cpf, phone: f.phone, password: f.password } });
      if (r.ok || r.error === 'aguarde') {
        codeStore.set({ email: lastEmail.toLowerCase(), purpose: 'confirmar', until: Date.now() + (r.wait || 60) * 1000,
          note: r.ok ? '' : 'Já enviamos um código há pouco. Use o último que chegou.' });
        go('codigo');
        return '';
      }
      const field = { email: 'email', nome: 'name', cpf: 'cpf', telefone: 'phone', senha: 'password', ja_existe: 'email' }[r.error];
      form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
      if (field) { form.elements[field].setAttribute('aria-invalid', 'true'); form.elements[field].focus(); }
      return authErr(r.error);
    });
    form.elements.name.focus();
  }

  function viewForgot() {
    document.title = 'Esqueci a senha · Eventos · Chama Church';
    app.innerHTML = shell(`<div class="ev-auth">
      <h1>Esqueci a senha</h1>
      <p class="ev-auth__sub">Escreva o seu e-mail. Enviamos um código para você criar uma senha nova.</p>
      <form class="ev-form" novalidate>
        <div data-msg></div>
        <label class="ev-field"><span>E-mail</span><input type="email" name="email" autocomplete="email" inputmode="email" required value="${esc(lastEmail)}"></label>
        <button class="btn btn--white" type="submit">Enviar código</button>
      </form>
      <div class="ev-auth__links"><a class="ev-link" href="#entrar">Voltar para entrar</a></div>
    </div>`, { narrow: true });
    const form = app.querySelector('form');
    bindForm(form, async (f) => {
      lastEmail = f.email.trim();
      const r = await rpc('ticket_password_request', { p_email: lastEmail });
      if (r.ok || r.error === 'aguarde') {
        codeStore.set({ email: lastEmail.toLowerCase(), purpose: 'senha', until: Date.now() + (r.wait || 60) * 1000,
          note: r.ok ? '' : 'Já enviamos um código há pouco. Use o último que chegou.' });
        go('codigo');
        return '';
      }
      return authErr(r.error);
    });
    form.elements.email.focus();
  }

  // os 6 quadradinhos do código
  function bindOtp(root, onDone) {
    const ins = [...root.querySelectorAll('input')];
    const value = () => ins.map((i) => i.value).join('');
    const fill = (digits, from) => {
      digits.slice(0, 6 - from).split('').forEach((c, k) => { ins[from + k].value = c; });
      ins[Math.min(from + digits.length, 5)].focus();
      if (value().length === 6) onDone(value());
    };
    ins.forEach((inp, i) => {
      inp.addEventListener('input', () => {
        const d = onlyDigits(inp.value);
        if (d.length > 1) { inp.value = ''; return fill(d, i); }
        inp.value = d;
        if (d && ins[i + 1]) ins[i + 1].focus();
        if (value().length === 6) onDone(value());
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !inp.value && ins[i - 1]) { ins[i - 1].value = ''; ins[i - 1].focus(); e.preventDefault(); }
      });
      inp.addEventListener('paste', (e) => { e.preventDefault(); fill(onlyDigits(e.clipboardData.getData('text')), i); });
      inp.addEventListener('focus', () => inp.select());
    });
    return {
      value,
      wrong() { root.classList.add('is-wrong'); setTimeout(() => root.classList.remove('is-wrong'), 500); ins.forEach((i) => { i.value = ''; }); ins[0].focus(); },
      focus() { ins[0].focus(); },
    };
  }
  const CODE_ERR = {
    invalido: 'Código incorreto. Confira e tente de novo.',
    expirado: 'Esse código venceu. Peça outro.',
    bloqueado: 'Muitos códigos errados. Espere 15 minutos e peça outro.',
    muitas_tentativas: 'Muitas tentativas a partir desta rede. Espere 15 minutos.',
    senha: 'A senha precisa ter pelo menos 8 letras ou números.',
  };
  function viewCode() {
    const st = codeStore.get();
    if (!st) return go('entrar');
    const my = seq;
    const reset = st.purpose === 'senha';
    document.title = `${reset ? 'Nova senha' : 'Confirmar e-mail'} · Eventos · Chama Church`;
    app.innerHTML = shell(`<div class="ev-auth">
      <h1>${reset ? 'Criar nova senha' : 'Confirme o seu e-mail'}</h1>
      <p class="ev-auth__sub">Enviamos um código de 6 números para:</p>
      <div class="ev-otp-email"><span>${esc(st.email)}</span><a class="ev-link" href="#${reset ? 'esqueci' : 'criar-conta'}">Trocar</a></div>
      <form class="ev-form" novalidate>
        <div data-msg>${st.note ? `<div class="ev-msg">${esc(st.note)}</div>` : ''}</div>
        <div class="ev-field"><span id="otp-label">Código</span>
          <div class="ev-otp" role="group" aria-labelledby="otp-label">${Array.from({ length: 6 }, (_, i) => `<input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="6" aria-label="Número ${i + 1} de 6"${i === 0 ? ' autocomplete="one-time-code"' : ' autocomplete="off"'}>`).join('')}</div>
          <small>Não chegou? Olhe também a caixa de spam.</small>
        </div>
        ${reset ? passField('password', 'Nova senha', 'new-password', 'Pelo menos 8 letras ou números.') : ''}
        <button class="btn btn--white" type="submit">${reset ? 'Salvar nova senha' : 'Confirmar'}</button>
      </form>
      <div class="ev-auth__links"><button class="ev-link" type="button" data-resend></button><a class="ev-link" href="#entrar">Voltar para entrar</a></div>
    </div>`, { narrow: true });
    const form = app.querySelector('form');
    const box = form.querySelector('[data-msg]');
    let busy = false;
    const otp = bindOtp(form.querySelector('.ev-otp'), () => { if (!reset) form.requestSubmit(); else form.elements.password.focus(); });
    bindForm(form, async (f) => {
      if (busy) return '';
      const code = otp.value();
      if (code.length !== 6) { otp.focus(); return 'Escreva os 6 números do código.'; }
      if (reset && String(f.password || '').length < 8) return CODE_ERR.senha;
      busy = true;
      let r;
      try {
        r = reset ? await rpc('ticket_password_reset', { p_email: st.email, p_code: code, p_password: f.password })
          : await rpc('ticket_confirm', { p_email: st.email, p_code: code });
      } finally { busy = false; }
      if (r.ok) { toast(reset ? 'Senha nova salva.' : 'E-mail confirmado.'); afterLogin(r); return ''; }
      if (r.error !== 'senha') otp.wrong();
      return CODE_ERR[r.error] || authErr(r.error);
    });
    // reenviar, com contagem
    const rb = app.querySelector('[data-resend]');
    const tick = () => {
      const left = Math.ceil(((codeStore.get() || st).until - Date.now()) / 1000);
      rb.disabled = left > 0;
      rb.textContent = left > 0 ? `Reenviar código em ${left}s` : 'Reenviar código';
    };
    tick();
    every(500, tick);
    rb.addEventListener('click', async () => {
      rb.disabled = true;
      let r;
      try {
        r = await rpc(reset ? 'ticket_password_request' : 'ticket_resend', { p_email: st.email });
      } catch { r = { ok: false, error: 'rede' }; }
      if (my !== seq) return;
      if (r.ok || r.error === 'aguarde') {
        codeStore.set({ ...st, note: '', until: Date.now() + (r.wait || 60) * 1000 });
        box.innerHTML = r.ok ? msgBox('Enviamos um código novo. O anterior não vale mais.', true) : msgBox('Espere um pouco para pedir outro código.');
      } else {
        box.innerHTML = msgBox(r.error === 'rede' ? NET : authErr(r.error));
      }
      tick();
    });
    otp.focus();
  }

  /* =======================================================
     PEDIDO E PIX
     ======================================================= */
  const orders = {};   // pedidos já vistos nesta visita, pelo código
  function qrSvg(text) {
    if (!window.qrcode) return '';
    try {
      const q = window.qrcode(0, 'M');
      q.addData(text);
      q.make();
      return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    } catch { return ''; }
  }
  function download(b64, name) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function downloadOrder(code, btn) {
    const s = sess.get();
    if (!s || btn.disabled) return;
    const label = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Preparando o PDF…';
    try {
      const r = await rpc('ticket_order_pdf', { p_token: s.token, p_code: code });
      if (r.ok) download(r.pdf, r.filename); else toast('Não deu para montar o PDF agora. Tente de novo.', true);
    } catch { toast(NET, true); }
    btn.disabled = false;
    btn.innerHTML = label;
  }
  app.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pdf]');
    if (b) downloadOrder(b.dataset.pdf, b);
  });

  /* ---------- cartão de crédito: formulário do Mercado Pago ----------
     O número do cartão é digitado no formulário do próprio Mercado Pago e vai direto para ele: o site e o
     banco de dados da igreja só recebem um código de uso único, que serve para uma cobrança. */
  let mpLoading = null;
  function loadMp() {
    if (window.MercadoPago) return Promise.resolve();
    if (!mpLoading) {
      mpLoading = new Promise((ok, no) => {
        const el = document.createElement('script');
        el.src = 'https://sdk.mercadopago.com/js/v2';
        el.onload = () => (window.MercadoPago ? ok() : no(new Error('sdk')));
        el.onerror = () => no(new Error('sdk'));
        document.head.appendChild(el);
      }).catch((e) => { mpLoading = null; throw e; });
    }
    return mpLoading;
  }
  // Tabela de parcelas do Mercado Pago para um valor: em quantas vezes dá para dividir e quanto fica cada parcela.
  // A página lê direto do Mercado Pago, com a chave pública (a mesma tabela que o formulário dele usa), para a
  // pessoa escolher as parcelas antes de digitar o cartão. Sem resposta, vale a escolha do próprio formulário.
  const planCache = {};
  function loadPlans(key, cents) {
    const k = `${key}:${cents}`;
    if (planCache[k]) return planCache[k];
    const entry = planCache[k] = { list: undefined, wait: null };
    const read = async (brand) => {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), 5000);
      try {
        const r = await fetch(`https://api.mercadopago.com/v1/payment_methods/installments?public_key=${encodeURIComponent(key)}&amount=${(cents / 100).toFixed(2)}&payment_method_id=${brand}`,
          { headers: { accept: 'application/json' }, signal: stop.signal });
        if (!r.ok) return 'outra';                       // essa bandeira não respondeu: tenta a seguinte
        const j = await r.json();
        const costs = Array.isArray(j) && j[0] && Array.isArray(j[0].payer_costs) ? j[0].payer_costs : [];
        const list = [];
        costs.forEach((c) => {
          const p = { n: Number(c.installments), each: Math.round(Number(c.installment_amount) * 100), total: Math.round(Number(c.total_amount) * 100) };
          if (Number.isInteger(p.n) && p.n >= 1 && p.n <= 12 && p.each > 0 && p.total >= cents && !list.some((x) => x.n === p.n)) list.push(p);
        });
        list.sort((a, b) => a.n - b.n);
        return list.length && list[0].n === 1 && list[0].total === cents ? list : 'outra';
      } catch { return null; } finally { clearTimeout(timer); }
    };
    entry.wait = (async () => {
      let list = await read('master');
      if (list === 'outra') list = await read('visa');
      return Array.isArray(list) ? list : null;
    })().then((list) => { entry.list = list; return list; });   // falhou: vale até recarregar a página (tentar de novo
    return entry;                                                // no meio derrubaria o formulário já preenchido)
  }
  const planText = (p, cents) => (p.n === 1 ? `1x de ${money(p.total)} (à vista)`
    : p.total > cents ? `${p.n}x de ${money(p.each)} (total ${money(p.total)})` : `${p.n}x de ${money(p.each)} sem juros`);
  const CARD_DATA = 'Confira o número, a validade e o código de segurança do cartão e tente de novo.';
  const CARD_LIMIT = 'O cartão não tem limite para esta compra. Use outro cartão ou pague com Pix.';
  const CARD_NO = {
    bad_filled_card_data: CARD_DATA,
    invalid_card_token: CARD_DATA,
    rejected_by_issuer: 'O banco do cartão não autorizou a compra. Fale com o banco ou use outro cartão.',
    required_call_for_authorize: 'O banco do cartão pede que você autorize esta compra com ele. Ligue para o banco ou use outro cartão.',
    insufficient_amount: CARD_LIMIT,
    card_insufficient_amount: CARD_LIMIT,
    amount_limit_exceeded: CARD_LIMIT,
    high_risk: 'O pagamento não passou na análise de segurança. Use outro cartão ou pague com Pix.',
    max_attempts_exceeded: 'Foram muitas tentativas com este cartão. Use outro cartão ou pague com Pix.',
    card_disabled: 'Este cartão está bloqueado. Fale com o banco ou use outro cartão.',
    invalid_installments: 'Este cartão não aceita esse número de parcelas. Escolha outro número de parcelas.',
    processing_error: 'Não deu para processar o cartão agora. Tente de novo em instantes.',
  };
  const cardNo = (d) => `${CARD_NO[d] || 'O cartão não foi aprovado. Confira os dados ou use outro cartão.'} Nada foi cobrado.`;
  // cobrança no cartão que ainda não tem resposta: a pessoa espera, não paga de novo
  const cardBusy = (o) => o.status === 'aguardando' && (o.card_state === 'analise' || (o.card_state === 'incerto' && o.card_wait > 0));

  async function viewOrder(code) {
    const my = seq;
    const s = sess.get();
    if (!s) { nextStore.set(`pedido=${code}`); return go('entrar'); }
    document.title = 'Pedido · Eventos · Chama Church';
    let o = orders[code];
    let offset = 0;        // diferença entre o relógio do servidor e o deste aparelho
    let pixError = '';
    let asking = false;
    let again = false;
    let shown = null;
    let way = '';          // como a pessoa escolheu pagar: '', 'pix' ou 'cartao'
    let cardMsg = '';      // aviso em cima do formulário do cartão
    let cardTry = 0;       // muda a cada tentativa: o formulário é montado de novo
    let cardLoad = '';     // '', 'pronto' ou 'falhou'
    let cardN = 1;         // em quantas vezes a pessoa quer pagar no cartão: começa em 1x (à vista)
    let planKey = '';      // a tabela de parcelas que esta tela está esperando
    let paying = false;    // cobrança do cartão em andamento: a tela não muda
    let brick = null;
    let mounting = Promise.resolve();   // um formulário de cada vez
    let waitUntil = 0;     // até quando esperar a resposta de uma cobrança sem resposta
    const pickWay = () => {
      if (!o || o.status !== 'aguardando') return;
      if (!o.card) way = 'pix';                                   // este evento não aceita cartão
      else if (!way) way = o.pix ? 'pix' : (o.card_state || o.method === 'cartao') ? 'cartao' : '';
    };
    // as parcelas que a pessoa pode escolher: as que o Mercado Pago aceita para o valor, até o limite do evento.
    // undefined: ainda lendo; null: sem tabela (vale a escolha do formulário do Mercado Pago); lista: as opções
    const cardCents = () => (o && o.card ? (o.card.cents || o.total_cents) : 0);
    const planEntry = () => (o && o.status === 'aguardando' && o.card && o.card.max > 1 ? loadPlans(o.card.key, cardCents()) : null);
    const plans = () => {
      const e = planEntry();
      if (!e) return null;
      return Array.isArray(e.list) ? e.list.filter((p) => p.n <= o.card.max) : e.list;
    };
    const fixN = () => { const l = plans(); if (!Array.isArray(l) || !l.some((p) => p.n === cardN)) cardN = 1; };
    const planTok = () => { const l = plans(); return l === undefined ? 'lendo' : l === null ? '' : l.map((p) => `${p.n}.${p.total}`).join(','); };
    const sig = () => (o ? [o.status, o.pix || '', pixError, o.tickets.length, o.expires_at, way, cardTry, cardLoad, cardMsg,
      o.card ? `${o.card.key}:${o.card.max}:${o.card.cents}` : '', o.card_state, o.card_state === 'incerto' && o.card_wait > 0,
      way === 'cartao' ? `${cardN}:${planTok()}` : '', (o.event && o.event.group_url) || ''].join('|') : '');
    const dropBrick = () => { const b = brick; brick = null; if (b) { try { b.unmount(); } catch { /* já saiu da tela */ } } };
    const draw = () => {
      if (my !== seq || paying) return;
      fixN();
      watchPlans();
      if (shown === sig()) return;
      shown = sig();
      dropBrick();
      app.innerHTML = o ? drawOrder(o, { pixError, way, cardMsg, cardLoad, plan: { n: cardN, list: plans() } }) : skeleton();
      bindOrder();
    };
    // quando a tabela de parcelas chega: no cartão a tela é redesenhada (o formulário ainda não abriu, ele espera
    // por ela); fora dele só o texto do botão do cartão é acertado
    function watchPlans() {
      const e = planEntry();
      if (!e) return;
      const k = `${o.card.key}:${cardCents()}`;
      if (planKey === k) return;
      planKey = k;
      e.wait.then(() => {
        if (my !== seq || planKey !== k) return;
        if (way === 'cartao') return draw();
        const small = app.querySelector('[data-way="cartao"] small');
        if (small && o && o.card) small.textContent = wayText(o, plans());
      });
    }
    const take = (r) => {
      if (!r.order) return;
      o = orders[code] = r.order;
      offset = Date.parse(o.now) - Date.now();
      waitUntil = o.card_wait > 0 ? Date.now() + o.card_wait * 1000 : 0;
      pickWay();
    };
    if (o) pickWay();
    async function load() {
      if (paying) return;
      if (asking) { again = true; return; }
      asking = true;
      try {
        let r = await rpc('ticket_order_status', { p_token: s.token, p_code: code });
        if (my !== seq || paying) return;
        if (r.error === 'sessao') { sess.set(null); nextStore.set(`pedido=${code}`); return go('entrar'); }
        if (r.error === 'pedido') {
          app.innerHTML = shell('<div class="ev-empty"><strong>Pedido não encontrado</strong>Confira se você entrou com a mesma conta que fez o pedido.<br><br><a class="btn btn--white" href="#ingressos">Meus ingressos</a></div>');
          clearLive();
          return;
        }
        const before = o && o.status;
        take(r);
        // escolheu Pix e ainda não tem o código: gera agora
        if (o.status === 'aguardando' && way === 'pix' && !o.pix && o.total_cents > 0 && !pixError && !cardBusy(o)) {
          draw();
          r = await rpc('ticket_order_pix', { p_token: s.token, p_code: code });
          if (my !== seq) return;
          take(r);
          if (!r.ok && r.error !== 'aguarde') pixError = r.error === 'pagamento_indisponivel' ? 'indisponivel' : 'erro';
        }
        if (o.status === 'pago' && before && before !== 'pago') { cacheSet('me', null); toast('Pagamento confirmado!'); }
        draw();
        if (o.status !== 'aguardando') clearLive();
      } catch {
        if (my === seq && !o) app.innerHTML = failed();
      } finally {
        asking = false;
        if (again) { again = false; if (my === seq) load(); }
      }
    }
    // o que o banco respondeu sobre a cobrança no cartão
    function cardResult(r) {
      if (r.error === 'sessao') { sess.set(null); nextStore.set(`pedido=${code}`); go('entrar'); return; }
      take(r);
      cardTry++;
      cardMsg = '';
      if (r.ok) {
        if (o.status === 'pago') { cacheSet('me', null); toast('Pagamento confirmado!'); }
        return;
      }
      if (r.error === 'recusado') cardMsg = cardNo(r.detail);
      else if (r.error === 'incerto' || (r.error === 'aguarde' && cardBusy(o))) cardMsg = '';
      else if (r.error === 'aguarde') cardMsg = 'Aguarde alguns segundos e tente de novo.';
      else if (r.error === 'parcelas') cardMsg = `Este evento aceita cartão em até ${r.max || 1}x. Escolha menos parcelas. Nada foi cobrado.`;
      else if (r.error === 'valor_mudou') cardMsg = 'O valor no cartão mudou. Nada foi cobrado: confira o valor novo e pague de novo.';
      else if (r.error === 'cartao_tentativas') cardMsg = 'Este pedido já teve muitas tentativas com cartão. Pague com Pix ou faça um pedido novo.';
      else if (r.error === 'cartao_dados') cardMsg = 'Não deu para ler os dados do cartão. Preencha de novo. Nada foi cobrado.';
      else if (r.error === 'cartao_desligado') { way = 'pix'; pixError = ''; toast('O pagamento com cartão não está disponível agora. Pague com Pix.', true); }
      else cardMsg = 'O pagamento com cartão não está disponível agora. Nada foi cobrado: tente de novo em alguns minutos ou pague com Pix.';
    }
    function mountBrick() {
      const host = app.querySelector('#ev-brick');
      if (!host || !o || !o.card) return;
      const key = shown;
      const stale = () => my !== seq || shown !== key || !host.isConnected;
      mounting = mounting.then(() => openBrick(stale));
    }
    async function openBrick(stale) {
      if (stale()) return;
      try {
        const entry = planEntry();
        await Promise.all([loadMp(), entry ? entry.wait : null]);
        if (stale()) return;
        // com a tabela de parcelas, o formulário abre só com as parcelas escolhidas acima (ele marca sozinho quando
        // há uma opção só); sem ela, o próprio formulário pergunta as parcelas depois do número do cartão
        const chosen = Array.isArray(plans()) ? cardN : 0;
        const mp = new window.MercadoPago(o.card.key, { locale: 'pt-BR' });
        // o valor cobrado no cartão: o do pedido, mais a taxa do cartão quando ela fica com quem compra.
        // É o valor que a pessoa vê no formulário, e o banco só cobra se for esse mesmo.
        const cents = o.card.cents || o.total_cents;
        const made = await mp.bricks().create('cardPayment', 'ev-brick', {
          initialization: { amount: cents / 100, payer: { email: s.email || '' } },
          customization: {
            paymentMethods: { minInstallments: chosen || 1, maxInstallments: chosen || o.card.max, types: { excluded: ['debit_card'] } },
            visual: {
              hideFormTitle: true,
              texts: { formSubmit: 'Pagar' },
              style: { theme: 'dark', customVariables: {
                formBackgroundColor: '#141414', inputBackgroundColor: '#0a0a0a', formPadding: '0px',
                baseColor: '#ffffff', baseColorFirstVariant: '#e5e5e5', baseColorSecondVariant: '#d4d4d4', buttonTextColor: '#000000',
                textPrimaryColor: '#ffffff', textSecondaryColor: '#a3a3a3', outlinePrimaryColor: '#3a3a3a',
                borderRadiusMedium: '10px', borderRadiusLarge: '12px',
              } },
            },
          },
          callbacks: {
            onReady: () => { if (!stale()) { const w = app.querySelector('[data-brick-wait]'); if (w) w.remove(); } },
            onError: (e) => {
              // erro que impede o formulário de aparecer (os erros de digitação o próprio formulário mostra)
              if (stale() || paying || (e && e.type && e.type !== 'critical')) return;
              cardLoad = 'falhou';
              draw();
            },
            onSubmit: (d) => new Promise((ok, no) => {
              if (stale() || paying || !d || !d.token) return no(new Error('cartao'));
              paying = true;
              const id = (d.payer && d.payer.identification) || {};
              rpc('ticket_order_card', { p_token: s.token, p_code: code, p_card: {
                token: d.token, method: d.payment_method_id, installments: Number(d.installments) || chosen || 1, doc: id.number || '', device: window.MP_DEVICE_SESSION_ID || '', cents,
              } }).then((r) => {
                if (my !== seq) return ok();
                cardResult(r);
                if (r.ok) ok(); else no(new Error(r.error || 'cartao'));
              }, () => {
                // sem resposta: o banco pode ter cobrado ou não. A tela confere antes de deixar tentar de novo.
                if (my !== seq) return no(new Error('rede'));
                cardTry++;
                cardMsg = 'A internet falhou no meio do pagamento. Estamos conferindo o que aconteceu: espere um instante antes de tentar de novo.';
                no(new Error('rede'));
              }).finally(() => {
                paying = false;
                if (my !== seq) return;
                setTimeout(() => { if (my !== seq) return; draw(); load(); if (o.status !== 'aguardando') clearLive(); }, 0);
              });
            }),
          },
        });
        if (stale()) { try { made.unmount(); } catch { /* já saiu */ } return; }
        brick = made;
      } catch {
        if (stale()) return;
        cardLoad = 'falhou';
        draw();
      }
    }
    function bindOrder() {
      const copy = app.querySelector('[data-copy]');
      if (copy) copy.addEventListener('click', async () => {
        const ta = app.querySelector('.ev-copy textarea');
        try { await navigator.clipboard.writeText(o.pix); } catch { ta.select(); document.execCommand('copy'); }
        copy.innerHTML = `${icon('e-check')}Código copiado`;
        setTimeout(() => { if (copy.isConnected) copy.innerHTML = `${icon('e-copy')}Copiar código Pix`; }, 2500);
      });
      const again2 = app.querySelector('[data-pix-again]');
      if (again2) again2.addEventListener('click', () => { again2.disabled = true; again2.textContent = 'Gerando o Pix…'; pixError = ''; load(); });
      app.querySelectorAll('[data-way]').forEach((b) => b.addEventListener('click', () => {
        if (paying || way === b.dataset.way) return;
        way = b.dataset.way;
        cardMsg = '';
        cardLoad = '';
        if (way === 'pix') pixError = '';
        draw();
        if (way === 'pix') load();
      }));
      const plan = app.querySelector('[data-plan]');
      if (plan) plan.addEventListener('change', () => {
        const n = Number(plan.value);
        if (paying || !(n >= 1)) { plan.value = String(cardN); return; }
        if (n === cardN) return;
        cardN = n;
        cardMsg = '';
        draw();
        const now = app.querySelector('[data-plan]');
        if (now) now.focus();
      });
      const retry = app.querySelector('[data-card-again]');
      if (retry) retry.addEventListener('click', () => { cardLoad = ''; cardTry++; draw(); });
      const cancel = app.querySelector('[data-cancel]');
      if (cancel) cancel.addEventListener('click', async () => {
        if (paying) return;
        if (!window.confirm('Cancelar este pedido? Os ingressos voltam para a venda.')) return;
        cancel.disabled = true;
        try { take(await rpc('ticket_order_cancel', { p_token: s.token, p_code: code })); cacheSet('me', null); } catch { toast(NET, true); }
        draw();
        if (o.status !== 'aguardando') clearLive();
      });
      if (app.querySelector('#ev-brick')) mountBrick();
      tickCount();
    }
    function tickCount() {
      if (!o) return;
      const wait = app.querySelector('[data-card-wait]');
      if (wait) {
        const left = Math.max(0, Math.ceil((waitUntil - Date.now()) / 1000));
        wait.textContent = left;
        if (left <= 0) load();
      }
      const el = app.querySelector('[data-count]');
      if (!el) return;
      const left = Math.max(0, Math.floor((Date.parse(o.expires_at) - (Date.now() + offset)) / 1000));
      el.textContent = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
      if (left <= 0 && o.status === 'aguardando') load();
    }
    draw();
    await load();
    if (my !== seq || !o || o.status !== 'aguardando') return;
    every(1000, tickCount);
    every(5000, () => { if (!document.hidden) load(); });   // a confirmação aparece sozinha
    onShow = load;
  }

  // fee: a taxa do cartão por conta de quem compra, em centavos (só entra quando a pessoa está pagando no cartão)
  function orderSummary(o, fee = 0) {
    return `<div class="ev-panel"><h2>Resumo</h2><div class="ev-sum">
      ${o.items.map((i) => `<div class="ev-sum__row"><span>${i.quantity} × ${esc(i.name)}</span><span>${price(i.unit_cents * i.quantity)}</span></div>`).join('')}
      ${fee > 0 ? `<div class="ev-sum__row" data-fee><span>Taxa do cartão</span><span>${price(fee)}</span></div>` : ''}
      <div class="ev-sum__total"><span>${fee > 0 ? 'Total no cartão' : 'Total'}</span><span>${price(o.total_cents + fee)}</span></div>
    </div><p class="ev-muted" style="margin-top:14px;font-size:14px">Pedido ${esc(o.code)}${when(o.event) ? `<br>${esc(when(o.event))}` : ''}</p></div>`;
  }
  // link do grupo do WhatsApp do evento: o banco só manda para pedido pago
  const groupUrl = (o) => { const u = String((o.event && o.event.group_url) || '').trim(); return /^https:\/\/[a-z.]*(whatsapp\.com|wa\.me)\//i.test(u) ? u : ''; };
  const ticketRows = (o) => `<div class="ev-tks">${o.tickets.map((t) => `<a class="ev-tk" href="ingresso/?c=${encodeURIComponent(t.code)}">
      <span class="ev-tk__ico">${icon('e-ticket')}</span>
      <span class="ev-tk__info"><strong>${esc(t.name)}</strong><code>${esc(codeFmt(t.code))}</code></span>
      ${t.status !== 'valido' ? '<span class="ev-badge ev-badge--off">Cancelado</span>' : t.checked_in_at ? '<span class="ev-badge">Já utilizado</span>' : '<span class="ev-badge ev-badge--ok">Válido</span>'}
      ${icon('e-right')}</a>`).join('')}</div>`;

  // o texto pequeno do botão "Cartão de crédito": até quantas vezes dá para dividir este pedido
  function wayText(o, list) {
    const top = Array.isArray(list) ? list.reduce((m, p) => Math.max(m, p.n), 1) : o.card.max;
    return `${top > 1 ? `À vista ou até ${top}x` : 'À vista'}${o.card.fee_cents > 0 ? ` · mais ${money(o.card.fee_cents)} de taxa` : ''}`;
  }
  function drawOrder(o, { pixError = '', way = 'pix', cardMsg = '', cardLoad = '', plan = null } = {}) {
    const ev = o.event || {};
    const back = `<a class="ev-back" href="./?e=${encodeURIComponent(ev.slug || '')}">${icon('e-back')}${esc(ev.title || 'Evento')}</a>`;
    const email = (sess.get() || {}).email || '';
    if (o.status === 'pago') {
      const n = o.tickets.length;
      return shell(`${back}
        <div class="ev-panel"><div class="ev-done">
          <div class="ev-done__ico"><svg aria-hidden="true"><use href="#e-check"/></svg></div>
          <h2>${o.total_cents > 0 ? 'Pagamento confirmado!' : 'Ingresso garantido!'}</h2>
          <p class="ev-muted">${n === 1 ? 'O seu ingresso' : `Os seus ${n} ingressos`} para <strong style="color:#fff">${esc(ev.title)}</strong> ${n === 1 ? 'está pronto' : 'estão prontos'}.${email ? ` Enviamos também para ${esc(email)}, em PDF.` : ''}</p>
        </div></div>
        ${groupUrl(o) ? `<div class="ev-group"><span class="ev-group__ico">${icon('e-chat')}</span>
          <div class="ev-group__txt"><strong>Grupo do evento no WhatsApp</strong><span>Entre no grupo para receber os avisos do evento.</span></div>
          <a class="btn btn--white" href="${esc(groupUrl(o))}" target="_blank" rel="noopener" data-group>Entrar no grupo</a></div>` : ''}
        <div class="ev-order" style="margin-top:16px">${ticketRows(o)}
          <div class="ev-order__foot"><button class="btn btn--white" type="button" data-pdf="${esc(o.code)}">${icon('e-down')}Baixar ${n === 1 ? 'ingresso' : 'ingressos'} (PDF)</button><a class="btn btn--gray" href="#ingressos">Meus ingressos</a></div>
        </div>
        <p class="ev-muted" style="margin-top:14px;font-size:14.5px">Na entrada, mostre o QR code de cada ingresso, na tela do celular ou impresso.</p>`, { narrow: true });
    }
    if (o.status !== 'aguardando') {
      return shell(`${back}<div class="ev-empty"><strong>${o.status === 'cancelado' ? 'Pedido cancelado' : 'O prazo deste pedido acabou'}</strong>
        ${o.status === 'cancelado' ? 'Este pedido foi cancelado e os ingressos voltaram para a venda.' : 'O pagamento não foi feito a tempo e os ingressos voltaram para a venda.'}
        Se você pagou e está vendo esta mensagem, espere alguns minutos e abra “Meus ingressos”: o pagamento é reconhecido mesmo assim.
        <br><br><a class="btn btn--white" href="./?e=${encodeURIComponent(ev.slug || '')}">Escolher ingressos de novo</a></div>`, { narrow: true });
    }
    // a taxa do cartão por conta de quem compra: a que entrou na cobrança em análise, ou a de quem escolheu pagar no cartão
    const fee = o.card_state === 'analise' ? (o.fee_cents || 0) : (way === 'cartao' && o.card ? (o.card.fee_cents || 0) : 0);
    const side = (cancel) => `<div>${orderSummary(o, fee)}${cancel ? '<p style="margin-top:14px;text-align:center"><button class="ev-link" type="button" data-cancel>Cancelar pedido</button></p>' : ''}</div>`;
    const reserve = `<div class="ev-count" style="margin-top:14px">${icon('e-clock')}<span>Reserva válida por mais <strong data-count>--:--</strong></span></div>`;
    // cobrança no cartão em análise no Mercado Pago: só esperar
    if (o.card_state === 'analise') {
      return shell(`${back}<h1 class="ev-h1">Pagamento em análise</h1><p class="ev-sub">Os ingressos continuam reservados para você.</p>
        <div class="ev-pay">
          <div class="ev-panel">
            <div class="ev-msg">O Mercado Pago está analisando o pagamento no cartão. Costuma levar poucos minutos, mas pode demorar até 2 dias úteis.</div>
            <p class="ev-muted" style="margin-top:14px;font-size:15px"><strong style="color:#fff">Não pague de novo.</strong> Assim que o pagamento for aprovado, os ingressos aparecem aqui e chegam no seu e-mail${email ? ` (${esc(email)})` : ''}. Se não for aprovado, nada é cobrado e você pode pagar de outro jeito.</p>
            <div class="ev-wait"><span class="ev-dot"></span>Aguardando a resposta do Mercado Pago. Pode fechar esta página: o resultado fica em “Meus ingressos”.</div>
          </div>
          ${side(false)}
        </div>`);
    }
    // cobrança no cartão sem resposta: o banco está conferindo
    if (o.card_state === 'incerto' && o.card_wait > 0) {
      return shell(`${back}<h1 class="ev-h1">Conferindo o pagamento</h1><p class="ev-sub">Os ingressos continuam reservados para você.</p>
        <div class="ev-pay">
          <div class="ev-panel">
            <div class="ev-msg">Não tivemos a resposta do pagamento no cartão. Estamos conferindo com o Mercado Pago se ele foi feito.</div>
            <p class="ev-muted" style="margin-top:14px;font-size:15px"><strong style="color:#fff">Não pague de novo ainda.</strong> Se o pagamento tiver sido feito, os ingressos aparecem aqui sozinhos. Se não, em <strong style="color:#fff" data-card-wait>${o.card_wait}</strong> segundos você pode tentar de novo.</p>
            <div class="ev-wait"><span class="ev-dot"></span>Conferindo…</div>
          </div>
          ${side(false)}
        </div>`);
    }
    let pay;
    if (way === 'cartao' && o.card) {
      const note = cardMsg || (o.card_state === 'incerto'
        ? 'Não conseguimos confirmar a tentativa anterior. Antes de tentar de novo, veja no aplicativo do seu cartão se a compra aparece: se aparecer, não pague de novo, os ingressos chegam sozinhos em alguns minutos.'
        : o.card_state === 'recusado' ? cardNo(o.card_error) : '');
      // em quantas vezes: a pessoa escolhe aqui, antes de digitar o cartão, e começa em 1x
      const cents = o.card.cents || o.total_cents;
      const list = o.card.max > 1 && plan ? plan.list : null;
      let pick = '';
      if (cardLoad !== 'falhou' && list === undefined) {
        pick = '<div class="ev-plan"><span class="ev-plan__t">Em quantas vezes?</span><div class="ev-wait" style="border:0;margin:0;padding:0"><span class="ev-dot"></span>Carregando as parcelas…</div></div>';
      } else if (cardLoad !== 'falhou' && list && list.length > 1) {
        const cur = list.find((p) => p.n === plan.n) || list[0];
        pick = `<div class="ev-plan"><label class="ev-plan__t" for="ev-plan">Em quantas vezes?</label>
          <select id="ev-plan" data-plan>${list.map((p) => `<option value="${p.n}"${p.n === cur.n ? ' selected' : ''}>${esc(planText(p, cents))}</option>`).join('')}</select>
          <p class="ev-plan__note" data-plan-note>${cur.n === 1 ? 'À vista, sem juros. Para parcelar, escolha acima antes de preencher o cartão.'
            : `${cur.total > cents ? `Total de <strong>${money(cur.total)}</strong>, com ${money(cur.total - cents)} de juros do parcelamento.` : `${cur.n} parcelas sem juros.`} Se o cartão não aceitar, escolha menos parcelas. Ao trocar, os dados do cartão são digitados de novo.`}</p></div>`;
      } else if (cardLoad !== 'falhou' && list && o.card.max > 1) {
        pick = '<div class="ev-plan"><span class="ev-plan__t">Pagamento à vista</span><p class="ev-plan__note">Este valor não pode ser parcelado.</p></div>';
      }
      pay = `${note ? `<div class="ev-msg ev-msg--error" style="margin-bottom:16px">${esc(note)}</div>` : ''}${pick}
        ${cardLoad === 'falhou'
          ? `<div class="ev-msg ev-msg--error">Não deu para abrir o formulário do cartão. Confira a internet e tente de novo, ou pague com Pix.</div>
             <button class="btn btn--white" type="button" data-card-again style="margin-top:14px">Tentar de novo</button>`
          : `<div class="ev-brick"><div class="ev-wait" data-brick-wait style="border:0;margin:0;padding:0"><span class="ev-dot"></span>Abrindo o formulário do cartão…</div><div id="ev-brick"></div></div>`}
        ${reserve}
        <p class="ev-muted ev-cardnote">${list
          ? (o.card.fee_cents > 0 ? `O valor de <strong style="color:#fff">${money(cents)}</strong> já tem ${money(o.card.fee_cents)} de taxa do cartão; no Pix não tem taxa (${money(o.total_cents)}). ` : '')
          : `Total de <strong style="color:#fff">${money(cents)}</strong> à vista${o.card.max > 1 ? ` ou em até ${o.card.max}x. O valor de cada parcela aparece na escolha das parcelas, antes de você pagar` : ''}.${o.card.fee_cents > 0 ? ` Esse valor já tem ${money(o.card.fee_cents)} de taxa do cartão; no Pix não tem taxa (${money(o.total_cents)}).` : ''} `}O pagamento é feito pelo Mercado Pago: a igreja não vê nem guarda os dados do seu cartão.</p>`;
    } else if (way !== 'pix') {
      pay = `<p class="ev-muted" style="font-size:15px">Escolha acima como você quer pagar.</p>${reserve}`;
    } else if (o.pix) {
      const qr = qrSvg(o.pix);
      pay = `<div class="ev-pix">
          ${qr ? `<div class="ev-qr" aria-label="QR code do Pix">${qr}</div>` : ''}
          <div>
            <div class="ev-count">${icon('e-clock')}<span>Pague em até <strong data-count>--:--</strong></span></div>
            <ol class="ev-steps"><li>Abra o aplicativo do seu banco e escolha Pix.</li><li>${qr ? 'Leia o QR code ou use “Pix copia e cola” com o código abaixo.' : 'Escolha “Pix copia e cola” e cole o código abaixo.'}</li><li>Confira o valor de <strong>${money(o.total_cents)}</strong> e confirme.</li></ol>
            <div class="ev-copy"><textarea readonly aria-label="Código Pix copia e cola">${esc(o.pix)}</textarea>
              <button class="btn btn--white" type="button" data-copy>${icon('e-copy')}Copiar código Pix</button></div>
          </div>
        </div>
        <div class="ev-wait"><span class="ev-dot"></span>Aguardando o pagamento. A confirmação aparece aqui sozinha, não precisa atualizar a página.</div>`;
    } else if (pixError) {
      pay = `<div class="ev-msg ev-msg--error">${pixError === 'indisponivel'
        ? 'O pagamento por Pix não está disponível agora. Os seus ingressos continuam reservados: tente de novo em alguns minutos ou fale com a igreja.'
        : 'Não deu para gerar o Pix agora. Os seus ingressos continuam reservados.'}</div>
        <button class="btn btn--white" type="button" data-pix-again style="margin-top:14px">Tentar de novo</button>
        ${reserve}`;
    } else {
      pay = '<div class="ev-wait" style="border:0;margin:0;padding:0"><span class="ev-dot"></span>Gerando o Pix…</div>';
    }
    // com cartão ligado, a pessoa escolhe como pagar
    const ways = o.card ? `<div class="ev-ways" role="group" aria-label="Forma de pagamento">
        <button class="ev-way${way === 'pix' ? ' is-on' : ''}" type="button" data-way="pix" aria-pressed="${way === 'pix'}">${icon('e-pix')}<span><strong>Pix</strong><small>Aprovado na hora</small></span></button>
        <button class="ev-way${way === 'cartao' ? ' is-on' : ''}" type="button" data-way="cartao" aria-pressed="${way === 'cartao'}">${icon('e-card')}<span><strong>Cartão de crédito</strong><small>${esc(wayText(o, plan ? plan.list : null))}</small></span></button>
      </div>` : '';
    return shell(`${back}<h1 class="ev-h1">${o.card ? 'Pagamento' : 'Pague com Pix'}</h1><p class="ev-sub">Os ingressos estão reservados para você até o fim do prazo.</p>
      <div class="ev-pay">
        <div>${ways}<div class="ev-panel">${pay}</div></div>
        ${side(true)}
      </div>`);
  }

  /* =======================================================
     MEUS INGRESSOS
     ======================================================= */
  async function viewMine() {
    const my = seq;
    const s = sess.get();
    if (!s) { nextStore.set('ingressos'); return go('entrar'); }
    document.title = 'Meus ingressos · Chama Church';
    let me = cacheGet('me');
    if (me && me.email !== s.email) me = null;
    app.innerHTML = me ? drawMine(me.orders) : skeleton();
    let r;
    try { r = await rpc('ticket_me', { p_token: s.token }); } catch { if (my === seq && !me) app.innerHTML = failed(); return; }
    if (my !== seq) return;
    if (!r.ok) { sess.set(null); cacheSet('me', null); nextStore.set('ingressos'); return go('entrar'); }
    sess.set({ ...s, name: r.account.name, email: r.account.email });
    cacheSet('me', { email: r.account.email, orders: r.orders });
    r.orders.forEach((o) => { orders[o.code] = o; });
    app.innerHTML = drawMine(r.orders);
  }
  function drawMine(list) {
    const paid = list.filter((o) => o.status === 'pago');
    const waiting = list.filter((o) => o.status === 'aguardando');
    const old = list.filter((o) => o.status !== 'pago' && o.status !== 'aguardando').slice(0, 5);
    const head = (o, badge) => {
      const cover = safeUrl(o.event.cover_url);
      return `<div class="ev-order__head">
        <div class="ev-order__thumb">${cover ? `<img src="${esc(cover)}" alt="" loading="lazy"${photoStyle(cover)}>` : ''}</div>
        <div class="ev-order__info"><h2>${esc(o.event.title)}</h2><p>${esc(when(o.event))}</p><p>Pedido ${esc(o.code)} · ${price(o.total_cents)}</p></div>
        ${badge}</div>`;
    };
    if (!list.length) {
      return shell(`<h1 class="ev-h1">Meus ingressos</h1><div class="ev-empty" style="margin-top:22px"><strong>Você ainda não tem ingressos</strong>Quando você comprar, eles aparecem aqui.<br><br><a class="btn btn--white" href="./">Ver os eventos</a></div>`, { narrow: true });
    }
    return shell(`<h1 class="ev-h1">Meus ingressos</h1>
      <div class="ev-orders">
        ${waiting.map((o) => `<div class="ev-order">${head(o, '<span class="ev-badge ev-badge--wait">Aguardando pagamento</span>')}
          <div class="ev-order__foot"><a class="btn btn--white" href="#pedido=${esc(o.code)}">Pagar agora</a></div></div>`).join('')}
        ${paid.map((o) => `<div class="ev-order">${head(o, '')}${ticketRows(o)}
          <div class="ev-order__foot"><button class="btn btn--white" type="button" data-pdf="${esc(o.code)}">${icon('e-down')}Baixar ${o.tickets.length === 1 ? 'ingresso' : 'ingressos'} (PDF)</button>${groupUrl(o) ? `<a class="btn btn--gray" href="${esc(groupUrl(o))}" target="_blank" rel="noopener" data-group>${icon('e-chat')}Grupo do WhatsApp</a>` : ''}<a class="btn btn--gray" href="./?e=${encodeURIComponent(o.event.slug)}">Ver o evento</a></div></div>`).join('')}
        ${old.map((o) => `<div class="ev-order">${head(o, `<span class="ev-badge ev-badge--off">${o.status === 'cancelado' ? 'Cancelado' : 'Prazo encerrado'}</span>`)}</div>`).join('')}
      </div>`, { narrow: true });
  }

  /* =======================================================
     MINHA CONTA
     ======================================================= */
  async function viewAccount() {
    const my = seq;
    const s = sess.get();
    if (!s) { nextStore.set('conta'); return go('entrar'); }
    document.title = 'Minha conta · Eventos · Chama Church';
    const draw = (a) => {
      const buying = nextStore.get() === 'comprar';
      app.innerHTML = shell(`<h1 class="ev-h1">Minha conta</h1><p class="ev-sub">${esc(a.email || s.email)}</p>
        <div class="ev-panel" style="margin-top:22px"><h2>Meus dados</h2>
          <form class="ev-form" data-f="dados" novalidate>
            <div data-msg></div>
            <label class="ev-field"><span>Nome completo</span><input type="text" name="name" autocomplete="name" required maxlength="120" value="${esc(a.name || '')}"></label>
            <div class="ev-two">
              <label class="ev-field"><span>CPF</span><input type="text" name="cpf" inputmode="numeric" data-mask="cpf" required value="${esc(maskCpf(a.cpf))}"></label>
              <label class="ev-field"><span>WhatsApp</span><input type="text" name="phone" inputmode="tel" data-mask="phone" required value="${esc(maskPhone(a.phone))}"></label>
            </div>
            <button class="btn btn--white" type="submit">${buying ? 'Salvar e continuar a compra' : 'Salvar'}</button>
          </form></div>
        <div class="ev-panel" style="margin-top:16px"><h2>Trocar a senha</h2>
          <form class="ev-form" data-f="senha" novalidate>
            <div data-msg></div>
            ${passField('current', 'Senha atual', 'current-password')}
            ${passField('new', 'Senha nova', 'new-password', 'Pelo menos 8 letras ou números.')}
            <button class="btn btn--gray" type="submit">Trocar a senha</button>
          </form></div>
        <p style="margin-top:22px"><button class="btn btn--gray" type="button" data-logout>${icon('e-out')}Sair da conta</button></p>`, { narrow: true });
      bindForm(app.querySelector('[data-f="dados"]'), async (f) => {
        const r = await rpc('ticket_account_save', { p_token: s.token, p: { name: f.name, cpf: f.cpf, phone: f.phone } });
        if (!r.ok) return authErr(r.error);
        sess.set({ ...sess.get(), name: f.name.trim() });
        cacheSet('me', null);
        toast('Dados salvos.');
        if (buying && cartCount()) { nextStore.set(null); autoBuy = true; go(''); }
        return '';
      });
      const pf = app.querySelector('[data-f="senha"]');
      bindForm(pf, async (f) => {
        const r = await rpc('ticket_password_change', { p_token: s.token, p_current: f.current, p_new: f.new });
        if (!r.ok) return authErr(r.error);
        pf.reset();
        toast('Senha trocada.');
        return '';
      });
      app.querySelector('[data-logout]').addEventListener('click', async () => {
        try { await rpc('ticket_logout', { p_token: s.token }); } catch { /* sai deste aparelho de qualquer jeito */ }
        sess.set(null);
        cacheSet('me', null);
        nextStore.set(null);
        toast('Você saiu da conta.');
        go('');
      });
    };
    draw({ name: s.name, email: s.email, cpf: '', phone: '' });
    let r;
    try { r = await rpc('ticket_me', { p_token: s.token }); } catch { return; }
    if (my !== seq) return;
    if (!r.ok) { sess.set(null); nextStore.set('conta'); return go('entrar'); }
    // só redesenha se a pessoa ainda não começou a mexer
    const f = app.querySelector('[data-f="dados"]');
    if (f && f.elements.name.value === (s.name || '') && !f.elements.cpf.value && !f.elements.phone.value) draw(r.account);
  }

  render();
})();
