/* =========================================================
   Página Servir: times de voluntários e perguntas frequentes vindos do admin,
   carrossel de fotos e índice da página ("Sobre / Como entrar / Times / Perguntas").
   Textos e fotos simples (data-s, data-s-img) são preenchidos pelo js/main.js.
   ========================================================= */
(() => {
  'use strict';

  const CFG = window.CHAMA_CONFIG || {};
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '');
  // posição da foto escolhida no admin (fim do link: #pos=x,y&z=zoom)
  const photoStyle = (url) => {
    const m = String(url || '').match(/#pos=(\d{1,3}(?:\.\d+)?),(\d{1,3}(?:\.\d+)?)(?:&z=(\d(?:\.\d+)?))?$/);
    if (!m) return '';
    return ` style="object-position:${+m[1]}% ${+m[2]}%;transform-origin:${+m[1]}% ${+m[2]}%;--z:${Math.min(4, Math.max(1, +(m[3] || 1)))}"`;
  };
  const waLink = (num, text) => `https://wa.me/${num}?text=${encodeURIComponent(text)}`;

  async function get(path) {
    const res = await fetch(`${CFG.supabaseUrl.replace(/\/$/, '')}/rest/v1/${path}`, { headers: { apikey: CFG.supabaseKey, Accept: 'application/json' } });
    if (!res.ok) throw new Error(path);
    return res.json();
  }

  /* ---------- times ---------- */
  function renderTeams(list, wa) {
    const box = $('[data-teams]');
    if (!box || !list.length) return;
    box.innerHTML = list.map((t) => {
      const img = safeUrl(t.image_url);
      const card = img
        ? `<div class="sv-team__card"><div class="sv-team__media"><img src="${esc(img)}" alt="" loading="lazy"${photoStyle(img)} onerror="this.remove()"></div>${t.tagline ? `<p class="sv-team__tag">${esc(t.tagline)}</p>` : ''}</div>`
        : (t.tagline ? `<div class="sv-team__card sv-team__card--noimg"><p class="sv-team__tag">${esc(t.tagline)}</p></div>` : '');
      return `
        <article class="sv-team">
          <h3>${esc(t.name)}</h3>
          ${card}
          ${t.description ? `<p class="sv-team__desc">${esc(t.description)}</p>` : ''}
          <a class="btn btn--gray" href="${esc(waLink(wa, `Olá! Quero servir no time ${t.name}.`))}" target="_blank" rel="noopener">Quero servir neste time</a>
        </article>`;
    }).join('');
  }

  /* ---------- perguntas frequentes ---------- */
  function renderFaq(list) {
    const box = $('[data-faq]');
    const items = list.filter((x) => x && String(x.q || '').trim());
    if (!box || !items.length) return;
    box.innerHTML = items.map((x) => `
      <details class="sv-faq__item">
        <summary>${esc(x.q)}<svg class="i" aria-hidden="true"><use href="#i-chevron-down"/></svg></summary>
        ${x.a ? `<p>${esc(x.a)}</p>` : ''}
      </details>`).join('');
  }

  /* ---------- carrossel ---------- */
  function initCarousel() {
    const wrap = $('[data-sv-carousel]');
    if (!wrap) return;
    const track = $('[data-sv-track]', wrap);
    const slides = [...track.children];
    const prev = $('[data-sv-prev]', wrap);
    const next = $('[data-sv-next]', wrap);
    const dotsBox = $('[data-sv-dots]');
    let current = 0;
    const dots = slides.length > 1 ? slides.map((_, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dot';
      b.setAttribute('aria-label', `Foto ${i + 1}`);
      b.addEventListener('click', () => go(i));
      dotsBox?.append(b);
      return b;
    }) : [];
    function paint() {
      dots.forEach((d, i) => d.setAttribute('aria-current', String(i === current)));
      prev.disabled = current === 0;
      next.disabled = current === slides.length - 1;
    }
    function go(i) {
      current = Math.max(0, Math.min(slides.length - 1, i));
      track.scrollTo({ left: slides[current].offsetLeft - track.offsetLeft, behavior: 'smooth' });
      paint();
    }
    prev.addEventListener('click', () => go(current - 1));
    next.addEventListener('click', () => go(current + 1));
    let t = 0;
    track.addEventListener('scroll', () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
        if (i !== current) { current = i; paint(); }
      }, 80);
    }, { passive: true });
    paint();
  }

  /* ---------- índice da página: marca a parte que está na tela ---------- */
  function initSpy() {
    const nav = $('[data-sv-spy]');
    if (!nav || !('IntersectionObserver' in window)) return;
    const links = $$('a', nav);
    const secs = links.map((a) => $(a.getAttribute('href'))).filter(Boolean);
    const set = (id) => links.forEach((a) => a.setAttribute('aria-current', String(a.getAttribute('href') === `#${id}`)));
    const visible = new Map();
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => visible.set(e.target.id, e.isIntersecting));
      const first = secs.find((s) => visible.get(s.id));
      if (first) set(first.id);
    }, { rootMargin: '-30% 0px -55% 0px' });
    secs.forEach((s) => io.observe(s));
    set(secs[0]?.id);
  }

  initCarousel();
  initSpy();

  if (!CFG.supabaseUrl || !CFG.supabaseKey) return;
  Promise.all([
    get('settings?select=data&id=eq.1').catch(() => null),
    get('teams?select=*&active=eq.true&order=position.asc').catch(() => null),
  ]).then(([settings, teams]) => {
    const s = settings?.[0]?.data || {};
    const wa = String(s.whatsapp || '').replace(/\D/g, '') || '5592984045474';
    if (Array.isArray(teams) && teams.length) renderTeams(teams, wa);
    if (Array.isArray(s.servir_faq) && s.servir_faq.length) renderFaq(s.servir_faq);
  });
})();
