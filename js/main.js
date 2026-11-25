/* =========================================================
   Chama Church — interações
   1. Busca o conteúdo no Supabase (o que o admin edita).
      Se não houver conexão, o site fica com o conteúdo fixo do HTML.
   2. Liga menu, carrosséis, aviso de próximo culto e copiar PIX.
   ========================================================= */
(() => {
  'use strict';

  const CFG = window.CHAMA_CONFIG || {};

  /* Horários usados no aviso de "próximo culto" quando o banco não responde.
     dia: 0 = domingo, 1 = segunda ... 6 = sábado */
  let CULTOS = [
    { dia: 0, hora: 10, minuto: 0 },
    { dia: 0, hora: 17, minuto: 0 },
    { dia: 0, hora: 19, minuto: 0 },
  ];
  const DURACAO_CULTO_MIN = 100;
  let YOUTUBE = 'https://www.youtube.com/@chamachurch';

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* =======================================================
     CONTEÚDO DO BANCO
     ======================================================= */
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => {
    const s = String(u ?? '').trim();
    if (!s) return '';
    return /^(https?:\/\/|mailto:|tel:|#|\/|\.\/|assets\/)/i.test(s) ? s : '';
  };
  const linkAttrs = (u) => {
    const url = safeUrl(u);
    if (!url) return 'href="#"';
    return /^https?:\/\//i.test(url) ? `href="${esc(url)}" target="_blank" rel="noopener"` : `href="${esc(url)}"`;
  };
  // posição escolhida no admin para a foto: vai no fim do link, ex.: foto.jpg#pos=50,30&z=1.25
  // (x e y = ponto da foto que fica no lugar, em %; z = quanto aproximar). Sem isso, a foto fica centralizada.
  const photoPos = (url) => {
    const m = String(url || '').match(/#pos=(\d{1,3}(?:\.\d+)?),(\d{1,3}(?:\.\d+)?)(?:&z=(\d(?:\.\d+)?))?$/);
    if (!m) return null;
    return { x: Math.min(100, +m[1]), y: Math.min(100, +m[2]), z: Math.min(4, Math.max(1, +(m[3] || 1))) };
  };
  const photoStyle = (url) => {
    const p = photoPos(url);
    return p ? ` style="object-position:${p.x}% ${p.y}%;transform-origin:${p.x}% ${p.y}%;--z:${p.z}"` : '';
  };
  const img = (url, extra = 'loading="lazy"') => {
    const u = safeUrl(url);
    return u ? `<img src="${esc(u)}" alt="" ${extra}${photoStyle(u)} onerror="this.remove()">` : '';
  };

  async function fetchTable(path, signal) {
    const res = await fetch(`${CFG.supabaseUrl.replace(/\/$/, '')}/rest/v1/${path}`, {
      headers: { apikey: CFG.supabaseKey, Accept: 'application/json' },
      signal,
    });
    if (!res.ok) throw new Error(`${path}: ${res.status}`);
    return res.json();
  }

  async function loadContent() {
    if (!CFG.supabaseUrl || !CFG.supabaseKey) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    try {
      const order = 'select=*&order=position.asc';
      const [settings, slides, events, ministries, units] = await Promise.all([
        fetchTable('settings?select=data&id=eq.1', ctrl.signal),
        fetchTable(`slides?${order}`, ctrl.signal),
        fetchTable(`events?${order}`, ctrl.signal),
        fetchTable(`ministries?${order}`, ctrl.signal),
        fetchTable(`units?${order}`, ctrl.signal),
      ]);
      return { settings: settings[0]?.data || {}, slides, events, ministries, units };
    } catch (err) {
      console.warn('Conteúdo do banco indisponível; usando o conteúdo fixo.', err);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function renderSlides(list) {
    const vp = $('.hero__viewport');
    if (!vp || !list?.length) return;
    $$('[data-slide]', vp).forEach((n) => n.remove());
    const btn = (label, url, cls) => (label ? `<a class="btn ${cls} btn--wide" ${linkAttrs(url)}>${esc(label)}</a>` : '');
    const html = list.map((s, i) => `
      <article class="slide${i === 0 ? ' is-active' : ''}" aria-roledescription="slide" aria-label="${i + 1} de ${list.length}" data-slide>
        <div class="slide__media">${img(s.image_url, i === 0 ? 'fetchpriority="high"' : 'loading="lazy"')}</div>
        <div class="slide__content">
          <div class="slide__text">
            ${i === 0 ? `<h1>${esc(s.title)}</h1>` : `<h2>${esc(s.title)}</h2>`}
            ${s.subtitle ? `<p>${esc(s.subtitle)}</p>` : ''}
          </div>
          <div class="slide__ctas">${btn(s.btn1_label, s.btn1_url, 'btn--white')}${btn(s.btn2_label, s.btn2_url, 'btn--gray')}</div>
        </div>
      </article>`).join('');
    vp.insertAdjacentHTML('afterbegin', html);
  }

  function renderEvents(list) {
    const track = $('[data-track]');
    if (!track || !list?.length) return;
    track.innerHTML = list.map((e) => `
      <a class="ccard" ${linkAttrs(e.link_url)}>
        <span class="ccard__media">${img(e.image_url)}</span>
        <span class="ccard__title">${esc(e.title)}</span>
        ${e.subtitle ? `<span class="ccard__sub">${esc(e.subtitle)}</span>` : ''}
      </a>`).join('');
  }

  function renderMinistries(list) {
    const grid = $('.family');
    if (!grid || !list?.length) return;
    grid.innerHTML = list.map((m) => `
      <a class="fcard${m.size === 'third' ? ' fcard--third' : ''}" ${linkAttrs(m.link_url)}>
        <span class="fcard__media">${img(m.image_url)}</span>
        <span class="fcard__body"><span class="fcard__label">${esc(m.label)}</span><h3 class="fcard__title">${esc(m.title)}</h3></span>
        <span class="btn btn--gray">Saiba mais</span>
      </a>`).join('');
  }

  function renderUnits(list) {
    const grid = $('.units');
    if (!grid || !list?.length) return;
    grid.innerHTML = list.map((u) => `
      <article class="unit">
        ${u.label ? `<p class="unit__label">${esc(u.label)}</p>` : ''}
        <h3>${esc(u.name)}</h3>
        ${u.times?.length ? `<ul class="times">${u.times.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
        ${u.note ? `<p class="unit__note">${esc(u.note)}</p>` : ''}
        <div class="addr">
          <svg class="i"><use href="#i-pin"/></svg>
          <p>${esc(u.address1)}${u.address2 ? `<br>${esc(u.address2)}` : ''}</p>
        </div>
        ${safeUrl(u.maps_url) ? `<a class="btn btn--white" ${linkAttrs(u.maps_url)}>Como chegar</a>` : ''}
      </article>`).join('');

    const foot = $('[data-footer-units]');
    if (foot) {
      $$('li:not([data-footer-phone])', foot).forEach((li) => li.remove());
      foot.insertAdjacentHTML('afterbegin', list.map((u) =>
        `<li><strong>${esc(u.name.replace(/^Chama\s+/i, ''))}</strong><br>${esc(u.address1)}</li>`).join(''));
    }
  }

  function formatPhone(digits) {
    const d = String(digits).replace(/\D/g, '').replace(/^55/, '');
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return d;
  }

  function renderSettings(s) {
    if (!s) return;
    // textos simples
    $$('[data-s]').forEach((el) => {
      const v = s[el.dataset.s];
      if (typeof v === 'string' && v.trim()) el.textContent = v;
    });
    // foto dos fundadores
    $$('[data-s-img]').forEach((el) => {
      const url = safeUrl(s[el.dataset.sImg]);
      if (url) el.innerHTML = img(url);
    });
    // números da seção "Quem somos"
    const stats = $('[data-stats]');
    if (stats && Array.isArray(s.stats) && s.stats.length) {
      stats.innerHTML = s.stats.map((x) => `<div><dt>${esc(x.value)}</dt><dd>${esc(x.label)}</dd></div>`).join('');
    }
    // PIX
    if (s.pix_key) $$('[data-copy]').forEach((b) => { b.dataset.copy = s.pix_key; });
    // cartão (link de pagamento configurado no admin)
    const cardUrl = safeUrl(s.card_url);
    const cardLink = $('[data-card-link]');
    if (cardLink && /^https?:\/\//i.test(cardUrl)) {
      cardLink.href = cardUrl;
      cardLink.hidden = false;
      const st = $('[data-card-status]');
      if (st) st.textContent = 'Pagamento seguro pelo link da igreja.';
    }
    // WhatsApp em todos os botões
    const wa = String(s.whatsapp || '').replace(/\D/g, '');
    if (wa) {
      $$('a[href*="wa.me/"]').forEach((a) => { a.href = a.href.replace(/wa\.me\/\d+/, `wa.me/${wa}`); });
      $$('[data-phone]').forEach((a) => { a.textContent = formatPhone(wa); });
    }
    // redes sociais
    const swap = (pattern, url) => {
      const u = safeUrl(url);
      if (u) $$(`a[href*="${pattern}"]`).forEach((a) => {
        if (pattern === 'youtube.com' && /\/streams|\/watch|youtu\.be/.test(a.getAttribute('href'))) return;
        a.href = u;
      });
    };
    swap('instagram.com', s.instagram_url);
    swap('facebook.com', s.facebook_url);
    if (safeUrl(s.youtube_url)) { swap('youtube.com', s.youtube_url); YOUTUBE = s.youtube_url; }
    // horários do aviso
    if (Array.isArray(s.cultos) && s.cultos.length) {
      CULTOS = s.cultos
        .map((c) => ({ dia: +c.dia, hora: +c.hora, minuto: +c.minuto || 0 }))
        .filter((c) => c.dia >= 0 && c.dia <= 6 && c.hora >= 0 && c.hora <= 23);
    }
  }

  function applyContent(c) {
    if (!c) return;
    renderSlides(c.slides);
    renderEvents(c.events);
    renderMinistries(c.ministries);
    renderUnits(c.units);
    renderSettings(c.settings); // por último: ajusta links de WhatsApp/redes nos cards criados acima
  }

  /* =======================================================
     INTERAÇÕES
     ======================================================= */

  function initDrawer() {
    const drawer = $('#drawer');
    const menuBtn = $('.menu-btn');
    if (!drawer || !menuBtn) return;
    const setDrawer = (open) => {
      drawer.classList.toggle('is-open', open);
      drawer.setAttribute('aria-hidden', String(!open));
      drawer.inert = !open;
      menuBtn.setAttribute('aria-expanded', String(open));
      document.body.classList.toggle('no-scroll', open);
      if (open) $('.drawer__nav a', drawer)?.focus();
    };
    setDrawer(false);
    menuBtn.addEventListener('click', () => setDrawer(true));
    $$('[data-drawer-close]', drawer).forEach((el) => el.addEventListener('click', () => { setDrawer(false); menuBtn.focus(); }));
    $$('.drawer__nav a, .drawer__foot a', drawer).forEach((a) => a.addEventListener('click', () => setDrawer(false)));
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && drawer.classList.contains('is-open')) { setDrawer(false); menuBtn.focus(); }
    });
  }

  function initNotice() {
    const notice = $('[data-notice]');
    if (!notice) return;
    try { if (sessionStorage.getItem('chama-aviso') === 'fechado') { notice.remove(); return; } } catch { /* sem storage */ }
    $('[data-notice-close]', notice)?.addEventListener('click', () => {
      notice.remove();
      try { sessionStorage.setItem('chama-aviso', 'fechado'); } catch { /* sem storage */ }
    });

    const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
    const fmtHora = (d) => (d.getMinutes() ? `${d.getHours()}h${String(d.getMinutes()).padStart(2, '0')}` : `${d.getHours()}h`);
    const nextTitle = $('[data-next-title]', notice);
    const nextCta = $('[data-next-cta]', notice);

    function proximoCulto(now) {
      let melhor = null;
      for (const c of CULTOS) {
        for (let add = -1; add <= 7; add++) {
          const inicio = new Date(now);
          inicio.setDate(now.getDate() + add);
          if (inicio.getDay() !== c.dia) continue;
          inicio.setHours(c.hora, c.minuto, 0, 0);
          const fim = new Date(inicio.getTime() + DURACAO_CULTO_MIN * 60000);
          if (fim <= now) continue;
          if (!melhor || inicio < melhor.inicio) melhor = { inicio, aoVivo: inicio <= now };
        }
      }
      return melhor;
    }
    function nomeDoDia(d, now) {
      const a = new Date(now); a.setHours(0, 0, 0, 0);
      const b = new Date(d); b.setHours(0, 0, 0, 0);
      const diff = Math.round((b - a) / 86400000);
      if (diff === 0) return 'hoje';
      if (diff === 1) return 'amanhã';
      return DIAS[d.getDay()];
    }
    function render() {
      if (!document.contains(nextTitle)) return;
      const now = new Date();
      const p = proximoCulto(now);
      if (!p) return;
      if (p.aoVivo) {
        nextTitle.textContent = `Ao vivo agora: culto das ${fmtHora(p.inicio)}`;
        nextCta.textContent = 'Assistir ao vivo';
        nextCta.href = YOUTUBE;
        nextCta.target = '_blank';
        nextCta.rel = 'noopener';
      } else {
        nextTitle.textContent = `Próximo culto: ${nomeDoDia(p.inicio, now)} às ${fmtHora(p.inicio)}`;
        nextCta.textContent = 'Planeje sua visita';
        nextCta.href = '#visite';
        nextCta.removeAttribute('target');
      }
    }
    render();
    setInterval(render, 60000);
  }

  function makeDots(container, count, label, onPick) {
    if (!container) return [];
    container.innerHTML = '';
    if (count < 2) return [];
    return Array.from({ length: count }, (_, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dot';
      b.setAttribute('aria-label', `${label} ${i + 1}`);
      b.addEventListener('click', () => onPick(i));
      container.append(b);
      return b;
    });
  }

  function initHero() {
    const hero = $('[data-hero]');
    if (!hero) return;
    const slides = $$('[data-slide]', hero);
    if (!slides.length) return;
    let idx = 0;
    let timer = 0;
    const dots = makeDots($('[data-hero-dots]'), slides.length, 'Destaque', (i) => { go(i); restart(); });
    $$('.hero__arrow', hero).forEach((a) => { a.hidden = slides.length < 2; });

    function go(i) {
      idx = (i + slides.length) % slides.length;
      slides.forEach((s, k) => {
        const on = k === idx;
        s.classList.toggle('is-active', on);
        s.inert = !on;
        s.setAttribute('aria-hidden', String(!on));
      });
      dots.forEach((d, k) => d.setAttribute('aria-current', String(k === idx)));
    }
    const restart = () => {
      clearInterval(timer);
      if (!reduceMotion && slides.length > 1) timer = setInterval(() => go(idx + 1), 7000);
    };

    $('[data-hero-prev]', hero)?.addEventListener('click', () => { go(idx - 1); restart(); });
    $('[data-hero-next]', hero)?.addEventListener('click', () => { go(idx + 1); restart(); });
    hero.addEventListener('mouseenter', () => clearInterval(timer));
    hero.addEventListener('mouseleave', restart);
    hero.addEventListener('focusin', () => clearInterval(timer));
    hero.addEventListener('focusout', restart);

    let startX = null;
    hero.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') startX = e.clientX; });
    hero.addEventListener('pointerup', (e) => {
      if (startX === null) return;
      const dx = e.clientX - startX;
      startX = null;
      if (Math.abs(dx) > 50) { go(idx + (dx < 0 ? 1 : -1)); restart(); }
    });

    go(0);
    restart();
  }

  function initCarousels() {
    $$('[data-carousel]').forEach((wrap) => {
      const track = $('[data-track]', wrap);
      const cards = [...track.children];
      if (!cards.length) return;
      const section = wrap.closest('section');
      let current = 0;
      const dots = makeDots($('[data-dots]', section), cards.length, 'Item', (i) => center(i));
      $$('.carousel__arrow', wrap).forEach((a) => { a.hidden = cards.length < 2; });

      function center(i, instant = false) {
        current = (i + cards.length) % cards.length;
        const c = cards[current];
        const left = c.offsetLeft + c.offsetWidth / 2 - track.clientWidth / 2;
        track.scrollTo({ left, behavior: instant || reduceMotion ? 'auto' : 'smooth' });
        mark();
      }
      function mark() {
        dots.forEach((d, k) => d.setAttribute('aria-current', String(k === current)));
      }
      function closest() {
        const mid = track.scrollLeft + track.clientWidth / 2;
        let best = 0, dist = Infinity;
        cards.forEach((c, k) => {
          const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid);
          if (d < dist) { dist = d; best = k; }
        });
        return best;
      }

      $('[data-prev]', wrap)?.addEventListener('click', () => center(current - 1));
      $('[data-next]', wrap)?.addEventListener('click', () => center(current + 1));
      let raf = 0;
      track.addEventListener('scroll', () => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => { current = closest(); mark(); });
      }, { passive: true });
      window.addEventListener('resize', () => center(current, true));

      // começa no 2º card para mostrar os vizinhos dos dois lados
      requestAnimationFrame(() => center(cards.length > 2 ? 1 : 0, true));
    });
  }

  function initCopy() {
    $$('[data-copy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const text = btn.dataset.copy;
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.append(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        const label = $('span', btn);
        const icon = $('use', btn);
        label.textContent = 'Copiado!';
        icon.setAttribute('href', '#i-check');
        clearTimeout(btn._t);
        btn._t = setTimeout(() => {
          label.textContent = 'Copiar chave';
          icon.setAttribute('href', '#i-copy');
        }, 2200);
      });
    });
  }

  /* =======================================================
     INÍCIO
     ======================================================= */
  initDrawer();
  $$('[data-year]').forEach((el) => { el.textContent = new Date().getFullYear(); });

  loadContent().then((content) => {
    applyContent(content);
    initNotice();
    initHero();
    initCarousels();
    initCopy();
  });
})();
