/* =========================================================
   Bíblia · Chama Church
   Texto: Bible Brain (NTLH, NAA, NVT) e YouVersion (NVI e outras, só texto).
   Áudio narrado: Bible Brain (Faith Comes By Hearing), via função no Supabase
   que guarda a chave em segredo. O áudio é sempre da mesma versão do texto:
   só NTLH, NAA e NVT têm o botão de ouvir funcionando direto.
   Versículo do dia (referência e imagem): YouVersion.
   Marcações, anotações e histórico salvos na Área do Membro.
   ========================================================= */
(() => {
  'use strict';

  const CFG = window.CHAMA_CONFIG || {};
  const BIB = window.CHAMA_BIBLIA;
  const API = 'https://api.youversion.com/v1';
  const KEY = CFG.bibleKey;
  const SB = CFG.supabaseUrl ? `${CFG.supabaseUrl.replace(/\/$/, '')}/rest/v1` : '';
  const FONT_SIZES = [17, 19, 21, 24, 27];
  const COLOR_NAME = { amarelo: 'Amarelo', verde: 'Verde', azul: 'Azul', rosa: 'Rosa', laranja: 'Laranja', vermelho: 'Vermelho', roxo: 'Roxo', turquesa: 'Turquesa', marrom: 'Marrom', cinza: 'Cinza' };
  const EXTRA_COLORS = new Set(['laranja', 'vermelho', 'roxo', 'turquesa', 'marrom', 'cinza']); // aparecem ao tocar no "+"

  // versões com texto e áudio narrado da MESMA versão (AT = Antigo, NT = Novo Testamento)
  // headingsRead: se o narrador lê os títulos de seção (usado só quando um capítulo não tem tempos medidos)
  const BB = {
    ntlh: { abbr: 'NTLH', title: 'Nova Tradução na Linguagem de Hoje', org: 'Sociedade Bíblica do Brasil', text: { AT: 'PORNLHO_ET-json', NT: 'PORNLHN_ET-json' }, audio: { AT: 'PO1NLHO1DA', NT: 'PO1NLHN1DA' } },
    naa: { abbr: 'NAA', title: 'Nova Almeida Atualizada', org: 'Sociedade Bíblica do Brasil', text: { AT: 'PORBBSO_ET-json', NT: 'PORBBSN_ET-json' }, audio: { AT: 'PORBBSO1DA', NT: 'PORBBSN1DA' } },
    nvt: { abbr: 'NVT', title: 'Nova Versão Transformadora', org: 'Editora Mundo Cristão', text: { AT: 'PORTHFO_ET-json', NT: 'PORTHFN_ET-json' }, audio: { AT: 'PORTHFO1DA', NT: 'PORTHFN1DA' }, headingsRead: false },
  };
  // as outras versões (NVI etc.) vêm da YouVersion, identificadas por número, e são só para leitura
  const isBB = (v) => typeof v === 'string' && !!BB[v];
  const parseVer = (x) => (x == null || x === '' ? null : /^\d+$/.test(String(x)) ? +x : (BB[String(x).toLowerCase()] ? String(x).toLowerCase() : null));

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id) => `<svg class="b-ico" aria-hidden="true"><use href="#${id}"/></svg>`;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sem storage */ } },
  };
  const verseNum = (v) => parseInt(String(v), 10);
  const fmtDate = (iso) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/\./g, '');

  const textEl = $('[data-text]');
  document.documentElement.style.scrollBehavior = 'auto';
  const panelBody = $('[data-panel-body]');
  const state = {
    version: parseVer(CFG.bibleVersion) ?? 'ntlh',
    versions: null,
    book: null,
    chapter: 1,
    meta: {},
    cache: new Map(),
    selected: new Set(),
    selCtx: null,        // seleção numa leitura do plano: { root, chapter, title } (null = capítulo da Bíblia)
    dayMarks: new Map(), // marcações dos capítulos que aparecem no dia do plano
    dayNotes: new Map(), // anotações dos capítulos que aparecem no dia do plano
    footnotes: [],
    outline: [],
    marks: [],
    notes: [],
    history: null,
    historyEnd: false,
    plans: null,         // planos publicados pela igreja (null = carregando)
    planDetail: null,    // plano aberto (dias, estudo, leituras e progresso)
    planDetailId: null,  // plano mostrado no painel
    dayView: null,       // { planId, day } quando um dia do plano está aberto
    reading: null,       // leitura de um plano aberta na Bíblia: { planId, day, part, ref }
    tab: store.get('chama-biblia-aba', 'explorar'),
    member: store.get('chama-membro', null),
  };
  const logged = () => !!state.member?.token;

  function toast(text, isError = false) {
    const el = $('[data-toast]');
    el.textContent = text;
    el.classList.toggle('is-error', isError);
    el.classList.add('is-on');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.classList.remove('is-on'), 2800);
  }

  /* =======================================================
     API DA BÍBLIA
     ======================================================= */
  async function yv(path) {
    let res;
    try {
      res = await fetch(API + path, { headers: { 'X-YVP-App-Key': KEY } });
    } catch {
      throw new Error('Não foi possível carregar agora. Verifique a internet ou tente de novo em alguns segundos.');
    }
    if (res.status === 404) throw new Error('Este capítulo não está disponível nesta versão.');
    if (res.status === 403) throw new Error('Esta versão da Bíblia não está liberada.');
    if (!res.ok) throw new Error('Não foi possível carregar o texto agora. Tente de novo.');
    return res.json();
  }

  async function publicRpc(name, body) {
    const res = await fetch(`${SB}/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: CFG.supabaseKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('rede');
    return res.json();
  }

  async function loadChapter(v, usfm) {
    const key = `${v}:${usfm}`;
    if (state.cache.has(key)) return state.cache.get(key);
    let html;
    if (isBB(v)) {
      const [bookId, ch] = usfm.split('.');
      const book = BIB.byId(bookId);
      let r;
      try { r = await publicRpc('bible_brain', { p_kind: 'text', p_fileset: BB[v].text[book.testament], p_book: bookId, p_chapter: +ch }); }
      catch { throw new Error('Não foi possível carregar agora. Verifique a internet e tente de novo.'); }
      if (!r.ok) throw new Error(r.error === 'nao_encontrado' ? 'Este capítulo não está disponível nesta versão.' : 'Não foi possível carregar o texto agora. Tente de novo.');
      let doc;
      try { doc = await (await fetch(r.url)).json(); } catch { throw new Error('Não foi possível carregar o texto agora. Tente de novo.'); }
      html = sofriaToHtml(doc, +ch);
    } else {
      const d = await yv(`/bibles/${v}/passages/${usfm}?format=html&include_headings=true&include_notes=true`);
      html = d.content || '';
    }
    state.cache.set(key, html);
    return html;
  }

  // nome e direitos autorais da versão
  async function versionInfo(v) {
    if (state.meta[v]) return state.meta[v];
    if (isBB(v)) {
      let copyright = '';
      try { copyright = (await publicRpc('bible_brain', { p_kind: 'copyright', p_fileset: BB[v].text.NT })).copyright || ''; } catch { /* sem direitos */ }
      state.meta[v] = { abbr: BB[v].abbr, copyright };
    } else {
      const m = await yv(`/bibles/${v}`);
      state.meta[v] = { abbr: m.localized_abbreviation || m.abbreviation || 'Bíblia', copyright: m.copyright || m.promotional_content || '' };
    }
    return state.meta[v];
  }
  const verAbbr = () => (isBB(state.version) ? BB[state.version].abbr : state.meta[state.version]?.abbr || $('[data-version-label]').textContent || 'Bíblia');

  // converte o texto do Bible Brain (formato "sofria", com títulos e parágrafos) no mesmo HTML da YouVersion
  const PCLASS = {
    'usfm:p': 'p', 'usfm:m': 'm', 'usfm:pi': 'pi', 'usfm:pi1': 'pi', 'usfm:mi': 'mi', 'usfm:nb': 'nb', 'usfm:pm': 'pm', 'usfm:pc': 'p',
    'usfm:q': 'q1', 'usfm:q1': 'q1', 'usfm:q2': 'q2', 'usfm:q3': 'q3', 'usfm:qm': 'q1', 'usfm:qm1': 'q1', 'usfm:qc': 'q1',
    'usfm:li': 'li1', 'usfm:li1': 'li1', 'usfm:li2': 'li2', 'usfm:b': 'b', 'usfm:d': 'd', 'usfm:sp': 'd', 'usfm:qa': 'd',
    'usfm:s': 's1', 'usfm:s1': 's1', 'usfm:s2': 's2', 'usfm:s3': 's2', 'usfm:ms': 'ms', 'usfm:ms1': 'ms', 'usfm:mr': 'mr', 'usfm:r': 'r', 'usfm:cl': 'cl',
  };
  const HEAD_CLASSES = new Set(['s1', 's2', 'ms', 'mr', 'r', 'cl']);
  function sofriaToHtml(doc, chapter) {
    let verse = 0;
    const inline = (content) => (content || []).map((item) => {
      if (typeof item === 'string') return esc(item);
      if (!item || typeof item !== 'object') return '';
      if (item.type === 'mark') return item.subtype === 'verses_label' ? `<span class="yv-vlbl">${esc(item.atts?.number)}</span>` : '';
      if (item.type === 'wrapper') {
        if (item.subtype === 'verses') {
          const labeled = (item.content || []).some((c) => c && c.type === 'mark' && c.subtype === 'verses_label');
          if (labeled) verse = item.atts?.number || verse;
          return (labeled ? `<span class="yv-v" v="${esc(item.atts?.number)}"></span>` : '') + inline(item.content);
        }
        if (item.subtype === 'chapter') return inline(item.content);
        const cls = String(item.subtype || '').replace(/^usfm:/, '').replace(/[^a-z0-9]/gi, '');
        return `<span class="${cls}">${inline(item.content)}</span>`;
      }
      if (item.type === 'graft' && item.sequence?.type === 'footnote') {
        const txt = (item.sequence.blocks || []).map((b) => inline(b.content)).join(' ');
        return `<span class="yv-n f"><span class="fr">${chapter}.${esc(verse)} </span><span class="ft">${txt}</span></span>`;
      }
      return '';
    }).join('');
    let html = '';
    for (const block of doc?.sequence?.blocks || []) {
      if (block.type === 'graft') {
        if (block.sequence?.type === 'heading') {
          (block.sequence.blocks || []).forEach((b) => { html += `<div class="${PCLASS[b.subtype] || 's1'} yv-h">${inline(b.content)}</div>`; });
        }
        continue;
      }
      if (block.type !== 'paragraph') continue;
      const cls = PCLASS[block.subtype] || 'p';
      if (cls === 'b') { html += '<div class="b"></div>'; continue; }
      html += `<div class="${cls}${HEAD_CLASSES.has(cls) ? ' yv-h' : ''}">${inline(block.content)}</div>`;
    }
    return html;
  }

  const ALLOWED = new Set(['DIV', 'SPAN', 'P', 'BR', 'SUP', 'SUB', 'I', 'EM', 'B', 'STRONG']);
  const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'IMG', 'SVG', 'FORM', 'INPUT', 'BUTTON']);
  function sanitize(html) {
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    const root = doc.body.firstElementChild;
    $$('*', root).forEach((el) => {
      if (!el.isConnected) return;
      if (DROP.has(el.tagName)) { el.remove(); return; }
      if (!ALLOWED.has(el.tagName)) { el.replaceWith(...el.childNodes); return; }
      [...el.attributes].forEach((a) => { if (a.name !== 'class' && a.name !== 'v') el.removeAttribute(a.name); });
    });
    return root;
  }

  // notas da tradução: tira do texto, guarda para o painel e deixa um marcador (a, b, c…)
  function extractFootnotes(root) {
    const notes = [];
    $$('.yv-n', root).forEach((n) => {
      const ref = ($('.fr', n)?.textContent || '').trim();
      $('.fr', n)?.remove();
      const parts = [...n.childNodes].map((c) => {
        const t = esc(c.textContent);
        return c.nodeType === 1 && /\bfq/.test(c.className) ? `<em>${t}</em>` : t;
      }).join('');
      const letter = String.fromCharCode(97 + (notes.length % 26));
      notes.push({ letter, ref, html: parts.trim(), verse: verseNum(ref.split('.')[1] || ref.split(':')[1] || '') || null });
      const mark = document.createElement('sup');
      mark.className = 'b-fn';
      mark.dataset.fn = String(notes.length - 1);
      mark.textContent = letter;
      mark.setAttribute('role', 'button');
      mark.setAttribute('tabindex', '0');
      mark.setAttribute('aria-label', `Nota de estudo ${letter}`);
      n.replaceWith(mark);
    });
    return notes;
  }

  // envolve o texto de cada versículo num <span class="v" data-v="N">
  function wrapVerses(root) {
    let current = null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    const texts = [];
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeType === 1) {
        if (node.classList.contains('yv-v')) current = node.getAttribute('v');
        else if (node.classList.contains('yv-vlbl') && current) node.dataset.v = current;
      } else if (current && node.nodeValue.trim() && !node.parentElement.closest('.yv-h, .yv-vlbl, .d, .r, .cl, .b-fn')) {
        texts.push([node, current]);
      }
    }
    texts.forEach(([t, v]) => {
      const span = document.createElement('span');
      span.className = 'v';
      span.dataset.v = v;
      t.parentNode.insertBefore(span, t);
      span.appendChild(t);
    });
  }

  // títulos de seção → "Neste capítulo"
  function buildOutline(root) {
    const all = $$('.yv-h, .yv-v', root);
    return all.map((el, i) => {
      if (!el.classList.contains('yv-h') || el.classList.contains('cl') || el.classList.contains('r')) return null;
      const next = all.slice(i + 1).find((x) => x.classList.contains('yv-v'));
      return { title: el.textContent.trim(), verse: next ? verseNum(next.getAttribute('v')) : null };
    }).filter((x) => x && x.title);
  }

  const verseText = (v) => $$(`.v[data-v="${CSS.escape(String(v))}"]`, textEl).map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim();
  const versesInOrder = () => [...new Set($$('.v', textEl).map((n) => n.dataset.v))];

  /* =======================================================
     NAVEGAÇÃO
     ======================================================= */
  function neighbor(dir) {
    const { book, chapter } = state;
    if (dir < 0) {
      if (chapter > 1) return { book, chapter: chapter - 1 };
      const prev = BIB.BOOKS[book.index - 1];
      return prev ? { book: prev, chapter: prev.chapters } : null;
    }
    if (chapter < book.chapters) return { book, chapter: chapter + 1 };
    const next = BIB.BOOKS[book.index + 1];
    return next ? { book: next, chapter: 1 } : null;
  }

  function updateNav() {
    if (state.dayView && state.planDetail) {
      const n = state.planDetail.days.length;
      $('[data-prev]').disabled = state.dayView.day <= 1;
      $('[data-next]').disabled = state.dayView.day >= n;
      return;
    }
    $('[data-prev]').disabled = !neighbor(-1);
    $('[data-next]').disabled = !neighbor(1);
  }

  const chapterId = () => `${state.book.id}.${state.chapter}`;
  const chapterTitle = () => `${state.book.name} ${state.chapter}`;

  async function go(book, chapter, { focus = null, focusTo = null, push = true, keepAudio = false } = {}) {
    if (!keepAudio) audio.stop();
    closeDay();
    state.book = book;
    state.chapter = chapter;
    state.selected.clear();
    state.selCtx = null;
    state.footnotes = [];
    state.outline = [];
    state.marks = [];
    state.notes = [];
    renderBar();

    const usfm = chapterId();
    $('[data-title]').textContent = chapterTitle();
    $('[data-ref-label]').textContent = chapterTitle();
    document.title = `${chapterTitle()} · Bíblia · Chama Church`;
    updateNav();
    renderPlanBar();

    const url = new URL(location.href);
    url.search = '';
    url.searchParams.set('r', usfm);
    url.searchParams.set('v', state.version);
    if (state.reading) {
      url.searchParams.set('plano', state.reading.planId);
      url.searchParams.set('dia', state.reading.day);
      url.searchParams.set('parte', state.reading.part);
    }
    try { history[push ? 'pushState' : 'replaceState'](null, '', url); } catch { /* ignora */ }
    store.set('chama-biblia', { v: state.version, r: usfm });

    textEl.innerHTML = '<p class="b-status">Carregando…</p>';
    renderPanel();
    if (push) window.scrollTo({ top: 0 });
    try {
      const html = await loadChapter(state.version, usfm);
      if (state.book !== book || state.chapter !== chapter) return;
      const root = sanitize(html);
      state.footnotes = extractFootnotes(root);
      wrapVerses(root);
      state.outline = buildOutline(root);
      textEl.innerHTML = '';
      textEl.append(root);
      await loadMemberChapter();
      await renderVersionInfo();
      renderPanel();
      if (focus) flash(String(focus), focusTo);
    } catch (err) {
      textEl.innerHTML = `<p class="b-status">${esc(err.message)}</p>`;
      await renderVersionInfo();
      renderPanel();
    }
  }

  function flash(v, to = null) {
    const a = verseNum(v);
    const b = Math.max(a, verseNum(to || v));
    const spans = $$('.v', textEl).filter((n) => { const k = verseNum(n.dataset.v); return k >= a && k <= b; });
    if (!spans.length) return;
    spans[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
    spans.forEach((s) => { s.classList.remove('is-flash'); void s.offsetWidth; s.classList.add('is-flash'); });
  }

  async function renderVersionInfo() {
    try {
      const meta = await versionInfo(state.version);
      $('[data-version-label]').textContent = meta.abbr;
      $('[data-copyright]').textContent = meta.copyright;
    } catch {
      $('[data-copyright]').textContent = '';
    }
  }

  /* =======================================================
     DADOS DO MEMBRO (marcações + anotações)
     ======================================================= */
  async function memberRpc(name, body) {
    const res = await fetch(`${SB}/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: CFG.supabaseKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: state.member?.token, ...body }),
    });
    if (!res.ok) throw new Error('rede');
    const r = await res.json();
    if (r && r.ok === false && r.error === 'sessao') {
      state.member = null;
      renderPanel();
      renderPlanBar();
    }
    return r;
  }

  async function loadMemberChapter() {
    if (!logged() || !SB) return;
    try {
      const r = await memberRpc('member_chapter', { p_chapter: chapterId() });
      if (!r.ok) return;
      state.marks = r.marks || [];
      state.notes = r.notes || [];
      paintMarks();
      paintNoteIndicators();
    } catch { /* lê sem marcações */ }
  }

  function paintMarks(root = textEl, marks = state.marks) {
    $$('.v[data-mark]', root).forEach((n) => delete n.dataset.mark);
    const byVerse = {};
    marks.forEach((m) => { byVerse[+m.usfm.split('.')[2]] = m.color; });
    $$('.v', root).forEach((n) => { const c = byVerse[verseNum(n.dataset.v)]; if (c) n.dataset.mark = c; });
  }

  function paintNoteIndicators(root = textEl, notes = state.notes) {
    $$('.b-note-ind', root).forEach((n) => n.remove());
    notes.forEach((note) => {
      const last = Math.max(...note.verses);
      const spans = $$('.v', root).filter((n) => verseNum(n.dataset.v) === last);
      const after = spans[spans.length - 1];
      if (!after) return;
      const ind = document.createElement('span');
      ind.className = 'b-note-ind';
      ind.dataset.note = note.id;
      ind.setAttribute('role', 'button');
      ind.setAttribute('tabindex', '0');
      ind.setAttribute('aria-label', 'Ver anotação');
      ind.innerHTML = icon('b-note');
      after.after(ind);
    });
  }

  /* =======================================================
     SELEÇÃO, MARCAR, COPIAR
     ======================================================= */
  function rangesLabel(list) {
    const nums = [...new Set(list.map(verseNum))].sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < nums.length; i++) {
      let j = i;
      while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
      out.push(i === j ? `${nums[i]}` : `${nums[i]}–${nums[j]}`);
      i = j;
    }
    return out.join(', ');
  }

  // onde está a seleção: no capítulo aberto (padrão) ou numa leitura do dia do plano (outro capítulo)
  const readerCtx = () => ({ root: textEl, chapter: chapterId(), title: chapterTitle() });
  const selRoot = () => state.selCtx?.root || textEl;
  const selChapter = () => state.selCtx?.chapter || chapterId();
  const selTitle = () => state.selCtx?.title || chapterTitle();
  const selVerseText = (v, root = selRoot()) => $$(`.v[data-v="${CSS.escape(String(v))}"]`, root).map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim();

  function toggleSel(v, ctx = null) {
    if ((state.selCtx?.root || null) !== (ctx?.root || null)) { clearSel(); state.selCtx = ctx; }
    if (state.selected.has(v)) state.selected.delete(v);
    else state.selected.add(v);
    const on = state.selected.has(v);
    $$(`[data-v="${CSS.escape(v)}"]`, selRoot()).forEach((n) => n.classList.toggle('is-sel', on));
    renderBar();
  }

  function clearSel() {
    state.selected.clear();
    $$('.is-sel').forEach((n) => n.classList.remove('is-sel'));
    state.selCtx = null;
    renderBar();
  }

  function renderBar() {
    const bar = $('[data-bar]');
    const sel = [...state.selected];
    bar.hidden = !sel.length;
    $('[data-bar-hint]').hidden = true;
    if (!sel.length) return;
    $('[data-sel-label]').textContent = `${selTitle()}:${rangesLabel(sel)}`;
    const colors = new Set(sel.map((v) => $(`.v[data-v="${CSS.escape(v)}"]`, selRoot())?.dataset.mark || ''));
    const same = colors.size === 1 ? [...colors][0] : null;
    $$('[data-color]', bar).forEach((b) => b.classList.toggle('is-on', !!same && b.dataset.color === same));
    if (same && EXTRA_COLORS.has(same)) showExtraColors(true, false);
  }

  // botão "+": mostra ou esconde as outras cores (vale para a barra e para a janela de anotação)
  let extraColors = store.get('chama-biblia-mais-cores', false) === true;
  function showExtraColors(on, remember = true) {
    extraColors = on;
    if (remember) store.set('chama-biblia-mais-cores', on);
    $$('[data-extra-colors]').forEach((el) => { el.hidden = !on; });
    $$('[data-more-colors]').forEach((b) => { b.setAttribute('aria-expanded', String(on)); b.title = on ? 'Menos cores' : 'Mais cores'; b.setAttribute('aria-label', b.title); b.innerHTML = icon(on ? 'b-minus' : 'b-plus'); });
  }

  function needLogin(what) {
    const hint = $('[data-bar-hint]');
    hint.innerHTML = `Para ${what}, entre na <a href="../membro/">Área do Membro</a>.`;
    hint.hidden = false;
  }

  async function setMarks(verses, color, ch = selChapter()) {
    const usfms = [...new Set(verses.map((v) => `${ch}.${verseNum(v)}`))];
    const r = await memberRpc('member_set_marks', { p_usfms: usfms, p_color: color || '', p_bible: typeof state.version === 'number' ? state.version : null });
    if (!r.ok) throw new Error(r.error);
    const nums = new Set(verses.map(verseNum));
    const now = new Date().toISOString();
    const apply = (list) => [
      ...list.filter((m) => !(m.usfm.startsWith(`${ch}.`) && nums.has(+m.usfm.split('.')[2]))),
      ...(color ? usfms.map((u) => ({ usfm: u, color, created_at: now })) : []),
    ];
    if (state.book && ch === chapterId()) { state.marks = apply(state.marks); paintMarks(); }
    if (state.dayMarks.has(ch)) { state.dayMarks.set(ch, apply(state.dayMarks.get(ch))); paintDayChapter(ch); }
    state.history = null;
  }

  async function markSelected(color) {
    const sel = [...state.selected];
    if (!sel.length) return;
    if (!logged()) { needLogin('salvar marcações'); return; }
    try {
      await setMarks(sel, color);
      toast(color ? 'Marcado. Está no seu histórico.' : 'Marcação removida.');
      clearSel();
      renderPanel();
    } catch (err) {
      if (String(err.message) === 'sessao') { needLogin('salvar marcações'); return; }
      toast('Não foi possível salvar. Tente de novo.', true);
    }
  }

  async function copySelected() {
    const sel = [...state.selected].sort((a, b) => verseNum(a) - verseNum(b));
    const text = sel.map((v) => selVerseText(v)).join(' ');
    const abbr = $('[data-version-label]').textContent;
    const out = `“${text}”\n${selTitle()}:${rangesLabel(sel)} (${abbr})`;
    try { await navigator.clipboard.writeText(out); } catch {
      const ta = document.createElement('textarea'); ta.value = out; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    toast('Versículo copiado.');
  }

  /* =======================================================
     ANOTAÇÕES
     ======================================================= */
  const noteDlg = $('[data-note-dlg]');
  let editing = null; // { id, verses, chapter, title, root }
  let noteColor = '';

  function setNoteColor(c) {
    noteColor = c || '';
    $$('[data-ncolor]', noteDlg).forEach((b) => b.classList.toggle('is-on', b.dataset.ncolor === noteColor));
    if (EXTRA_COLORS.has(noteColor)) showExtraColors(true, false);
  }

  function openNote(note, ctx = null) {
    if (!logged()) { needLogin('escrever anotações'); return; }
    const c = ctx || state.selCtx || readerCtx();
    const verses = note ? note.verses.map(String) : [...state.selected].sort((a, b) => verseNum(a) - verseNum(b));
    if (!verses.length) return;
    editing = { id: note?.id || null, verses: verses.map(verseNum), chapter: c.chapter, title: c.title, root: c.root };
    $('[data-note-title]').textContent = `${note ? 'Editar anotação' : 'Nova anotação'} · ${c.title}:${rangesLabel(verses)}`;
    $('[data-note-quote]').textContent = verses.map((v) => selVerseText(v, c.root)).join(' ') || c.title;
    $('[data-note-text]').value = note?.content || '';
    $('[data-note-delete]').hidden = !note;
    const markList = c.root === textEl ? state.marks : (state.dayMarks.get(c.chapter) || []);
    const existing = markList.find((m) => +m.usfm.split('.')[2] === editing.verses[0])?.color;
    setNoteColor(note ? note.color : existing || '');
    noteDlg.showModal();
    $('[data-note-text]').focus();
  }

  async function saveNote(e) {
    e.preventDefault();
    const content = $('[data-note-text]').value.trim();
    if (!content) { toast('Escreva alguma coisa antes de salvar.', true); return; }
    try {
      const r = await memberRpc('member_note_save', {
        p_id: editing.id, p_chapter: editing.chapter, p_verses: editing.verses, p_content: content, p_color: noteColor, p_bible: typeof state.version === 'number' ? state.version : null,
      });
      if (!r.ok) throw new Error(r.error);
      if (noteColor) await setMarks(editing.verses, noteColor, editing.chapter);
      noteDlg.close();
      clearSel();
      toast(editing.id ? 'Anotação atualizada.' : 'Anotação salva no seu histórico.');
      state.history = null;
      if (editing.root === textEl) {
        await loadMemberChapter();
        openPanel('anotacoes');
      } else {
        await loadDayChapter(editing.chapter);
      }
    } catch (err) {
      toast(String(err.message) === 'sessao' ? 'Sua sessão terminou. Entre de novo na Área do Membro.' : 'Não foi possível salvar. Tente de novo.', true);
    }
  }

  async function deleteNote(id) {
    if (!confirm('Excluir esta anotação?')) return;
    try {
      const r = await memberRpc('member_note_delete', { p_id: id });
      if (!r.ok) throw new Error(r.error);
      if (noteDlg.open) noteDlg.close();
      state.notes = state.notes.filter((n) => n.id !== id);
      state.dayNotes.forEach((list, ch) => { state.dayNotes.set(ch, list.filter((n) => n.id !== id)); paintDayChapter(ch); });
      state.history = null;
      paintNoteIndicators();
      renderPanel();
      toast('Anotação excluída.');
    } catch {
      toast('Não foi possível excluir. Tente de novo.', true);
    }
  }

  /* =======================================================
     PAINEL: EXPLORAR / ANOTAÇÕES
     ======================================================= */
  const isDesktop = () => window.matchMedia('(min-width: 1101px)').matches;
  function setPanel(open) {
    document.body.classList.toggle('has-panel', open);
    $('[data-panel-toggle]').setAttribute('aria-pressed', String(open));
    if (isDesktop()) store.set('chama-biblia-painel', open);
    if (open) renderPanel();
  }
  function openPanel(tab) {
    if (tab) { state.tab = tab; store.set('chama-biblia-aba', tab); }
    setPanel(true);
  }

  function renderPanel() {
    if (!document.body.classList.contains('has-panel')) return;
    $$('[data-ptab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.ptab === state.tab)));
    const same = panelBody.dataset.tab === state.tab;
    const top = panelBody.scrollTop;
    if (state.tab === 'anotacoes') renderNotesTab();
    else if (state.tab === 'plano') renderPlansTab();
    else renderExploreTab();
    panelBody.dataset.tab = state.tab;
    if (state.tab === 'plano') {
      if (same) panelBody.scrollTop = top;
      else {
        // só rola se a leitura atual estiver fora da parte visível da lista
        const row = $('.b-read.is-here', panelBody) || $('.b-read.is-today', panelBody);
        const y = row ? row.offsetTop - panelBody.offsetTop : 0;
        if (row && y > panelBody.clientHeight - 90) panelBody.scrollTop = y - panelBody.clientHeight / 2;
      }
    }
  }

  function renderExploreTab() {
    const outline = state.outline.length
      ? `<div class="b-outline">${state.outline.map((o) => `<button type="button" data-goto="${o.verse || ''}"><span>${esc(o.title)}</span>${o.verse ? `<small>v. ${o.verse}</small>` : ''}</button>`).join('')}</div>`
      : '<p class="b-sec__empty">Este capítulo não tem títulos de seção nesta versão.</p>';
    const notes = state.footnotes.length
      ? state.footnotes.map((n, i) => `<div class="b-fnote" data-fnote="${i}" data-goto="${n.verse || ''}"><strong>${esc(n.letter)}</strong>${n.verse ? `<strong>v. ${n.verse}</strong>` : ''}${n.html}</div>`).join('')
      : '<p class="b-sec__empty">Nenhuma nota de estudo neste capítulo.</p>';
    panelBody.innerHTML = `
      <section class="b-sec"><h3>Neste capítulo</h3>${outline}</section>
      <section class="b-sec"><h3>Notas de estudo</h3>${notes}<p class="b-attr">Notas da tradução ${esc($('[data-version-label]').textContent)}.</p></section>
      <section class="b-sec"><h3>Versículo do dia</h3><div data-votd><p class="b-sec__empty">Carregando…</p></div></section>`;
    $$('[data-goto]', panelBody).forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.goto) { flash(b.dataset.goto); if (!isDesktop()) setPanel(false); }
    }));
    renderVotd();
  }

  // texto de uma passagem ("JOS.1.8" ou "JHN.3.16-17") na versão atual
  async function passageText(usfm) {
    const [b, c, vv = ''] = usfm.split('.');
    const [from, to = from] = vv.split('-').map((x) => parseInt(x, 10));
    const root = sanitize(await loadChapter(state.version, `${b}.${c}`));
    extractFootnotes(root);
    wrapVerses(root);
    const text = $$('.v', root).filter((n) => { const k = verseNum(n.dataset.v); return k >= from && k <= to; })
      .map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim();
    if (!text) throw new Error('vazio');
    return { text, ref: `${BIB.label(`${b}.${c}.${from}`)}${to > from ? `–${to}` : ''} (${verAbbr()})` };
  }

  async function renderVotd() {
    const box = $('[data-votd]', panelBody);
    if (!box) return;
    try {
      const now = new Date();
      const day = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
      const cacheKey = `chama-votd-${now.getFullYear()}-${day}-${state.version}`;
      let v = store.get(cacheKey, null);
      if (!v) {
        const d = await yv(`/verse-of-the-days/${day}?language_ranges[]=pt`);
        const [p, img] = await Promise.all([
          passageText(d.passage_id),
          d.image_id ? yv(`/images/${encodeURIComponent(d.image_id)}`).catch(() => null) : null,
        ]);
        v = { usfm: d.passage_id, text: p.text, ref: p.ref, image: img?.image_url || '', attr: img?.attribution || '' };
        store.set(cacheKey, v);
      }
      const [b, c, vs] = v.usfm.split('.');
      if (!$('[data-votd]', panelBody)) return;
      $('[data-votd]', panelBody).innerHTML = `
        <div class="b-votd">
          ${v.image ? `<img src="${esc(v.image)}" alt="Arte do versículo do dia: ${esc(v.ref)}" loading="lazy">` : ''}
          <div class="b-votd__body">
            <p>${esc(v.text)}</p>
            <strong>${esc(v.ref)}</strong>
            <button class="btn btn--gray btn--sm" type="button" data-votd-go>Ler o capítulo</button>
            ${v.attr ? `<p class="b-attr">Imagem ${esc(v.attr)}</p>` : ''}
          </div>
        </div>`;
      $('[data-votd-go]', panelBody).addEventListener('click', () => {
        const book = BIB.byId(b);
        if (book) go(book, +c, { focus: +vs });
      });
    } catch {
      if ($('[data-votd]', panelBody)) $('[data-votd]', panelBody).innerHTML = '<p class="b-sec__empty">Não foi possível carregar o versículo do dia.</p>';
    }
  }

  function noteRef(chapter, verses) {
    const [b, c] = chapter.split('.');
    const book = BIB.byId(b);
    return `${book ? book.name : b} ${c}:${rangesLabel(verses.map(String))}`;
  }

  function renderNotesTab() {
    if (!logged()) {
      panelBody.innerHTML = `
        <div class="b-login">
          <p>Entre na Área do Membro para marcar versículos, escrever anotações e ver o seu histórico de leitura.</p>
          <a class="btn btn--white" href="../membro/">Entrar na Área do Membro</a>
        </div>`;
      return;
    }
    const notes = state.notes.map((n) => `
      <div class="b-item">
        <div class="b-item__head"><span class="b-dot${n.color ? ` b-dot--${esc(n.color)}` : ''}"></span><button type="button" class="b-item__ref" data-goto="${n.verses[0]}">${esc(noteRef(chapterId(), n.verses))}</button><span class="b-item__type">Anotação</span></div>
        <p>${esc(n.content)}</p>
        <div class="b-item__actions">
          <button type="button" data-edit="${esc(n.id)}">${icon('b-edit')}Editar</button>
          <button type="button" data-del="${esc(n.id)}">${icon('b-trash')}Excluir</button>
        </div>
      </div>`).join('');
    const marks = state.marks.slice().sort((a, b) => +a.usfm.split('.')[2] - +b.usfm.split('.')[2])
      .map((m) => `<button type="button" class="b-chip" data-goto="${m.usfm.split('.')[2]}"><span class="b-dot b-dot--${esc(m.color)}"></span>${esc(BIB.label(m.usfm))}</button>`).join('');
    panelBody.innerHTML = `
      <section class="b-sec"><h3>Neste capítulo</h3>
        ${notes || marks ? `${notes}${marks ? `<div class="b-chips">${marks}</div>` : ''}` : '<p class="b-sec__empty">Toque num versículo para marcar com uma cor ou escrever uma anotação.</p>'}
      </section>
      <section class="b-sec"><h3>Meu histórico</h3><div data-history><p class="b-sec__empty">Carregando…</p></div></section>`;
    $$('[data-goto]', panelBody).forEach((b) => b.addEventListener('click', () => { flash(b.dataset.goto); if (!isDesktop()) setPanel(false); }));
    $$('[data-edit]', panelBody).forEach((b) => b.addEventListener('click', () => openNote(state.notes.find((n) => n.id === b.dataset.edit))));
    $$('[data-del]', panelBody).forEach((b) => b.addEventListener('click', () => deleteNote(b.dataset.del)));
    renderHistory();
  }

  async function renderHistory(more = false) {
    try {
      if (!state.history || more) {
        const before = more && state.history?.length ? state.history[state.history.length - 1].at : null;
        const r = await memberRpc('member_bible_history', { p_before: before, p_limit: 30 });
        if (!r.ok) throw new Error(r.error);
        const items = r.items || [];
        state.history = more ? [...state.history, ...items] : items;
        state.historyEnd = items.length < 30;
      }
      const box = $('[data-history]', panelBody);
      if (!box) return;
      if (!state.history.length) { box.innerHTML = '<p class="b-sec__empty">Suas marcações e anotações vão aparecer aqui.</p>'; return; }
      box.innerHTML = state.history.map((h, i) => `
        <div class="b-item">
          <div class="b-item__head">
            <span class="b-dot${h.color ? ` b-dot--${esc(h.color)}` : ''}"></span>
            <button type="button" class="b-item__ref" data-h="${i}">${esc(noteRef(h.chapter, h.verses))}</button>
            <span class="b-item__type">${h.type === 'note' ? 'Anotação' : `Marcação${h.color ? ` · ${COLOR_NAME[h.color] || ''}` : ''}`} · ${fmtDate(h.at)}</span>
          </div>
          ${h.type === 'note' ? `<p>${esc(h.content)}</p>` : ''}
        </div>`).join('') + (state.historyEnd ? '' : '<button class="b-more" type="button" data-more>Ver mais</button>');
      $$('[data-h]', box).forEach((b) => b.addEventListener('click', () => {
        const h = state.history[+b.dataset.h];
        const [bk, ch] = h.chapter.split('.');
        const book = BIB.byId(bk);
        if (!book) return;
        if (book === state.book && +ch === state.chapter) flash(h.verses[0]);
        else go(book, +ch, { focus: h.verses[0] });
        if (!isDesktop()) setPanel(false);
      }));
      $('[data-more]', box)?.addEventListener('click', () => renderHistory(true));
    } catch {
      const box = $('[data-history]', panelBody);
      if (box) box.innerHTML = '<p class="b-sec__empty">Não foi possível carregar o histórico.</p>';
    }
  }

  /* =======================================================
     PLANOS DE LEITURA (como no app da Bíblia)
     A igreja monta os planos no admin. Cada dia tem um estudo e as leituras.
     Qualquer pessoa pode ler; quem entrou na Área do Membro começa o plano
     e conclui dia por dia (fica salvo).
     ======================================================= */
  const dayViewEl = $('[data-dayview]');
  const chapterEl = $('.b-chapter');
  const fmtDay = (iso, opts = { day: '2-digit', month: 'short' }) => new Date(iso).toLocaleDateString('pt-BR', opts).replace(/\./g, '');
  // posição da foto escolhida no admin (fim do link: #pos=x,y&z=zoom)
  const photoStyle = (url) => {
    const m = String(url || '').match(/#pos=(\d{1,3}(?:\.\d+)?),(\d{1,3}(?:\.\d+)?)(?:&z=(\d(?:\.\d+)?))?$/);
    if (!m) return '';
    const z = Math.min(4, Math.max(1, +(m[3] || 1)));
    return ` style="object-position:${+m[1]}% ${+m[2]}%;transform-origin:${+m[1]}% ${+m[2]}%;--z:${z}"`;
  };
  let planHint = false; // o visitante fechou o aviso dos planos nesta visita
  try { planHint = sessionStorage.getItem('chama-biblia-plano-fechado') === '1'; } catch { /* sem storage */ }

  // estudo escrito no admin: parágrafos separados por linha em branco, **negrito**
  function studyHtml(text) {
    return String(text || '').replace(/\r/g, '').split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean)
      .map((x) => `<p>${esc(x).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>')}</p>`).join('');
  }
  const refLabel = (r) => BIB.parsePassage(r)?.label || r;
  // partes do dia: 0 = estudo (se houver), 1..n = leituras
  const dayParts = (d) => [...(String(d.study || '').trim() ? [0] : []), ...(d.readings || []).map((_, i) => i + 1)];
  const daySummary = (d) => [String(d.study || '').trim() ? 'Estudo' : '', ...(d.readings || []).map(refLabel)].filter(Boolean).join(' · ');
  const currentDay = () => state.planDetail?.days.find((x) => x.day === state.dayView?.day) || null;

  async function loadPlans() {
    if (!SB) return;
    try {
      const r = await publicRpc('plans_list', { p_token: state.member?.token || null });
      if (r.ok) {
        state.plans = r.plans || [];
        if (state.member && !r.member) state.member = null; // a sessão da Área do Membro terminou
      }
    } catch { /* sem planos por enquanto */ }
    if (state.plans === null) state.plans = [];
    renderPlanBar();
    if (state.tab === 'plano') renderPanel();
  }

  async function loadPlanDetail(id) {
    const r = await publicRpc('plan_get', { p_plan: id, p_token: state.member?.token || null });
    if (!r.ok) throw new Error(r.error === 'nao_encontrado' ? 'Este plano não está mais disponível.' : 'Não foi possível abrir o plano.');
    state.planDetail = { ...r, id };
    return state.planDetail;
  }

  // mostra um plano no painel (descrição, começar, lista de dias)
  async function showPlan(id) {
    state.planDetailId = id;
    if (state.planDetail?.id !== id) state.planDetail = null;
    openPanel('plano');
    if (!state.planDetail) {
      try { await loadPlanDetail(id); } catch (err) { toast(err.message, true); state.planDetailId = null; }
      renderPanel();
    }
  }

  // marca uma parte do dia (ou o dia inteiro, part = null)
  async function markDay(day, part, done) {
    if (!logged()) { toast('Entre na Área do Membro para salvar seu progresso.', true); return false; }
    try {
      const r = await memberRpc('member_plan_mark', { p_day: day.id, p_part: part, p_done: done });
      if (!r.ok) throw new Error(r.error);
      day.parts = r.parts || [];
      day.completed_at = r.completed_at;
      if (state.planDetail) {
        state.planDetail.started_at = state.planDetail.started_at || new Date().toISOString();
        state.planDetail.finished_at = r.finished_at;
      }
      loadPlans();
      if (state.tab === 'plano') renderPanel();
      return true;
    } catch (err) {
      toast(String(err.message) === 'sessao' ? 'Sua sessão terminou. Entre de novo na Área do Membro.' : 'Não foi possível salvar. Tente de novo.', true);
      return false;
    }
  }

  async function joinPlan(id, join) {
    try {
      const r = await memberRpc('member_plan_join', { p_plan: id, p_join: join });
      if (!r.ok) throw new Error(r.error);
      await loadPlanDetail(id);
      loadPlans();
      return true;
    } catch (err) {
      toast(String(err.message) === 'sessao' ? 'Sua sessão terminou. Entre de novo na Área do Membro.' : 'Não foi possível salvar. Tente de novo.', true);
      return false;
    }
  }

  /* ---------- aviso no topo do capítulo ---------- */
  function renderPlanBar() {
    const box = $('[data-plan]');
    if (state.dayView) { box.hidden = true; return; }
    const r = state.reading;
    if (r && state.book && r.ref.book.id === state.book.id && state.chapter >= r.ref.chapter && state.chapter <= r.ref.chapterTo) {
      const multi = r.ref.chapterTo > r.ref.chapter;
      box.hidden = false;
      box.innerHTML = `<div><small>Plano · ${esc(state.planDetail?.plan.title || '')} · Dia ${r.day}</small><strong>${esc(r.ref.label)}${multi ? ` · capítulo ${state.chapter - r.ref.chapter + 1} de ${r.ref.chapterTo - r.ref.chapter + 1}` : ''}</strong></div>
        <div class="b-plan__btns">
          ${logged() ? `<button class="btn btn--white btn--sm" type="button" data-plan-done>${icon('b-check')}Li, voltar ao dia</button>` : ''}
          <button class="btn btn--gray btn--sm" type="button" data-plan-back>${icon('b-left')}Voltar ao Dia ${r.day}</button>
        </div>`;
      $('[data-plan-back]', box).addEventListener('click', () => openDay(r.planId, r.day));
      $('[data-plan-done]', box)?.addEventListener('click', async () => {
        const day = state.planDetail?.days.find((x) => x.day === r.day);
        if (day && !(day.parts || []).includes(r.part)) await markDay(day, r.part, true);
        openDay(r.planId, r.day);
      });
      return;
    }
    state.reading = null;
    const plans = state.plans || [];
    const mine = plans.find((x) => x.started_at && !x.finished_at);
    if (planHint || !plans.length) { box.hidden = true; return; }
    const close = `<button class="b-plan__close" type="button" data-plan-hide aria-label="Fechar aviso" title="Fechar">${icon('b-close')}</button>`;
    box.hidden = false;
    if (mine) {
      box.innerHTML = `<div><small>Seu plano de leitura</small><strong>${esc(mine.title)} · Dia ${mine.next_day || 1} de ${mine.days}</strong></div>
        <div class="b-plan__btns"><button class="btn btn--white btn--sm" type="button" data-plan-go>Continuar</button>${close}</div>`;
      $('[data-plan-go]', box).addEventListener('click', () => openDay(mine.id, mine.next_day || 1));
    } else {
      box.innerHTML = `<div><small>Planos de leitura da igreja</small><strong>${esc(plans[0].title)}${plans.length > 1 ? ` e mais ${plans.length - 1}` : ''}</strong></div>
        <div class="b-plan__btns"><button class="btn btn--white btn--sm" type="button" data-plan-see>Ver planos</button>${close}</div>`;
      $('[data-plan-see]', box).addEventListener('click', () => { state.planDetailId = null; openPanel('plano'); });
    }
    $('[data-plan-hide]', box).addEventListener('click', () => {
      planHint = true;
      try { sessionStorage.setItem('chama-biblia-plano-fechado', '1'); } catch { /* sem storage */ }
      renderPlanBar();
    });
  }

  /* ---------- aba "Planos" do painel ---------- */
  function planCard(x) {
    const started = !!x.started_at;
    const pct = x.days ? Math.round((x.done / x.days) * 100) : 0;
    const meta = !started ? `${x.days} ${x.days === 1 ? 'dia' : 'dias'}`
      : x.finished_at ? `Concluído em ${fmtDay(x.finished_at)}` : `Dia ${x.next_day || 1} de ${x.days}`;
    return `
      <button type="button" class="b-plcard" data-pl-open="${esc(x.id)}">
        <span class="b-plcard__img">${x.image_url ? `<img src="${esc(x.image_url)}" alt="" loading="lazy"${photoStyle(x.image_url)}>` : icon('b-bible')}</span>
        <span class="b-plcard__body">
          <strong>${esc(x.title)}</strong>
          <small>${esc(meta)}</small>
          ${started ? `<span class="b-progress__bar"><span style="width:${pct}%"></span></span>` : ''}
        </span>
      </button>`;
  }

  function renderPlansTab() {
    if (state.planDetailId) { renderPlanDetail(); return; }
    if (state.plans === null) { panelBody.innerHTML = '<p class="b-sec__empty">Carregando os planos…</p>'; return; }
    if (!state.plans.length) {
      panelBody.innerHTML = '<section class="b-sec"><h3>Planos de leitura</h3><p class="b-sec__empty">A igreja ainda não publicou planos de leitura.</p></section>';
      return;
    }
    const mine = state.plans.filter((x) => x.started_at);
    const others = state.plans.filter((x) => !x.started_at);
    panelBody.innerHTML = `
      ${mine.length ? `<section class="b-sec"><h3>Meus planos</h3><div class="b-plcards">${mine.map(planCard).join('')}</div></section>` : ''}
      ${others.length ? `<section class="b-sec"><h3>${mine.length ? 'Outros planos da igreja' : 'Planos de leitura da igreja'}</h3><div class="b-plcards">${others.map(planCard).join('')}</div></section>` : ''}
      ${logged() ? '' : '<p class="b-plan-login">Qualquer pessoa pode ler os planos. Para começar um plano e salvar seu progresso, <a href="../membro/">entre na Área do Membro</a>.</p>'}`;
    $$('[data-pl-open]', panelBody).forEach((b) => b.addEventListener('click', () => showPlan(b.dataset.plOpen)));
  }

  function renderPlanDetail() {
    const d = state.planDetail;
    if (!d || d.id !== state.planDetailId) { panelBody.innerHTML = '<p class="b-sec__empty">Carregando o plano…</p>'; return; }
    const days = d.days;
    const done = days.filter((x) => x.completed_at).length;
    const started = !!d.started_at;
    const next = days.find((x) => !x.completed_at) || days[days.length - 1];
    const pct = days.length ? Math.round((done / days.length) * 100) : 0;
    const here = state.dayView?.planId === d.id ? state.dayView.day : null;
    let actions;
    if (!logged()) {
      actions = `<button class="btn btn--white btn--sm" type="button" data-pl-day="1">Ler o plano</button><a class="btn btn--gray btn--sm" href="../membro/">Entrar para salvar o progresso</a>`;
    } else if (!started) {
      actions = `<button class="btn btn--white btn--sm" type="button" data-pl-join>Começar este plano</button><button class="btn btn--gray btn--sm" type="button" data-pl-day="1">Só dar uma olhada</button>`;
    } else if (d.finished_at) {
      actions = `<span class="b-pl-done">${icon('b-check')}Plano concluído em ${esc(fmtDay(d.finished_at, { day: '2-digit', month: 'short', year: 'numeric' }))}</span>`;
    } else {
      actions = next ? `<button class="btn btn--white btn--sm" type="button" data-pl-day="${next.day}">Continuar · Dia ${next.day}</button>` : '';
    }
    panelBody.innerHTML = `
      <button type="button" class="b-pback" data-pl-back>${icon('b-left')}Todos os planos</button>
      ${d.plan.image_url ? `<div class="b-pl-cover"><img src="${esc(d.plan.image_url)}" alt=""${photoStyle(d.plan.image_url)}></div>` : ''}
      <h3 class="b-pl-title">${esc(d.plan.title)}</h3>
      <p class="b-pl-meta">${days.length} ${days.length === 1 ? 'dia' : 'dias'}${started ? ` · ${done} ${done === 1 ? 'concluído' : 'concluídos'}` : ''}</p>
      ${started ? `<div class="b-progress"><div class="b-progress__bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div></div>` : ''}
      ${d.plan.description ? `<div class="b-pl-desc">${studyHtml(d.plan.description)}</div>` : ''}
      <div class="b-pl-actions">${actions}</div>
      <section class="b-sec"><h3>Dias do plano</h3><div class="b-reads">${days.map((x) => `
        <div class="b-read${here === x.day ? ' is-here' : ''}">
          <span class="b-tick${x.completed_at ? ' is-on' : ''}${started ? '' : ' b-tick--off'}" aria-hidden="true">${icon('b-check')}</span>
          <button type="button" class="b-read__main" data-pl-day="${x.day}">
            <span class="b-read__ref">Dia ${x.day}${x.title ? ` · ${esc(x.title)}` : ''}</span>
            <span class="b-read__meta">${esc(daySummary(x))}${x.completed_at ? ' · concluído' : ''}</span>
          </button>
        </div>`).join('')}</div></section>
      ${started ? '<button type="button" class="b-pl-leave" data-pl-leave>Sair deste plano</button>' : ''}`;
    $('[data-pl-back]', panelBody).addEventListener('click', () => { state.planDetailId = null; renderPanel(); });
    $$('[data-pl-day]', panelBody).forEach((b) => b.addEventListener('click', () => openDay(d.id, +b.dataset.plDay)));
    $('[data-pl-join]', panelBody)?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      if (await joinPlan(d.id, true)) { toast('Plano começado. Bom estudo!'); openDay(d.id, 1); } else renderPanel();
    });
    $('[data-pl-leave]', panelBody)?.addEventListener('click', async () => {
      if (!confirm(`Sair do plano “${d.plan.title}”?\n\nO que você já concluiu neste plano será apagado.`)) return;
      if (await joinPlan(d.id, false)) { toast('Você saiu do plano.'); renderPanel(); if (state.dayView) paintDay(); }
    });
  }

  /* ---------- o dia do plano (no lugar do capítulo) ---------- */
  function showDayView(on) {
    dayViewEl.hidden = !on;
    chapterEl.hidden = on;
    document.body.classList.toggle('is-day', on);
    if (on) $('[data-plan]').hidden = true;
  }

  function closeDay() {
    if (!state.dayView) return;
    state.dayView = null;
    showDayView(false);
    if (state.tab === 'plano') renderPanel();
  }

  async function openDay(planId, n, { push = true } = {}) {
    audio.stop();
    clearSel();
    state.reading = null;
    if (state.planDetail?.id !== planId) {
      state.dayView = { planId, day: +n };
      showDayView(true);
      dayViewEl.innerHTML = '<p class="b-status">Carregando…</p>';
      try { await loadPlanDetail(planId); } catch (err) { dayViewEl.innerHTML = `<p class="b-status">${esc(err.message)}</p>`; return; }
    }
    const d = state.planDetail;
    const day = d.days.find((x) => x.day === +n) || d.days[0];
    if (!day) { dayViewEl.innerHTML = '<p class="b-status">Este plano ainda não tem dias.</p>'; return; }
    state.planDetailId = planId;
    state.dayView = { planId, day: day.day };
    showDayView(true);
    const url = new URL(location.href);
    url.search = '';
    url.searchParams.set('plano', planId);
    url.searchParams.set('dia', day.day);
    url.searchParams.set('v', state.version);
    try { history[push ? 'pushState' : 'replaceState'](null, '', url); } catch { /* ignora */ }
    document.title = `Dia ${day.day} · ${d.plan.title} · Bíblia · Chama Church`;
    $('[data-ref-label]').textContent = `${d.plan.title} · Dia ${day.day}`;
    updateNav();
    // no computador, o painel mostra os dias do plano; no celular, ele fecha para dar espaço ao texto
    if (isDesktop()) { state.tab = 'plano'; renderPanel(); } else setPanel(false);
    window.scrollTo({ top: 0 });
    renderDay();
  }

  function renderDay() {
    const d = state.planDetail;
    const day = currentDay();
    if (!d || !day) return;
    const ver = state.version;
    dayViewEl.innerHTML = `
      <article class="b-dayv">
        <button type="button" class="b-pback" data-dv-plan>${icon('b-left')}${esc(d.plan.title)}</button>
        <p class="b-dayv__kicker">Dia ${day.day} de ${d.days.length}</p>
        <h1 class="b-title b-dayv__title">${esc(day.title || `Dia ${day.day}`)}</h1>
        <div class="b-dayv__days" data-dv-days></div>
        <ul class="b-dayv__parts" data-dv-parts></ul>
        ${String(day.study || '').trim() ? `<section class="b-dayv__sec" id="dv-part-0"><h2>Estudo</h2><div class="b-dayv__study">${studyHtml(day.study)}</div></section>` : ''}
        ${(day.readings || []).map((r, i) => `
          <section class="b-dayv__sec" id="dv-part-${i + 1}">
            <h2>${esc(refLabel(r))} <small>${esc(verAbbr())}</small></h2>
            <div class="b-text b-dayv__passage" data-dv-passage="${i}"><p class="b-status">Carregando…</p></div>
            <div class="b-dayv__pbtns"><button type="button" class="btn btn--gray btn--sm" data-dv-open="${i + 1}">${icon('b-audio')}Ouvir e marcar na Bíblia</button></div>
          </section>`).join('')}
        <div class="b-dayv__end" data-dv-end></div>
      </article>`;
    paintDay();
    const view = state.dayView;
    Promise.all((day.readings || []).map(async (r, i) => {
      const box = $(`[data-dv-passage="${i}"]`, dayViewEl);
      try {
        const html = await passageHtml(r, ver);
        if (state.dayView === view && box?.isConnected) box.innerHTML = html || '<p class="b-status">Passagem não encontrada nesta versão.</p>';
      } catch (err) {
        if (box?.isConnected) box.innerHTML = `<p class="b-status">${esc(err.message)}</p>`;
      }
    })).then(() => { if (state.dayView === view) loadDayMember(); });
  }

  // marcações e anotações do membro nos capítulos das leituras do dia
  function paintDayChapter(ch) {
    $$(`[data-chapter="${CSS.escape(ch)}"]`, dayViewEl).forEach((root) => {
      paintMarks(root, state.dayMarks.get(ch) || []);
      paintNoteIndicators(root, state.dayNotes.get(ch) || []);
    });
  }
  async function loadDayChapter(ch) {
    if (!logged()) return;
    try {
      const r = await memberRpc('member_chapter', { p_chapter: ch });
      if (!r.ok) return;
      state.dayMarks.set(ch, r.marks || []);
      state.dayNotes.set(ch, r.notes || []);
      paintDayChapter(ch);
    } catch { /* lê sem marcações */ }
  }
  function loadDayMember() {
    const chs = [...new Set($$('[data-chapter]', dayViewEl).map((n) => n.dataset.chapter))];
    return Promise.all(chs.map(loadDayChapter));
  }

  // partes do dia, dias do plano e botão de concluir (sem recarregar o texto)
  function paintDay() {
    const d = state.planDetail;
    const day = currentDay();
    if (!d || !day) return;
    const canMark = logged();
    const done = day.parts || [];
    $('[data-dv-days]', dayViewEl).innerHTML = d.days.map((x) => `
      <button type="button" class="b-dchip${x.day === day.day ? ' is-current' : ''}${x.completed_at ? ' is-done' : ''}" data-dv-day="${x.day}" aria-label="Dia ${x.day}${x.completed_at ? ', concluído' : ''}"${x.day === day.day ? ' aria-current="true"' : ''}>${x.completed_at ? icon('b-check') : x.day}</button>`).join('');
    $('[data-dv-parts]', dayViewEl).innerHTML = dayParts(day).map((k) => `
      <li>
        <button type="button" class="b-tick${done.includes(k) ? ' is-on' : ''}" data-dv-part="${k}" ${canMark ? '' : 'disabled'} aria-pressed="${done.includes(k)}" aria-label="${k === 0 ? 'Estudo' : esc(refLabel(day.readings[k - 1]))}: ${done.includes(k) ? 'feito' : 'marcar como feito'}">${icon('b-check')}</button>
        <a href="#dv-part-${k}" data-dv-jump="${k}">${k === 0 ? 'Estudo' : esc(refLabel(day.readings[k - 1]))}</a>
      </li>`).join('');
    const nextDay = d.days.find((x) => x.day === day.day + 1);
    const nextBtn = nextDay ? `<button type="button" class="btn btn--gray" data-dv-day="${nextDay.day}">Ir para o Dia ${nextDay.day}</button>` : '';
    let end;
    if (!canMark) {
      end = `<p class="b-plan-login">Para salvar seu progresso, <a href="../membro/">entre na Área do Membro</a>.</p>${nextBtn}`;
    } else if (day.completed_at) {
      end = `<p class="b-dayv__done">${icon('b-check')}${d.finished_at && !nextDay ? 'Parabéns! Você concluiu o plano.' : `Dia ${day.day} concluído`}</p>${nextBtn ? nextBtn.replace('btn--gray', 'btn--white') : ''}`;
    } else {
      end = `<button type="button" class="btn btn--white" data-dv-complete>${icon('b-check')}Concluir o Dia ${day.day}</button>${nextBtn}`;
    }
    $('[data-dv-end]', dayViewEl).innerHTML = end;
    updateNav();
  }

  dayViewEl.addEventListener('click', async (e) => {
    const chap = e.target.closest('[data-chapter]');
    const ind = e.target.closest('.b-note-ind');
    const verse = e.target.closest('.v[data-v], .yv-vlbl[data-v]');
    if (chap && (ind || verse)) {
      const ctx = { root: chap, chapter: chap.dataset.chapter, title: chap.dataset.title };
      if (ind) {
        const note = (state.dayNotes.get(ctx.chapter) || []).find((n) => n.id === ind.dataset.note);
        if (note) openNote(note, ctx);
        return;
      }
      toggleSel(verse.dataset.v, ctx);
      return;
    }
    const t = e.target.closest('[data-dv-plan], [data-dv-day], [data-dv-part], [data-dv-complete], [data-dv-open], [data-dv-jump]');
    const d = state.planDetail;
    const day = currentDay();
    if (!t || !d || !day) return;
    if (t.hasAttribute('data-dv-plan')) { showPlan(d.id); return; }
    if (t.dataset.dvDay) { openDay(d.id, +t.dataset.dvDay); return; }
    if (t.dataset.dvJump) {
      e.preventDefault();
      $(`#dv-part-${t.dataset.dvJump}`, dayViewEl)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return;
    }
    if (t.dataset.dvPart) {
      const k = +t.dataset.dvPart;
      t.disabled = true;
      if (await markDay(day, k, !(day.parts || []).includes(k))) paintDay(); else t.disabled = false;
      return;
    }
    if (t.hasAttribute('data-dv-complete')) {
      t.disabled = true;
      if (await markDay(day, null, true)) {
        paintDay();
        toast(d.finished_at ? 'Plano concluído. Parabéns!' : `Dia ${day.day} concluído!`);
        $('[data-dv-end]', dayViewEl)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } else t.disabled = false;
      return;
    }
    if (t.dataset.dvOpen) openReading(+t.dataset.dvOpen);
  });

  // texto de uma leitura ("Mateus 6:16-18", "Gênesis 1-3") na versão escolhida, com a formatação da Bíblia
  const vRange = (x) => { const m = String(x).match(/^(\d+)(?:-(\d+))?/); return m ? [+m[1], +(m[2] || m[1])] : [0, 0]; };
  function cutToVerses(root, from, to) {
    const inRange = (x) => { const [a, b] = vRange(x); return b >= from && a <= to; };
    $$('.v', root).forEach((n) => { if (!inRange(n.dataset.v)) n.remove(); });
    $$('.yv-vlbl, .yv-v', root).forEach((n) => { const x = n.dataset.v || n.getAttribute('v'); if (x && !inRange(x)) n.remove(); });
    const isHead = (el) => el.matches('.yv-h, .s1, .s2, .ms, .mr, .r, .d, .cl');
    // títulos: ficam só os que abrem um trecho que continua na leitura (antes de limpar os blocos vazios)
    $$('.yv-h, .s1, .s2, .ms, .mr, .r, .d', root).reverse().forEach((h) => {
      if (!h.isConnected) return;
      let n = h.nextElementSibling;
      while (n && isHead(n)) n = n.nextElementSibling;
      if (!n || !n.querySelector('.v')) h.remove();
    });
    $$('div, p', root).reverse().forEach((el) => {
      if (!el.isConnected || isHead(el) || el.closest('.yv-h')) return;
      if (!el.querySelector('.v')) el.remove();
    });
  }
  async function passageHtml(ref, ver) {
    const p = BIB.parsePassage(ref);
    if (!p) return '';
    const chapters = [];
    for (let c = p.chapter; c <= p.chapterTo; c++) chapters.push(c);
    const htmls = await Promise.all(chapters.map((c) => loadChapter(ver, `${p.book.id}.${c}`)));
    return htmls.map((html, k) => {
      const root = sanitize(html);
      extractFootnotes(root);
      $$('.b-fn', root).forEach((n) => n.remove());
      wrapVerses(root);
      if (p.verse) cutToVerses(root, p.verse, p.verseTo);
      return `<div class="b-dayv__chap" data-chapter="${p.book.id}.${chapters[k]}" data-title="${esc(p.book.name)} ${chapters[k]}">${chapters.length > 1 ? `<h3 class="b-dayv__ch">${esc(p.book.name)} ${chapters[k]}</h3>` : ''}${root.innerHTML}</div>`;
    }).join('');
  }

  // abre uma leitura do dia na Bíblia (para ouvir, marcar e anotar)
  function openReading(k, { push = true } = {}) {
    const d = state.planDetail;
    const day = currentDay();
    const ref = day?.readings?.[k - 1];
    const p = ref && BIB.parsePassage(ref);
    if (!p) return Promise.resolve();
    state.reading = { planId: d.id, day: day.day, part: k, ref: p };
    return go(p.book, p.chapter, { focus: p.verse, focusTo: p.verseTo, push });
  }

  /* =======================================================
     OUVIR: áudio narrado (Bible Brain), sempre da mesma versão do texto.
     O começo de cada versículo vem de biblia/tempos/<versão>/<LIVRO>.json: tempos medidos
     ouvindo a gravação (ferramentas/gerar-tempos.py). Com eles o áudio começa direto no
     versículo 1 (sem a introdução do livro nem o anúncio do capítulo) e o texto acompanha a fala.
     Se um capítulo não tiver tempos medidos, o site calcula na hora, de forma aproximada.
     ======================================================= */
  const temposCache = new Map();
  function loadTempos(version, bookId) {
    const k = `${version}:${bookId}`;
    if (!temposCache.has(k)) {
      temposCache.set(k, fetch(`tempos/${version}/${bookId}.json`, { cache: 'no-cache' })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
        .then((d) => { if (!d) temposCache.delete(k); return d || {}; }));
    }
    return temposCache.get(k);
  }

  const audio = (() => {
    const el = new Audio();
    el.preload = 'auto';
    el.dataset.bibleAudio = '';
    document.body.append(el);
    const ALIGN = window.CHAMA_ALINHAR;
    const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];
    // meio segundo de nada: tocar isso no clique libera o play depois, mesmo se o carregamento demorar (iPhone)
    const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
    let rate = +store.get('chama-biblia-vel', 1);
    if (!SPEEDS.includes(rate)) rate = 1;
    let follow = store.get('chama-biblia-acompanhar', true) !== false;
    let active = false;      // player aberto
    let real = false;        // o áudio de verdade já está carregado
    let preparing = false;   // analisando as pausas (capítulo sem tempos medidos)
    let exact = false;       // tempos medidos (não estimados)
    let positioned = true;   // já está no versículo 1 (antes disso fica mudo: a introdução nunca toca)
    let tries = 0;
    let ts = [];             // [{ v, t }] começo de cada versículo, em ordem
    let t0 = 0;              // começo do versículo 1: é o "0:00" do player
    let tEnd = 0;            // duração do arquivo informada pela API
    let lead = 0.1;          // folga antes do versículo ao pular para ele (só nos tempos estimados)
    let shown = [];          // números dos versículos que existem no texto
    let lastVerse = null;
    let label = '';
    let version = null;
    let token = 0;
    let objectUrl = null;
    const player = $('[data-player]');
    const seek = $('[data-player-seek]');
    const speedBtn = $('[data-player-speed]');
    const speedMenu = $('[data-speed-menu]');
    const fmt = (sec) => { sec = Math.max(0, Math.floor(sec || 0)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
    const endTime = () => (Number.isFinite(el.duration) && el.duration > 0 ? el.duration : tEnd);
    const span = () => Math.max(1, endTime() - t0);

    // tempos calculados na hora ficam guardados no aparelho (não precisa analisar o capítulo de novo)
    const timingCache = {
      get(k) { const all = store.get('chama-biblia-tempos', {}); return all[k] ? all[k].map(([v, t]) => ({ v, t })) : null; },
      set(k, list) {
        const all = store.get('chama-biblia-tempos', {});
        const keys = Object.keys(all);
        if (keys.length >= 60) delete all[keys[0]];
        all[k] = list.map((x) => [x.v, x.t]);
        store.set('chama-biblia-tempos', all);
      },
    };

    function ui(loading = false) {
      player.hidden = !active;
      player.classList.toggle('is-loading', loading);
      document.body.classList.toggle('is-playing', active);
      $('[data-listen]').setAttribute('aria-pressed', String(active));
      if (!active) return;
      const b = BB[version];
      $('[data-player-title]').textContent = `${b.title} em áudio`;
      $('[data-player-label]').textContent = loading
        ? (preparing ? 'Preparando o acompanhamento…' : 'Carregando…')
        : `${b.org}${ts.length && !exact ? ' · acompanhamento aproximado' : ''}`;
      const t = $('[data-player-toggle]');
      const paused = el.paused || !real;
      t.innerHTML = icon(paused ? 'b-play' : 'b-pause');
      t.setAttribute('aria-label', paused ? 'Tocar' : 'Pausar');
      speedBtn.textContent = `${rate}x`;
      const f = $('[data-player-follow]');
      f.setAttribute('aria-pressed', String(follow));
      f.innerHTML = icon(follow ? 'b-follow' : 'b-follow-off');
      f.dataset.tip = follow ? 'Acompanhando a leitura' : 'Acompanhar a leitura';
      $('[data-player-dur]').textContent = real ? fmt(span()) : '0:00';
      if (!real) progress(0);
    }

    function progress(cur = el.currentTime - t0) {
      const total = span();
      cur = Math.min(total, Math.max(0, cur));
      $('[data-player-cur]').textContent = fmt(cur);
      const pct = (cur / total) * 100;
      seek.style.setProperty('--p', `${pct.toFixed(2)}%`);
      if (document.activeElement !== seek) seek.value = String(Math.round(pct * 10));
    }

    /* ----- texto na tela ----- */
    // versículos na ordem, com o tamanho de cada um e dos títulos lidos antes dele
    function itemsFromDom() {
      const items = [];
      const byV = new Map();
      let pending = 0;
      $$('.yv-h, .d, .v', textEl).forEach((n) => {
        if (n.classList.contains('v')) {
          const v = verseNum(n.dataset.v);
          if (!byV.has(v)) { const it = { v, chars: 0, head: pending }; pending = 0; byV.set(v, it); items.push(it); }
          byV.get(v).chars += n.textContent.length;
        } else if (!n.classList.contains('cl') && !n.classList.contains('r')) {
          pending += n.textContent.trim().length;
        }
      });
      return items;
    }
    // alguns versículos vêm juntos no texto ("2-6"): o destaque vai para o versículo que existe na tela
    const shownVerse = (v) => { let out = shown[0] ?? v; for (const x of shown) { if (x <= v) out = x; else break; } return out; };

    /* ----- tempos estimados (só para capítulo sem tempos medidos) ----- */
    // A API marca o "versículo 1" do capítulo 1 no começo da introdução do livro, não no versículo.
    function fixFirstVerse(api) {
      const out = api.map((x) => ({ v: +x.v, t: +x.t }));
      lead = 0.1;
      if (out.length < 4) return out;
      const len = new Map(itemsFromDom().map((it) => [it.v, it.chars]));
      let chars = 0;
      for (let i = 1; i < out.length - 1; i++) chars += len.get(out[i].v) || 0;
      const total = out[out.length - 1].t - out[1].t;
      if (!(total > 5) || chars < 100) return out;
      const cps = Math.min(16, Math.max(8, chars / total));
      const exp1 = (len.get(out[0].v) || 0) / cps;
      if (out[1].t - out[0].t - exp1 > 2) {
        out[0].t = Math.max(out[0].t, out[1].t - exp1 - 0.5);
        lead = 0;
      }
      return out;
    }

    // último recurso: divide o tempo pelo tamanho dos versículos
    function estimateTimings(duration, chapter) {
      const items = itemsFromDom();
      if (!items.length || !(duration > 0)) return [];
      const total = items.reduce((a2, it) => a2 + Math.max(1, it.chars), 0);
      let intro = chapter > 1 ? 6 : Math.max(6, duration - 2 - total / 12.3);
      if (intro > duration * 0.5) intro = Math.min(6, duration * 0.1);
      const len = Math.max(1, duration - 2 - intro);
      let acc = 0;
      return items.map((it) => { const t = intro + (acc / total) * len; acc += Math.max(1, it.chars); return { v: it.v, t }; });
    }

    // baixa o áudio, acha as pausas e encaixa os versículos nelas
    async function alignFromAudio(url, chapter, ver) {
      if (!ALIGN) throw new Error('sem alinhamento');
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 40000);
      let ab;
      try { ab = await (await fetch(url, { signal: ctrl.signal })).arrayBuffer(); } finally { clearTimeout(timer); }
      const blobUrl = URL.createObjectURL(new Blob([ab], { type: 'audio/mpeg' }));
      let timings = [];
      try {
        const { pauses, duration } = await ALIGN.analyze(ab);
        const out = ALIGN.align(itemsFromDom(), pauses, duration, chapter, { headings: BB[ver].headingsRead });
        if (out) timings = out.timings;
      } catch { /* toca mesmo assim, com a divisão simples */ }
      return { timings, blobUrl };
    }

    /* ----- destaque ----- */
    function clearHighlight() {
      $$('.v.is-reading', textEl).forEach((n) => n.classList.remove('is-reading'));
      lastVerse = null;
    }

    function highlightAt(time) {
      let v = null;
      for (const x of ts) { if (x.t <= time + 0.15) v = x.v; else break; }
      if (v == null) return;
      v = shownVerse(v);
      if (v === lastVerse) return;
      clearHighlight();
      lastVerse = v;
      const spans = $$('.v', textEl).filter((n) => verseNum(n.dataset.v) === v);
      spans.forEach((n) => n.classList.add('is-reading'));
      readingSpans = spans;
      startFollow();
    }

    /* ----- texto acompanhando a fala -----
       O ponto que está sendo lido fica sempre no meio da tela. A página anda devagar, junto com a voz
       (dentro de um versículo longo também), em vez de esperar o versículo sumir e pular.
       Se a pessoa rolar com o dedo ou o mouse, o leitor espera uns segundos antes de voltar a acompanhar. */
    let readingSpans = [];
    let holdUntil = 0;
    let rafId = 0;
    let lastFrame = 0;
    let followY = null;
    let nudge = false;   // pulou com o áudio pausado: leva o versículo para o meio mesmo assim
    const hold = () => { holdUntil = performance.now() + 4000; };
    ['wheel', 'touchmove'].forEach((ev) => window.addEventListener(ev, () => { if (active) hold(); }, { passive: true }));
    window.addEventListener('keydown', (e) => { if (active && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) hold(); });
    document.addEventListener('mousedown', (e) => { if (active && e.target === document.documentElement) hold(); }); // arrastando a barra de rolagem

    function followTarget() {
      if (!readingSpans.length || !readingSpans[0].isConnected) return null;
      let top = Infinity;
      let bottom = -Infinity;
      readingSpans.forEach((n) => { for (const r of n.getClientRects()) { if (r.top < top) top = r.top; if (r.bottom > bottom) bottom = r.bottom; } });
      if (!Number.isFinite(top)) return null;
      // quanto deste versículo a voz já leu
      const now = el.currentTime;
      let i = -1;
      for (let k = 0; k < ts.length; k++) { if (ts[k].t <= now + 0.15) i = k; else break; }
      const from = i >= 0 ? ts[i].t : t0;
      const to = i >= 0 && i + 1 < ts.length ? ts[i + 1].t : endTime();
      const done = to > from ? Math.min(1, Math.max(0, (now - from) / (to - from))) : 0;
      // meio da parte visível do texto (entre o topo e o player)
      const head = $('.b-top').getBoundingClientRect().bottom;
      const foot = player.hidden ? window.innerHeight : player.getBoundingClientRect().top;
      const mid = head + (foot - head) * 0.45;
      const point = top + Math.min(bottom - top, 60 + (bottom - top) * done);
      const max = document.documentElement.scrollHeight - window.innerHeight;
      return Math.min(max, Math.max(0, window.scrollY + point - mid));
    }

    function followFrame(now) {
      rafId = 0;
      if (!active || !real || !follow) return;
      rafId = requestAnimationFrame(followFrame);
      const dt = Math.min(0.1, Math.max(0, (now - (lastFrame || now)) / 1000));
      lastFrame = now;
      if ((el.paused && !nudge) || !positioned || now < holdUntil) { followY = null; return; }
      const target = followTarget();
      if (target == null) return;
      if (followY == null || Math.abs(window.scrollY - followY) > 3) followY = window.scrollY;
      const diff = target - followY;
      if (Math.abs(diff) < 1) { nudge = false; return; }
      followY += diff * (1 - Math.exp(-dt / 0.45));   // anda macio: chega perto do alvo em ~1 s
      window.scrollTo(0, Math.round(followY));
    }

    function startFollow() {
      if (!rafId && active && follow) { lastFrame = 0; rafId = requestAnimationFrame(followFrame); }
    }

    async function showAudioCopyright(fileset) {
      const box = $('[data-copyright-audio]');
      try {
        const r = await publicRpc('bible_brain', { p_kind: 'copyright', p_fileset: fileset });
        box.textContent = `Áudio (${label}) fornecido por Faith Comes By Hearing / Bible Brain.${r.copyright ? `\n${r.copyright}` : ''}`;
        box.hidden = false;
      } catch { box.hidden = true; }
    }

    function releaseObjectUrl() {
      if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
    }

    // libera o play ainda dentro do clique (o carregamento pode demorar alguns segundos)
    function unlock() {
      try { el.muted = true; el.src = SILENCE; const pr = el.play(); if (pr && pr.catch) pr.catch(() => {}); } catch { /* segue */ }
    }

    // leva o áudio até o versículo 1 antes de soltar o som: a introdução nunca chega a tocar
    function settle() {
      if (positioned) return true;
      if (!real || el.readyState < 1) return false;
      if (el.currentTime < t0 - 0.4 && tries < 5) {
        if (!el.seeking) { tries++; try { el.currentTime = t0; } catch { /* tenta de novo no próximo evento */ } }
        return false;
      }
      positioned = true;
      el.muted = false;
      return true;
    }

    /* ----- tocar ----- */
    async function start() {
      if (!SB || !isBB(state.version)) { toast('Esta versão não tem áudio narrado.', true); return; }
      if (!$('.v', textEl)) { toast('Espere o texto carregar para ouvir.', true); return; }
      const my = ++token;
      const book = state.book;
      const chapter = state.chapter;
      version = state.version;
      const fileset = BB[version].audio[book.testament];
      label = BB[version].abbr;
      releaseObjectUrl();
      closeSpeedMenu();
      active = true;
      real = false;
      preparing = false;
      exact = false;
      ts = [];
      t0 = 0;
      clearHighlight();
      shown = [...new Set($$('.v', textEl).map((n) => verseNum(n.dataset.v)))].sort((x, y) => x - y);
      unlock();
      ui(true);
      try {
        const [r, table] = await Promise.all([
          publicRpc('bible_brain', { p_kind: 'audio', p_fileset: fileset, p_book: book.id, p_chapter: chapter }),
          loadTempos(version, book.id),
        ]);
        if (my !== token) return;
        if (!r.ok) throw new Error(r.error);
        let url = r.url;
        const measured = table?.[String(chapter)]?.t;
        if (Array.isArray(measured) && measured.length) {
          ts = measured.map(([v, t]) => ({ v: +v, t: +t }));
          exact = true;
          lead = 0;
        } else {
          const api = (r.timestamps || []).filter((x) => x.v > 0);
          if (api.length >= 2) {
            ts = fixFirstVerse(api);
          } else {
            const key = `a1:${fileset}:${book.id}.${chapter}`;
            ts = timingCache.get(key) || [];
            lead = 0.2;
            if (!ts.length) {
              preparing = true;
              ui(true);
              try {
                const out = await alignFromAudio(r.url, chapter, version);
                if (my !== token) { URL.revokeObjectURL(out.blobUrl); return; }
                objectUrl = out.blobUrl;
                url = out.blobUrl;
                ts = out.timings;
                if (ts.length) timingCache.set(key, ts);
              } catch { /* sem análise: usa a divisão simples abaixo */ }
              preparing = false;
              if (my !== token) return;
            }
            if (!ts.length) { ts = estimateTimings(+r.duration || 0, chapter); lead = 1; }
          }
        }
        t0 = ts.length ? Math.max(0, ts[0].t - lead) : 0;
        tEnd = +r.duration || 0;
        positioned = t0 < 0.5;
        tries = 0;
        real = true;
        el.muted = !positioned;
        el.src = !positioned && !url.startsWith('blob:') ? `${url}#t=${t0.toFixed(2)}` : url;
        el.defaultPlaybackRate = rate;
        el.playbackRate = rate;
        try {
          await el.play();
        } catch (err) {
          if (my !== token) return;
          if (err?.name !== 'NotAllowedError') throw err;
          toast('Toque no ▶ para começar a ouvir.');
        }
        showAudioCopyright(fileset);
        mediaSession();
        ui();
      } catch (err) {
        if (my !== token) return;
        stop();
        toast(err?.message === 'sem_permissao' ? 'Este áudio não está liberado.' : 'Não foi possível carregar o áudio agora. Tente de novo.', true);
      }
    }

    function stop() {
      token++;
      active = false;
      real = false;
      preparing = false;
      el.pause();
      el.removeAttribute('src');
      el.load();
      releaseObjectUrl();
      closeSpeedMenu();
      ts = [];
      clearHighlight();
      readingSpans = [];
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      ui();
    }

    function toggle() {
      if (!active || !real) return;
      if (el.paused) el.play().catch(() => {}); else el.pause();
    }

    function jumpTo(time) {
      if (!active || !real) return;
      positioned = true;
      el.muted = false;
      el.currentTime = Math.min(Math.max(t0, time), Math.max(t0, endTime() - 0.3));
      progress();
      holdUntil = 0;
      nudge = true;
      if (ts.length && follow) { lastVerse = null; highlightAt(el.currentTime + 0.2); }
    }
    const skip = (seconds) => jumpTo(el.currentTime + seconds);

    // leva a narração até um versículo
    function seekVerse(v) {
      const n = verseNum(v);
      if (!active || !real || !ts.length) return false;
      const x = ts.find((t) => t.v === n) || [...ts].reverse().find((t) => t.v <= n);
      if (!x) return false;
      jumpTo(x.t - Math.min(lead, 0.3));
      if (el.paused) el.play().catch(() => {});
      return true;
    }

    /* ----- velocidade ----- */
    function closeSpeedMenu() {
      speedMenu.hidden = true;
      speedBtn.setAttribute('aria-expanded', 'false');
    }
    function toggleSpeedMenu() {
      if (!speedMenu.hidden) { closeSpeedMenu(); return; }
      speedMenu.innerHTML = SPEEDS.map((x) => `<button type="button" role="menuitemradio" aria-checked="${x === rate}" data-rate="${x}">${x === rate ? icon('b-check') : '<span class="b-ico"></span>'}${x}x</button>`).join('');
      speedMenu.hidden = false;
      speedBtn.setAttribute('aria-expanded', 'true');
    }
    function setRate(x) {
      if (!SPEEDS.includes(x)) return;
      rate = x;
      store.set('chama-biblia-vel', rate);
      el.defaultPlaybackRate = rate;
      el.playbackRate = rate;
      closeSpeedMenu();
      ui();
    }
    speedMenu.addEventListener('click', (e) => { const b = e.target.closest('[data-rate]'); if (b) setRate(+b.dataset.rate); });
    document.addEventListener('click', (e) => { if (!speedMenu.hidden && !e.target.closest('.b-speed')) closeSpeedMenu(); });

    /* ----- acompanhar a leitura ----- */
    function toggleFollow() {
      follow = !follow;
      store.set('chama-biblia-acompanhar', follow);
      if (!follow) clearHighlight();
      else if (real && ts.length) { holdUntil = 0; nudge = true; lastVerse = null; highlightAt(el.currentTime); }
      ui();
    }

    function mediaSession() {
      if (!('mediaSession' in navigator)) return;
      try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: chapterTitle(), artist: `${label} · Bíblia narrada`, album: 'Chama Church' });
        navigator.mediaSession.setActionHandler('play', () => el.play());
        navigator.mediaSession.setActionHandler('pause', () => el.pause());
        navigator.mediaSession.setActionHandler('seekbackward', () => skip(-10));
        navigator.mediaSession.setActionHandler('seekforward', () => skip(10));
        navigator.mediaSession.setActionHandler('previoustrack', () => { const n = neighbor(-1); if (n) go(n.book, n.chapter, { keepAudio: true }).then(start); });
        navigator.mediaSession.setActionHandler('nexttrack', () => { const n = neighbor(1); if (n) go(n.book, n.chapter, { keepAudio: true }).then(start); });
      } catch { /* sem controles na tela de bloqueio */ }
    }

    el.addEventListener('timeupdate', () => {
      if (!active || !real || !settle()) return;
      // nunca volta para antes do versículo 1 (introdução do livro / anúncio do capítulo)
      if (el.currentTime < t0 - 0.6 && !el.seeking) { el.currentTime = t0; return; }
      progress();
      if (ts.length && follow) highlightAt(el.currentTime);
    });
    ['loadedmetadata', 'canplay', 'seeked', 'playing'].forEach((ev) => el.addEventListener(ev, () => { if (real) { settle(); ui(); } }));
    el.addEventListener('play', () => { if (real) ui(); });
    el.addEventListener('pause', () => { if (real) ui(); });
    el.addEventListener('ended', async () => {
      if (!active || !real) return;
      const next = neighbor(1);
      if (!next) { stop(); return; }
      await go(next.book, next.chapter, { keepAudio: true });
      start();
    });
    seek.addEventListener('input', () => { if (real) jumpTo(t0 + (+seek.value / 1000) * span()); });

    return {
      start, stop, toggle, skip, seekVerse, unlock, toggleSpeedMenu, toggleFollow,
      get playing() { return active && real; },
      get active() { return active; },
    };
  })();

  /* =======================================================
     ESCOLHER LIVRO / CAPÍTULO
     ======================================================= */
  const picker = $('[data-picker]');
  const pickerBody = $('[data-picker-body]');
  const pickerInput = $('[data-picker-input]');
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '');

  function renderBooks(filter = '') {
    const f = norm(filter.replace(/\s*\d+([:.,]\d+)?\s*$/, ''));
    const parsed = /\d/.test(filter) ? BIB.parseRef(filter) : null;
    const group = (t, label) => {
      const list = BIB.BOOKS.filter((b) => b.testament === t && (!f || norm(b.name).includes(f) || norm(b.abbr) === f));
      if (!list.length) return '';
      return `<div class="b-group"><h3>${label}</h3><div class="b-books">${list.map((b) => `<button type="button" data-book="${b.id}" class="${b.id === state.book?.id ? 'is-current' : ''}">${esc(b.name)}</button>`).join('')}</div></div>`;
    };
    const goBtn = parsed ? `<button class="b-go" type="button" data-go>Ir para ${esc(parsed.book.name)} ${parsed.chapter}${parsed.verse ? `:${parsed.verse}` : ''} ${icon('b-right')}</button>` : '';
    const html = goBtn + group('AT', 'Antigo Testamento') + group('NT', 'Novo Testamento');
    pickerBody.innerHTML = html || '<p class="b-status">Nenhum livro encontrado.</p>';
    $('[data-go]', pickerBody)?.addEventListener('click', () => { picker.close(); go(parsed.book, parsed.chapter, { focus: parsed.verse }); });
    $$('[data-book]', pickerBody).forEach((b) => b.addEventListener('click', () => renderChapters(BIB.byId(b.dataset.book))));
  }

  function renderChapters(book) {
    if (book.chapters === 1) { picker.close(); go(book, 1); return; }
    pickerBody.innerHTML = `
      <div class="b-chapters-head">
        <button class="b-icon-btn" type="button" data-back aria-label="Voltar aos livros">${icon('b-left')}</button>
        <strong>${esc(book.name)}</strong>
      </div>
      <div class="b-chapters">${Array.from({ length: book.chapters }, (_, i) => i + 1).map((c) => `<button type="button" data-ch="${c}" class="${book.id === state.book.id && c === state.chapter ? 'is-current' : ''}">${c}</button>`).join('')}</div>`;
    $('[data-back]', pickerBody).addEventListener('click', () => renderBooks(pickerInput.value));
    $$('[data-ch]', pickerBody).forEach((b) => b.addEventListener('click', () => { picker.close(); go(book, +b.dataset.ch); }));
  }

  function openPicker() {
    pickerInput.value = '';
    renderBooks();
    picker.showModal();
    pickerInput.focus();
  }
  pickerInput.addEventListener('input', () => renderBooks(pickerInput.value));
  pickerInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const p = BIB.parseRef(pickerInput.value);
    if (p) { picker.close(); go(p.book, p.chapter, { focus: p.verse }); }
  });

  /* =======================================================
     VERSÕES
     ======================================================= */
  const versionsDlg = $('[data-versions]');
  const audioDlg = $('[data-audio-dlg]');
  function pickVersion(id) {
    state.version = /^\d+$/.test(String(id)) ? +id : id;
    if (state.dayView) {
      store.set('chama-biblia', { v: state.version, r: chapterId() });
      renderVersionInfo();
      renderDay();
      return Promise.resolve();
    }
    return go(state.book, state.chapter, { push: false });
  }

  async function openVersions() {
    versionsDlg.showModal();
    const body = $('[data-versions-body]');
    const row = (v) => `
      <button type="button" data-ver="${esc(v.id)}">
        <span><strong>${esc(v.abbr)}</strong><small>${esc(v.title)}</small></span>
        <span class="b-versions__tags">${v.audio ? `<span class="b-tag">${icon('b-audio')}Áudio</span>` : ''}${v.id === state.version ? icon('b-check') : ''}</span>
      </button>`;
    const render = (others, error = '') => {
      const com = Object.entries(BB).map(([id, b]) => ({ id, abbr: b.abbr, title: b.title, audio: true }));
      body.innerHTML = `
        <h3 class="b-versions__h">Com áudio narrado</h3>
        <div class="b-versions">${com.map(row).join('')}</div>
        <h3 class="b-versions__h">Só para leitura</h3>
        ${others ? `<div class="b-versions">${others.map(row).join('')}</div>` : `<p class="b-sec__empty">${esc(error || 'Carregando…')}</p>`}
        <p class="b-versions__note">O áudio é sempre da mesma versão do texto, para você ouvir exatamente o que está escrito.</p>`;
      $$('[data-ver]', body).forEach((b) => b.addEventListener('click', () => { versionsDlg.close(); pickVersion(b.dataset.ver); }));
    };
    const others = () => state.versions.map((v) => ({ id: +v.id, abbr: v.localized_abbreviation || v.abbreviation, title: v.localized_title || v.title }));
    if (state.versions) { render(others()); return; }
    render(null);
    try {
      const d = await yv('/bibles?language_ranges[]=pt&page_size=99');
      state.versions = (d.data || []).sort((a, b) => (a.id === 129 ? -1 : b.id === 129 ? 1 : 0));
      render(others());
    } catch (err) {
      render(null, 'Não foi possível carregar as outras versões agora.');
    }
  }

  // "Ouvir" numa versão só de leitura: oferece as versões com áudio (o texto muda junto)
  function openAudioChoice() {
    $('[data-audio-body]').innerHTML = `
      <p class="b-versions__lead">A <strong>${esc(verAbbr())}</strong> não tem áudio narrado. Escolha uma versão com áudio: o texto muda junto, para você ouvir exatamente o que está escrito.</p>
      <div class="b-versions">${Object.entries(BB).map(([id, b]) => `
        <button type="button" data-aver="${id}">
          <span><strong>${esc(b.abbr)}</strong><small>${esc(b.title)}</small></span>
          <span class="b-versions__tags"><span class="b-tag">${icon('b-audio')}Ouvir</span></span>
        </button>`).join('')}</div>`;
    $$('[data-aver]', audioDlg).forEach((b) => b.addEventListener('click', async () => {
      audioDlg.close();
      audio.unlock();
      await pickVersion(b.dataset.aver);
      audio.start();
    }));
    audioDlg.showModal();
  }

  /* =======================================================
     INÍCIO
     ======================================================= */
  if ((!SB && !KEY) || !BIB) {
    textEl.innerHTML = '<p class="b-status">A Bíblia ainda não foi configurada.</p>';
    return;
  }

  let fontIdx = store.get('chama-biblia-fonte', 2);
  const applyFont = () => document.body.style.setProperty('--fs', `${FONT_SIZES[fontIdx]}px`);
  if (fontIdx !== 2) applyFont();
  $$('[data-font]').forEach((b) => b.addEventListener('click', () => {
    fontIdx = (fontIdx + 1) % FONT_SIZES.length;
    applyFont();
    store.set('chama-biblia-fonte', fontIdx);
    toast(`Letra ${['bem pequena', 'pequena', 'normal', 'grande', 'bem grande'][fontIdx]}`);
  }));

  $('[data-open-picker]').addEventListener('click', openPicker);
  $('[data-picker-close]').addEventListener('click', () => picker.close());
  $('[data-open-versions]').addEventListener('click', openVersions);
  $('[data-versions-close]').addEventListener('click', () => versionsDlg.close());
  $('[data-audio-close]').addEventListener('click', () => audioDlg.close());
  [picker, versionsDlg, noteDlg, audioDlg].forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));
  $('[data-prev]').addEventListener('click', () => {
    if (state.dayView) { openDay(state.dayView.planId, state.dayView.day - 1); return; }
    const n = neighbor(-1); if (n) go(n.book, n.chapter);
  });
  $('[data-next]').addEventListener('click', () => {
    if (state.dayView) { openDay(state.dayView.planId, state.dayView.day + 1); return; }
    const n = neighbor(1); if (n) go(n.book, n.chapter);
  });

  // tocar no texto: versículo, nota de estudo ou anotação
  function onTextActivate(e) {
    const fn = e.target.closest('.b-fn');
    if (fn) {
      openPanel('explorar');
      const card = $(`[data-fnote="${fn.dataset.fn}"]`, panelBody);
      if (card) { card.classList.add('is-on'); card.scrollIntoView({ block: 'center', behavior: 'smooth' }); setTimeout(() => card.classList.remove('is-on'), 2200); }
      return;
    }
    const ind = e.target.closest('.b-note-ind');
    if (ind) { openNote(state.notes.find((n) => n.id === ind.dataset.note)); return; }
    const el = e.target.closest('[data-v]');
    if (!el || !textEl.contains(el)) return;
    // com o áudio ligado, tocar no versículo leva a narração até ele
    if (audio.playing && audio.seekVerse(el.dataset.v)) return;
    toggleSel(el.dataset.v);
  }
  textEl.addEventListener('click', onTextActivate);
  textEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest('.b-fn, .b-note-ind')) onTextActivate(e); });

  $('[data-sel-clear]').addEventListener('click', clearSel);
  $('[data-sel-copy]').addEventListener('click', copySelected);
  $('[data-sel-note]').addEventListener('click', () => openNote(null));
  $$('[data-bar] [data-color]').forEach((b) => b.addEventListener('click', () => markSelected(b.dataset.color)));
  $$('[data-more-colors]').forEach((b) => b.addEventListener('click', () => showExtraColors(!extraColors)));
  showExtraColors(extraColors, false);

  // anotação
  $('[data-note-form]').addEventListener('submit', saveNote);
  $('[data-note-close]').addEventListener('click', () => noteDlg.close());
  $('[data-note-cancel]').addEventListener('click', () => noteDlg.close());
  $('[data-note-delete]').addEventListener('click', () => editing?.id && deleteNote(editing.id));
  $$('[data-ncolor]', noteDlg).forEach((b) => b.addEventListener('click', () => setNoteColor(b.dataset.ncolor)));

  // painel
  $('[data-panel-toggle]').addEventListener('click', () => setPanel(!document.body.classList.contains('has-panel')));
  $('[data-panel-close]').addEventListener('click', () => setPanel(false));
  $$('[data-ptab]').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.ptab; store.set('chama-biblia-aba', state.tab); renderPanel(); }));

  // áudio
  $('[data-listen]').addEventListener('click', async () => {
    if (audio.active) { audio.stop(); return; }
    if (state.dayView) {
      // no dia do plano: abre a primeira leitura na Bíblia e começa a ouvir
      if (!currentDay()?.readings?.length) { toast('Este dia não tem leitura da Bíblia para ouvir.'); return; }
      if (!isBB(state.version)) { await openReading(1); openAudioChoice(); return; }
      audio.unlock();
      await openReading(1);
    }
    if (isBB(state.version)) audio.start();
    else openAudioChoice();
  });
  $('[data-player-toggle]').addEventListener('click', () => audio.toggle());
  $('[data-player-back]').addEventListener('click', () => audio.skip(-10));
  $('[data-player-fwd]').addEventListener('click', () => audio.skip(10));
  $('[data-player-stop]').addEventListener('click', () => audio.stop());
  $('[data-player-speed]').addEventListener('click', () => audio.toggleSpeedMenu());
  $('[data-player-follow]').addEventListener('click', () => audio.toggleFollow());
  window.addEventListener('pagehide', () => audio.stop());

  window.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea') || picker.open || versionsDlg.open || noteDlg.open || audioDlg.open) return;
    if (e.key === 'ArrowLeft') $('[data-prev]').click();
    else if (e.key === 'ArrowRight') $('[data-next]').click();
    else if (e.key === 'Escape') clearSel();
  });
  window.addEventListener('popstate', () => {
    const q = new URLSearchParams(location.search);
    if (q.get('plano') && q.get('dia') && !q.get('parte')) { openDay(q.get('plano'), +q.get('dia'), { push: false }); return; }
    const p = BIB.parseRef(q.get('r') || '');
    if (p) go(p.book, p.chapter, { push: false });
  });

  // painel aberto por padrão no computador (como no app da YouVersion)
  if (isDesktop() && store.get('chama-biblia-painel', true)) {
    document.body.classList.add('has-panel');
    $('[data-panel-toggle]').setAttribute('aria-pressed', 'true');
  }

  const params = new URLSearchParams(location.search);
  const saved = store.get('chama-biblia', {});
  state.version = parseVer(params.get('v')) ?? parseVer(saved.v) ?? state.version;
  if (['anotacoes', 'plano'].includes(params.get('aba'))) { state.tab = params.get('aba'); if (!document.body.classList.contains('has-panel')) setPanel(true); }
  const first = params.get('r') || params.get('q') || saved.r || '';
  const start = BIB.parseRef(first) || BIB.parsePassage(first) || { book: BIB.byId('JHN'), chapter: 1, verse: null };
  const planoId = params.get('plano');
  const planoDia = +params.get('dia') || 0;
  const planoParte = +params.get('parte') || 0;
  if (planoId && planoDia) {
    // link de um dia do plano (Área do Membro, "Continuar") ou de uma leitura do plano
    (async () => {
      await openDay(planoId, planoDia, { push: false });
      if (planoParte) openReading(planoParte, { push: false });
    })();
  } else {
    go(start.book, start.chapter, { focus: +params.get('vs') || start.verse, push: false });
    if (planoId) showPlan(planoId);
  }
  loadPlans();
})();
