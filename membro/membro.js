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
  function showLogin(note = '', kind = 'error') {
    const wa = SETTINGS.whatsapp;
    app.innerHTML = `
      <div class="a-auth"><div class="a-auth__card">
        <a href="../index.html"><img class="a-auth__logo" src="${LOGO}" alt="Chama Church"></a>
        <h1>Área do Membro</h1>
        <p class="a-auth__sub">Entre com o seu e-mail e o código de acesso de 6 números que a igreja te enviou.</p>
        <form novalidate>
          ${note ? `<p class="${kind === 'ok' ? 'a-ok' : 'a-error'}" role="alert">${esc(note)}</p>` : ''}
          <label class="a-field"><span>E-mail</span><input type="email" name="email" autocomplete="email" required></label>
          <label class="a-field"><span>Código de acesso</span><input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="000000" required></label>
          <button class="btn btn--white" type="submit">Entrar</button>
        </form>
        <div class="a-auth__links">
          ${wa ? `<a href="${esc(waUrl(wa, 'Olá! Preciso do meu código de acesso para a Área do Membro.'))}" target="_blank" rel="noopener">Não tenho ou perdi meu código</a>` : ''}
          <a href="../index.html">Voltar ao site</a>
        </div>
      </div></div>`;

    const form = app.querySelector('form');
    const prevEmail = getSession()?.email;
    if (prevEmail) form.elements.email.value = prevEmail;
    (prevEmail ? form.elements.code : form.elements.email).focus();
    form.elements.code.addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const email = form.elements.email.value.trim().toLowerCase();
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Entrando…';
      try {
        const r = await rpc('member_login', { p_email: email, p_code: form.elements.code.value });
        if (!r.ok) {
          const msg = {
            invalido: 'E-mail ou código incorretos.',
            bloqueado: 'Muitas tentativas erradas. Espere 15 minutos e tente de novo.',
            muitas_tentativas: 'Muitas tentativas erradas. Espere 15 minutos e tente de novo.',
          }[r.error] || 'Não foi possível entrar.';
          showLogin(msg);
          return;
        }
        setSession({ token: r.token, email });
        await loadDashboard();
      } catch {
        showLogin('Sem conexão com o servidor. Verifique a internet e tente de novo.');
      }
    });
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

  function renderDashboard() {
    const m = DATA.member;
    const first = (m.name || '').split(' ')[0];
    app.innerHTML = `
      <header class="a-top">
        <a href="../index.html"><img class="a-top__logo" src="${LOGO}" alt="Chama Church"></a>
        <span class="a-top__tag">Área do membro</span>
        <div class="a-top__right">
          <a class="btn btn--gray m-backbtn" href="../index.html">${icon('m-back')}Voltar ao site</a>
          <button class="btn btn--gray" type="button" data-logout>${icon('m-out')}Sair</button>
        </div>
      </header>
      <main class="m-wrap">
        <div class="m-hello">
          <h1>Olá, ${esc(first)}</h1>
          <p>${m.unit ? `${esc(m.unit)} · ` : ''}Que bom ter você em casa.</p>
        </div>
        <div class="m-grid">
          <section class="m-card" data-give aria-labelledby="t-give"></section>
          <section class="m-card" data-history aria-labelledby="t-history"></section>
          <section class="m-card m-card--wide" data-reading aria-labelledby="t-reading"></section>
          <section class="m-card m-card--wide" data-marks aria-labelledby="t-marks"></section>
          <section class="m-card" data-serving aria-labelledby="t-serving"></section>
          <section class="m-card" data-me aria-labelledby="t-me"></section>
        </div>
      </main>`;
    app.querySelector('[data-logout]').addEventListener('click', logout);
    renderGive('pix');
    renderHistory();
    PLANS = null;
    renderReading();
    renderMarks();
    renderServing();
    renderMe();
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

  /* ---------- onde eu sirvo ---------- */
  function renderServing() {
    const list = DATA.serving || [];
    const wa = SETTINGS.whatsapp;
    app.querySelector('[data-serving]').innerHTML = `
      <div class="m-card__head"><div><h2 id="t-serving">Onde eu sirvo</h2><p>Seus times e escalas</p></div></div>
      ${list.length ? `<ul class="m-serve">${list.map((s) => `
        <li><strong>${esc(s.team)}${s.role ? ` · ${esc(s.role)}` : ''}</strong>${s.unit ? `<span>${esc(s.unit)}</span>` : ''}${s.schedule ? `<span>${esc(s.schedule)}</span>` : ''}</li>`).join('')}</ul>`
      : `<div class="m-empty">Você ainda não está em nenhum time.${wa ? `<br><a class="btn btn--gray btn--sm" href="${esc(waUrl(wa, 'Olá! Quero servir na Chama Church.'))}" target="_blank" rel="noopener">Quero servir</a>` : ''}</div>`}`;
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
