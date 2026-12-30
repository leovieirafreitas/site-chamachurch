/* =========================================================
   O ingresso · Chama Church (/eventos/ingresso/?c=CODIGO)
   É a página que abre quando alguém lê o QR code do ingresso com a câmera do celular.
   Mostra o ingresso (evento, tipo, nome, QR code) e deixa baixar o PDF.
   Quem tem o código vê o ingresso: o código tem 12 letras e números sorteados.
   Se quem abriu está logado no admin neste aparelho, aparece o botão de marcar a entrada
   (a portaria normal fica no admin, em Eventos e ingressos -> Portaria).
   ========================================================= */
(() => {
  'use strict';

  const CFG = window.CHAMA_CONFIG || {};
  const app = document.getElementById('app');
  const toastEl = document.getElementById('toast');
  const TZ = 'America/Manaus';
  const CACHE = 'chama-ingresso-v1';
  const code = (new URLSearchParams(location.search).get('c') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id) => `<svg class="i" aria-hidden="true"><use href="#${id}"/></svg>`;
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
  const fmt = (iso, opts) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, ...opts }).format(new Date(iso));
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const hour = (iso) => { const [h, m] = fmt(iso, { hour: '2-digit', minute: '2-digit', hour12: false }).split(':'); return m === '00' ? `${Number(h)}h` : `${Number(h)}h${m}`; };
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
  function toast(text, isError = false) {
    toastEl.textContent = text;
    toastEl.classList.toggle('is-error', isError);
    toastEl.classList.add('is-on');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove('is-on'), 3400);
  }
  const top = `<header class="ev-top"><div class="ev-top__in">
    <a class="ev-top__logo" href="../../" aria-label="Chama Church, início"><img src="../../assets/img/logo-branco.png" alt="Chama Church" width="900" height="300"></a>
    <a class="ev-top__name" href="../">Eventos</a>
    <div class="ev-top__actions"><a class="btn btn--gray" href="../#ingressos">${icon('e-ticket')}Meus ingressos</a></div>
  </div></header>`;
  const empty = (title, text) => `${top}<main class="ev-ticket-wrap"><div class="ev-empty"><strong>${esc(title)}</strong>${esc(text)}<br><br><a class="btn btn--white" href="../">Ver os eventos</a></div></main>`;

  if (!CFG.supabaseUrl || !CFG.supabaseKey) { app.innerHTML = empty('Ingresso', 'Esta página ainda não foi conectada ao banco de dados.'); return; }
  if (code.length < 8) { app.innerHTML = empty('Ingresso não encontrado', 'O endereço está incompleto. Abra pelo link do e-mail ou por “Meus ingressos”.'); return; }

  const API = `${CFG.supabaseUrl.replace(/\/$/, '')}/rest/v1`;
  async function rpc(name, body, bearer) {
    const res = await fetch(`${API}/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: CFG.supabaseKey, 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify(body || {}),
    });
    if (!res.ok) { const e = new Error(`rpc ${name}: ${res.status}`); e.status = res.status; throw e; }
    return res.json();
  }
  // admin logado neste aparelho? (a sessão do painel /admin)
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
  function qrSvg(text) {
    if (!window.qrcode) return '';
    try {
      const q = window.qrcode(0, 'M');
      q.addData(text);
      q.make();
      return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    } catch { return ''; }
  }
  const cached = () => { try { const c = JSON.parse(localStorage.getItem(CACHE) || 'null'); return c && c.ticket && c.ticket.code === code ? c : null; } catch { return null; } };
  const remember = (d) => { try { localStorage.setItem(CACHE, JSON.stringify(d)); } catch { /* sem lugar para guardar */ } };

  let data = cached();
  let door = '';   // o que a portaria (admin) acabou de fazer: mensagem

  function draw() {
    const t = data.ticket;
    const e = data.event;
    const cover = safeUrl(e.cover_url);
    const w = when(e);
    const off = t.status === 'cancelado';
    const used = t.status === 'usado';
    const qr = qrSvg(t.qr);
    const admin = !!adminToken();
    document.title = `Ingresso · ${e.title}`;
    app.innerHTML = `${top}<main class="ev-ticket-wrap">
      <article class="ev-ticket" aria-label="Ingresso">
        ${cover ? `<div class="ev-ticket__cover"><img src="${esc(cover)}" alt="Capa do evento"${photoStyle(cover)}></div>` : ''}
        <div class="ev-ticket__top">
          <div class="ev-ticket__brand"><span>Chama Church</span><span>Ingresso${t.total > 1 ? ` ${t.seq}/${t.total}` : ''}</span></div>
          <h1>${esc(e.title)}</h1>
          ${w ? `<p>${esc(w)}</p>` : ''}
        </div>
        <dl class="ev-ticket__mid">
          <div><dt>Ingresso</dt><dd class="is-big">${esc(t.name)}</dd></div>
          <div><dt>Nome</dt><dd>${esc(t.holder)}</dd></div>
          ${e.venue || e.address ? `<div><dt>Local</dt><dd>${esc(e.venue || e.address)}${e.venue && e.address ? `<small>${esc(e.address)}</small>` : ''}</dd></div>` : ''}
        </dl>
        <div class="ev-ticket__cut"></div>
        <div class="ev-ticket__qr${off ? ' is-off' : ''}">
          <div class="ev-ticket__state${off ? ' is-off' : used ? ' is-used' : ''}">${off ? 'Ingresso cancelado' : used ? `Já utilizado${t.checked_in_at ? ` · ${fmt(t.checked_in_at, { day: '2-digit', month: '2-digit' })} às ${hour(t.checked_in_at)}` : ''}` : `${icon('e-check')}Ingresso válido`}</div>
          ${qr || '<p class="ev-ticket__note">Não deu para desenhar o QR code. Use o código abaixo.</p>'}
          <div class="ev-ticket__code">${esc(codeFmt(t.code))}</div>
          <p class="ev-ticket__note">${off ? 'Este ingresso não vale mais para a entrada.' : 'Apresente este QR code na entrada. Vale para 1 pessoa, uma única vez.'}</p>
        </div>
      </article>
      ${admin ? `<div class="ev-door"><h2>Portaria</h2>
        <p>Você está logado no admin neste aparelho.${door ? ` <strong style="color:#fff">${esc(door)}</strong>` : ''}</p>
        ${off ? '' : used ? '<button class="btn btn--gray" type="button" data-door="desfazer">Desfazer a entrada</button>' : '<button class="btn btn--white" type="button" data-door="entrar">Marcar a entrada</button>'}</div>` : ''}
      ${off ? '' : `<div class="ev-ticket-actions">
        <button class="btn btn--white" type="button" data-pdf>${icon('e-down')}Baixar em PDF</button>
        <a class="btn btn--gray" href="../?e=${encodeURIComponent(e.slug)}">Ver o evento</a>
      </div>`}
    </main>`;
  }

  async function load() {
    let r;
    try { r = await rpc('ticket_public', { p_code: code }); } catch {
      if (!data) app.innerHTML = empty('Não deu para carregar', 'Confira a internet e abra de novo.');
      return;
    }
    if (!r.ok) { data = null; try { localStorage.removeItem(CACHE); } catch { /* nada */ } app.innerHTML = empty('Ingresso não encontrado', 'Confira o endereço ou abra por “Meus ingressos”.'); return; }
    data = r;
    remember(r);
    draw();
  }

  app.addEventListener('click', async (e) => {
    const pdf = e.target.closest('[data-pdf]');
    if (pdf && !pdf.disabled) {
      const label = pdf.innerHTML;
      pdf.disabled = true;
      pdf.textContent = 'Preparando o PDF…';
      try {
        const r = await rpc('ticket_pdf', { p_code: code });
        if (r.ok) {
          const bin = atob(r.pdf);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
          const a = document.createElement('a');
          a.href = url;
          a.download = r.filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        } else toast('Não deu para montar o PDF agora. Tente de novo.', true);
      } catch { toast('Não deu para falar com o servidor. Tente de novo.', true); }
      pdf.disabled = false;
      pdf.innerHTML = label;
      return;
    }
    const d = e.target.closest('[data-door]');
    if (d && !d.disabled) {
      d.disabled = true;
      try {
        const r = await rpc('admin_ticket_checkin', { p_code: code, p_action: d.dataset.door }, adminToken());
        door = r.ok ? (d.dataset.door === 'entrar' ? 'Entrada marcada.' : 'Entrada desfeita.')
          : r.error === 'ja_entrou' ? 'Este ingresso já tinha entrado.'
          : r.error === 'cancelado' ? 'Ingresso cancelado: não entra.'
          : r.error === 'permissao' ? 'Esta conta não é de admin.' : 'Não deu para marcar.';
      } catch (err) {
        door = err.status === 401 || err.status === 403 ? 'A sessão do admin venceu. Abra o admin para entrar de novo.' : 'Não deu para falar com o servidor.';
      }
      await load();
    }
  });

  if (data) draw(); else app.innerHTML = `${top}<main class="ev-ticket-wrap"><div class="ev-sk" style="height:560px;border-radius:22px"></div></main>`;
  // o QR da tela é desenhado por uma biblioteca que carrega junto; se ela chegar depois, redesenha
  window.addEventListener('load', () => { if (data && !app.querySelector('.ev-ticket__qr svg')) draw(); });
  load();
})();
