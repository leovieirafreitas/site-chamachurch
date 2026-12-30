/* =========================================================
   Mapa de GRs · Chama Church (/grs)
   Página livre: mostra no mapa de Manaus todos os GRs, com uma cor por tipo.
   Menu lateral: uma aba por tipo de GR e, embaixo, as casas (líder, bairro, zona, dia).
   Os dados vêm da função grs_map() do banco: só o que pode ser público
   (o ponto é aproximado; rua, número e CEP não chegam aqui).

   Endereços:
     /grs/          página normal
     /grs/?totem    tela de toque da igreja (sem links para fora, QR code, volta sozinha ao começo)
     /grs/?demo     apresentação: GRs de exemplo e, junto, os que já estão cadastrados no banco
     /grs/?claro    abre no modo claro (e ?escuro no escuro), sem olhar a escolha guardada: é como a tela de toque escolhe
                    o modo em que começa (lá o botão troca na hora, mas a tela volta ao modo do endereço quando fica parada)
     /grs/#<id>     abre com um GR já escolhido
   ========================================================= */
(() => {
  'use strict';

  const CFG = window.CHAMA_CONFIG || {};
  const Q = new URLSearchParams(location.search);
  const TOTEM = Q.has('totem');
  const DEMO = Q.has('demo');
  const html = document.documentElement;
  const TEMA_KEY = 'chama-grs-tema';
  const TEMA_INICIAL = html.getAttribute('data-theme') === 'light' ? 'light' : 'dark';   // decidido no HTML, antes de a página aparecer
  let tema = TEMA_INICIAL;

  const $ = (s, el = document) => el.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;

  const tabsEl = $('[data-tabs]');
  const listaEl = $('[data-lista]');
  const fichaEl = $('[data-ficha]');
  const avisoEl = $('[data-aviso]');
  const ctlEl = $('[data-ctl]');
  const esperaEl = $('[data-espera]');
  const demoEl = $('[data-demo]');

  const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const DIAS_CURTO = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const ZONAS = ['Zona Norte', 'Zona Sul', 'Zona Leste', 'Zona Oeste', 'Zona Centro-Sul', 'Zona Centro-Oeste'];
  const MANAUS = window.CHAMA_MAPA?.MANAUS || [[-60.1156, -3.1624], [-59.8228, -2.914]];   // a cidade inteira
  const LIMITE = window.CHAMA_MAPA?.LIMITE || [[-61.3, -4.1], [-58.8, -2.1]];              // até onde dá para arrastar o mapa
  const CACHE = 'chama-grs';
  const ESPERA_MS = 90 * 1000;       // tela de toque parada por esse tempo volta ao começo
  const ATUALIZA_MS = 5 * 60 * 1000; // de quanto em quanto tempo busca GRs novos

  const state = { types: [], grs: [], whatsapp: '', tipo: '', sel: null, pronto: false, erro: false };
  let ultimoJSON = '';
  let map = null;
  let mapaPronto = false;
  let primeiraVez = true;   // o mapa acabou de nascer (ainda não trocou de tema)
  let pedidoTema = 0;
  let pendente = '';   // GR pedido no endereço (#id), esperando os dados chegarem

  /* ---------- textos ---------- */
  const hora = (t) => { const m = /^(\d{2}):(\d{2})$/.exec(t || ''); return m ? `${+m[1]}h${m[2] === '00' ? '' : m[2]}` : ''; };
  const quandoCurto = (g) => [g.weekday != null ? DIAS_CURTO[g.weekday] : '', hora(g.time)].filter(Boolean).join(', ');
  const quandoLongo = (g) => {
    const h = hora(g.time);
    if (g.weekday == null) return h ? `Às ${h}` : '';
    return `${g.weekday === 0 || g.weekday === 6 ? 'Todo' : 'Toda'} ${DIAS[g.weekday]}${h ? `, às ${h}` : ''}`;
  };
  const tipoDe = (g) => state.types.find((t) => t.id === g.type);
  const grupoDe = (g) => g.zone || (g.city && g.city !== 'Manaus' ? g.city : 'Outras regiões');
  const fone = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length === 10 || d.length === 11 ? `55${d}` : d; };
  const emPe = () => matchMedia('(max-aspect-ratio: 4/5), (max-width: 860px)').matches;

  /* ---------- dados ---------- */
  // confere o que veio do banco e deixa pronto para a tela
  function arrumar(d) {
    const cor = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c.toLowerCase() : '#ffffff');
    const types = (Array.isArray(d?.types) ? d.types : []).filter((t) => t && t.id && t.name).map((t) => ({ id: String(t.id), name: String(t.name), color: cor(t.color) }));
    const ids = new Set(types.map((t) => t.id));
    const grs = (Array.isArray(d?.grs) ? d.grs : [])
      .filter((g) => g && g.id && ids.has(g.type) && g.lat != null && g.lng != null && Number.isFinite(+g.lat) && Number.isFinite(+g.lng))
      .map((g) => ({
        id: String(g.id), type: g.type, leader: String(g.leader || ''), name: String(g.name || ''),
        weekday: Number.isInteger(g.weekday) && g.weekday >= 0 && g.weekday <= 6 ? g.weekday : null,
        time: String(g.time || ''), about: String(g.about || ''), neighborhood: String(g.neighborhood || ''),
        city: String(g.city || ''), zone: String(g.zone || ''), whatsapp: g.whatsapp ? String(g.whatsapp) : '',
        lat: +g.lat, lng: +g.lng,
      }));
    // GRs no mesmo ponto (o ponto público é arredondado): abrem em roda, para todos aparecerem
    const juntos = new Map();
    grs.forEach((g) => { const k = `${g.lat},${g.lng}`; if (!juntos.has(k)) juntos.set(k, []); juntos.get(k).push(g); });
    juntos.forEach((l) => {
      if (l.length < 2) return;
      l.forEach((g, i) => { const a = (2 * Math.PI * i) / l.length; g.lat += 0.0011 * Math.sin(a); g.lng += 0.0011 * Math.cos(a); });
    });
    return { types, grs, whatsapp: String(d?.whatsapp || '') };
  }

  async function buscar() {
    const res = await fetch(`${String(CFG.supabaseUrl).replace(/\/$/, '')}/rest/v1/rpc/grs_map`, {
      method: 'POST', headers: { apikey: CFG.supabaseKey, 'Content-Type': 'application/json' }, body: '{}',
    });
    if (!res.ok) throw new Error(`grs_map: ${res.status}`);
    return res.json();
  }

  // põe os dados na tela (só redesenha se mudou alguma coisa)
  function aplicar(bruto) {
    const json = JSON.stringify(bruto);
    if (state.pronto && json === ultimoJSON) return;
    ultimoJSON = json;
    Object.assign(state, arrumar(bruto), { pronto: true, erro: false });
    if (state.tipo && !state.types.some((t) => t.id === state.tipo)) state.tipo = '';
    if (state.sel && !state.grs.some((g) => g.id === state.sel)) state.sel = null;
    renderTabs();
    renderLista();
    renderFicha();
    syncMapa();
    if (pendente && state.grs.some((g) => g.id === pendente)) { const id = pendente; pendente = ''; selecionar(id); }
  }

  // o que veio do banco vai para a tela; na apresentação (?demo), junto com os GRs de exemplo
  function mostrar(d) {
    if (!DEMO) { aplicar(d); return; }
    aplicar(comExemplos(d));
    const reais = state.grs.some((g) => !g.id.startsWith('exemplo-'));
    demoEl.textContent = reais
      ? 'Apresentação: os GRs já cadastrados aparecem junto com GRs de exemplo.'
      : 'Exemplo para apresentação: estes GRs não são de verdade.';
  }

  async function atualizar() {
    try {
      const d = await buscar();
      try { localStorage.setItem(CACHE, JSON.stringify(d)); } catch { /* sem storage */ }
      mostrar(d);
    } catch {
      if (!state.pronto) { state.erro = true; renderLista(); }
    }
  }

  /* ---------- abas (uma por tipo de GR) ---------- */
  function renderTabs() {
    const total = (id) => state.grs.filter((g) => !id || g.type === id).length;
    const n = state.types.length;
    // "Todos": bolinha com todas as cores
    const todas = n ? `conic-gradient(${state.types.map((t, i) => `${t.color} ${(i / n) * 100}% ${((i + 1) / n) * 100}%`).join(', ')})` : '#fff';
    const tab = (id, nome, c) => `
      <button type="button" class="g-tab" data-tipo="${esc(id)}" aria-pressed="${state.tipo === id}">
        <span class="g-dot" style="--c:${c}"></span><span class="g-tab__nome">${esc(nome)}</span><span class="g-tab__n">${total(id)}</span>
      </button>`;
    tabsEl.innerHTML = tab('', 'Todos os GRs', todas) + state.types.map((t) => tab(t.id, t.name, t.color)).join('');
  }

  /* ---------- casas do tipo escolhido, por zona ---------- */
  function renderLista() {
    if (!state.pronto) {
      listaEl.innerHTML = state.erro
        ? '<div class="g-vazio"><p>Não foi possível carregar os GRs. Verifique a internet.</p><button type="button" class="btn btn--gray" data-de-novo>Tentar de novo</button></div>'
        : '<p class="g-vazio">Carregando os GRs…</p>';
      return;
    }
    const lista = state.grs.filter((g) => !state.tipo || g.type === state.tipo);
    const fim = '<p class="g-fim"><a href="../">Voltar ao site</a><a href="../membro/#meu-gr">Sou líder de GR</a></p>';
    if (!lista.length) {
      const t = state.types.find((x) => x.id === state.tipo);
      listaEl.innerHTML = `<p class="g-vazio">${t ? `Ainda não há GR de ${esc(t.name)} no mapa.` : 'Os GRs ainda estão sendo cadastrados. Em breve eles aparecem aqui.'}</p>${fim}`;
      return;
    }
    const grupos = new Map();
    lista.forEach((g) => { const k = grupoDe(g); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(g); });
    const ordem = (k) => { const i = ZONAS.indexOf(k); return i < 0 ? (k === 'Outras regiões' ? 99 : 50) : i; };
    const nomes = [...grupos.keys()].sort((a, b) => ordem(a) - ordem(b) || a.localeCompare(b, 'pt-BR'));
    listaEl.innerHTML = nomes.map((nome) => {
      const casas = grupos.get(nome).sort((a, b) => a.neighborhood.localeCompare(b.neighborhood, 'pt-BR') || a.leader.localeCompare(b.leader, 'pt-BR'));
      return `
        <button type="button" class="g-zona" data-zona="${esc(nome)}" aria-label="${esc(nome)}: ver no mapa"><span>${esc(nome)}</span><span>${casas.length} ${casas.length === 1 ? 'GR' : 'GRs'}</span></button>
        ${casas.map((g) => {
    const t = tipoDe(g);
    const sub = [state.tipo ? '' : t.name, g.neighborhood, quandoCurto(g)].filter(Boolean).join(' · ');
    return `
          <button type="button" class="g-casa" data-gr="${esc(g.id)}" aria-pressed="${state.sel === g.id}">
            <span class="g-dot" style="--c:${t.color}"></span>
            <span class="g-casa__txt"><strong>${esc(g.leader)}</strong><small>${esc(sub)}</small></span>
            ${icon('g-chev')}
          </button>`;
  }).join('')}`;
    }).join('') + fim;
  }

  /* ---------- ficha do GR escolhido ---------- */
  function qrSvg(texto) {
    if (!window.qrcode) return '';
    try {
      const q = window.qrcode(0, 'L');
      q.addData(texto);
      q.make();
      return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    } catch { return ''; }
  }

  function renderFicha() {
    const g = state.grs.find((x) => x.id === state.sel);
    if (!g) { fichaEl.hidden = true; fichaEl.innerHTML = ''; return; }
    const t = tipoDe(g);
    const local = [g.neighborhood, g.zone || (g.city && g.city !== 'Manaus' ? g.city : '')].filter(Boolean).join(' · ');
    const quando = quandoLongo(g);
    const numero = fone(g.whatsapp || state.whatsapp);
    const quem = g.whatsapp ? 'o líder' : 'a igreja';
    const msg = `Olá! Quero participar do GR de ${t.name} de ${g.leader}${g.neighborhood ? ` (${g.neighborhood})` : ''}.`;
    const link = numero ? `https://wa.me/${numero}?text=${encodeURIComponent(msg)}` : '';
    const qr = TOTEM && link ? qrSvg(link) : '';
    let cta = '';
    if (qr) {
      cta = `<div class="g-cta g-qr"><div class="g-qr__img">${qr}</div><div><strong>Quer participar?</strong><p>Aponte a câmera do celular para o código. Você fala com ${quem} pelo WhatsApp e recebe o endereço.</p></div></div>`;
    } else if (link && !TOTEM) {
      cta = `<div class="g-cta"><a class="btn btn--white" href="${esc(link)}" target="_blank" rel="noopener">${icon('g-whats')}Quero participar</a><p class="g-nota">Você fala com ${quem} pelo WhatsApp e recebe o endereço.</p></div>`;
    } else {
      cta = '<div class="g-cta"><p class="g-nota">Quer participar? Procure a recepção da igreja e diga qual GR você escolheu.</p></div>';
    }
    fichaEl.innerHTML = `
      <div class="g-ficha__topo">
        <span class="g-chip"><span class="g-dot" style="--c:${t.color}"></span>${esc(t.name)}</span>
        <button type="button" class="g-x" data-fechar aria-label="Fechar e voltar para a lista">${icon(emPe() ? 'g-left' : 'g-close')}<span>Voltar</span></button>
      </div>
      <h2 tabindex="-1">${esc(g.leader)}</h2>
      ${g.name ? `<p class="g-ficha__nome">${esc(g.name)}</p>` : ''}
      <ul class="g-info">
        ${local ? `<li>${icon('g-pin')}<span>${esc(local)}</span></li>` : ''}
        ${quando ? `<li>${icon('g-cal')}<span>${esc(quando)}</span></li>` : ''}
      </ul>
      ${g.about ? `<p class="g-sobre">${esc(g.about)}</p>` : ''}
      ${cta}`;
    fichaEl.hidden = false;
    fichaEl.scrollTop = 0;
  }

  /* ---------- escolher ---------- */
  function marcarLista(rolar) {
    listaEl.querySelectorAll('[data-gr]').forEach((b) => {
      const on = b.dataset.gr === state.sel;
      b.setAttribute('aria-pressed', String(on));
      if (on && rolar) b.scrollIntoView({ block: 'nearest' });
    });
  }

  function selecionar(id, { voar = true, rolar = true } = {}) {
    const g = id ? state.grs.find((x) => x.id === id) : null;
    state.sel = g ? g.id : null;
    if (g && state.tipo && g.type !== state.tipo) { state.tipo = ''; renderTabs(); renderLista(); syncFiltro(); }
    marcarLista(rolar);
    renderFicha();
    syncSel();
    if (g && voar && map) {
      map.flyTo({ center: [g.lng, g.lat], zoom: Math.max(map.getZoom(), 13.2), padding: folga(), duration: 900 });
    }
    try { history.replaceState(null, '', g ? `#${g.id}` : location.pathname + location.search); } catch { /* ignora */ }
  }

  function escolherTipo(id) {
    state.tipo = id;
    const g = state.grs.find((x) => x.id === state.sel);
    if (g && id && g.type !== id) selecionar(null);
    renderTabs();
    renderLista();
    listaEl.scrollTop = 0;
    syncFiltro();
    enquadrar(state.grs.filter((x) => !id || x.type === id), !id);
  }

  /* ---------- mapa ---------- */
  // espaço livre em volta do ponto: de lado, a ficha fica sobre o canto esquerdo do mapa
  function folga(base = 40) {
    const w = $('#mapa').clientWidth;
    const f = { top: base, bottom: base, left: base, right: base + (w > 500 ? 50 : 30) };   // à direita ficam os botões do mapa
    if (!emPe() && w >= 760 && !fichaEl.hidden) f.left = Math.min(fichaEl.offsetWidth + base + 20, w * 0.5);
    return f;
  }

  // mostra a cidade inteira ou só os pontos pedidos
  function enquadrar(pontos, cidade = true) {
    if (!map) return;
    const b = new maplibregl.LngLatBounds();
    if (cidade || !pontos.length) { b.extend(MANAUS[0]); b.extend(MANAUS[1]); }
    pontos.forEach((g) => b.extend([g.lng, g.lat]));
    map.fitBounds(b, { padding: folga(60), maxZoom: 13, duration: 900 });
  }

  function enquadrarZona(nome) {
    if (!map) return;
    const f = (window.CHAMA_ZONAS?.features || []).find((x) => x.properties.nome === nome);
    if (!f) { enquadrar(state.grs.filter((g) => grupoDe(g) === nome && (!state.tipo || g.type === state.tipo)), false); return; }
    const b = new maplibregl.LngLatBounds();
    f.geometry.coordinates[0].forEach((p) => b.extend(p));
    map.fitBounds(b, { padding: folga(50), maxZoom: 14, duration: 900 });
  }

  const pontosGeo = () => ({
    type: 'FeatureCollection',
    features: state.grs.map((g) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [g.lng, g.lat] }, properties: { id: g.id, type: g.type, color: tipoDe(g).color } })),
  });

  function syncFiltro() {
    if (!mapaPronto) return;
    const f = state.tipo ? ['==', ['get', 'type'], state.tipo] : null;
    map.setFilter('gr-pulso', f);
    map.setFilter('gr-brilho', f);
    map.setFilter('gr-ponto', f);
  }
  function syncSel() {
    if (!mapaPronto) return;
    const f = ['==', ['get', 'id'], state.sel || ''];
    map.setFilter('gr-sel-anel', f);
    map.setFilter('gr-sel-ponto', f);
  }
  function syncMapa() {
    if (!mapaPronto) return;
    map.getSource('grs').setData(pontosGeo());
    syncFiltro();
    syncSel();
  }

  /* ---------- pulso dos pontos ---------- */
  // Todos os pontos pulsam juntos, sem parar: o ponto cresce um pouco e solta uma onda da cor do tipo, que abre e some.
  const R_PONTO = [6, 8.5, 11];   // raio do ponto nos zooms 9, 13 e 16
  const PULSO_MS = 2200;          // um pulso a cada tanto
  const raio = (a, b, c) => ['interpolate', ['linear'], ['zoom'], 9, a, 13, b, 16, c];
  const SEM_TRANSICAO = { duration: 0, delay: 0 };   // o pulso manda o valor de cada quadro; o mapa não pode suavizar por conta própria
  function pulsar() {
    const calmo = matchMedia('(prefers-reduced-motion: reduce)');
    const por = (camada, prop, v) => map.setPaintProperty(camada, prop, v, { validate: false });
    let ultimo = 0;
    let parado = true;
    const quadro = (agora) => {
      requestAnimationFrame(quadro);
      if (agora - ultimo < 33 || !mapaPronto) return;   // 30 quadros por segundo bastam
      ultimo = agora;
      try {
        if (!map.getLayer('gr-pulso')) return;
        // descansa atrás da tela de espera do totem e no aparelho em que a pessoa pediu menos movimento
        if (calmo.matches || (TOTEM && !esperaEl.hidden)) {
          if (!parado) { parado = true; por('gr-pulso', 'circle-opacity', 0); por('gr-ponto', 'circle-radius', raio(...R_PONTO)); }
          return;
        }
        parado = false;
        const t = (agora % PULSO_MS) / PULSO_MS;
        const bate = t < 0.3 ? Math.sin((Math.PI * t) / 0.3) : 0;   // o ponto cresce um pouco e volta
        const p = Math.min(Math.max((t - 0.1) / 0.8, 0), 1);         // a onda sai quando o ponto está no auge
        por('gr-ponto', 'circle-radius', raio(...R_PONTO.map((r) => r * (1 + 0.1 * bate))));
        por('gr-pulso', 'circle-radius', raio(...R_PONTO.map((r) => r * (1 + 2.4 * (1 - (1 - p) ** 3)))));   // abre rápido e vai freando
        por('gr-pulso', 'circle-opacity', p > 0 ? (tema === 'light' ? 0.6 : 0.85) * (1 - p) ** 1.25 : 0);   // no escuro a cor precisa de mais força
      } catch { /* o mapa está trocando de fundo: o próximo quadro tenta de novo */ }
    };
    requestAnimationFrame(quadro);
  }

  function avisar(texto, canto = false) { avisoEl.textContent = texto; avisoEl.classList.toggle('g-aviso--canto', canto); avisoEl.hidden = false; }

  async function iniciarMapa() {
    const M = window.CHAMA_MAPA;
    const semMapa = 'Não foi possível carregar o mapa. A lista de GRs continua funcionando.';
    if (!M || !window.maplibregl) { avisar(semMapa); return; }
    let style;
    try { style = await M.estilo(tema); } catch { avisar(semMapa); return; }
    map = new maplibregl.Map({
      container: 'mapa', style,
      bounds: MANAUS, fitBoundsOptions: { padding: 40 },
      minZoom: 8.5, maxZoom: 16, maxBounds: LIMITE,
      attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
    });
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    map.on('error', () => { /* falha de um pedaço do mapa não derruba a página */ });
    // o mapa do Google não chegou: entra o de reserva. Sem nenhum dos dois, as zonas e os GRs continuam no lugar
    M.vigiar(map, async () => {
      if (await porFundo() === false) avisar('As ruas do mapa não carregaram agora. As zonas e os GRs continuam no lugar certo.', true);
    });

    // a cada fundo carregado (o primeiro e os das trocas de tema): zonas e GRs entram de novo por cima
    map.on('style.load', () => {
      if (map.getSource('grs')) return;
      const claro = tema === 'light';
      M.zonas(map, true, tema);   // a cidade pintada, a linha entre as zonas e o nome de cada uma
      // GRs: ponto com a cor do tipo e borda branca. No escuro, um brilho da cor em volta; no claro, uma sombra.
      map.addSource('grs', { type: 'geojson', data: pontosGeo() });
      // a onda do pulso: nasce escondida atrás do ponto, na cor do tipo (quem mexe nela é pulsar())
      map.addLayer({ id: 'gr-pulso', type: 'circle', source: 'grs', paint: { 'circle-radius': raio(...R_PONTO), 'circle-color': ['get', 'color'], 'circle-opacity': 0, 'circle-blur': 0.2, 'circle-radius-transition': SEM_TRANSICAO, 'circle-opacity-transition': SEM_TRANSICAO } });
      map.addLayer({ id: 'gr-brilho', type: 'circle', source: 'grs', paint: claro
        ? { 'circle-radius': raio(9, 12, 15), 'circle-color': '#0b2416', 'circle-opacity': 0.3, 'circle-blur': 0.6, 'circle-translate': [0, 1.5] }
        : { 'circle-radius': raio(13, 20, 26), 'circle-color': ['get', 'color'], 'circle-opacity': 0.3, 'circle-blur': 0.75 } });
      map.addLayer({ id: 'gr-ponto', type: 'circle', source: 'grs', paint: { 'circle-radius': raio(...R_PONTO), 'circle-radius-transition': SEM_TRANSICAO, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
      map.addLayer({ id: 'gr-sel-anel', type: 'circle', source: 'grs', filter: ['==', ['get', 'id'], ''], paint: claro
        ? { 'circle-radius': raio(14, 17, 21), 'circle-color': 'rgba(11,36,22,.12)', 'circle-stroke-color': '#0b2416', 'circle-stroke-width': 2.5 }
        : { 'circle-radius': raio(14, 17, 21), 'circle-color': 'rgba(255,255,255,.14)', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } });
      map.addLayer({ id: 'gr-sel-ponto', type: 'circle', source: 'grs', filter: ['==', ['get', 'id'], ''], paint: { 'circle-radius': raio(7.5, 10, 13), 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } });
      mapaPronto = true;
      ctlEl.hidden = false;
      syncMapa();
      if (primeiraVez) {
        primeiraVez = false;
        const g = state.grs.find((x) => x.id === state.sel);
        if (g) map.jumpTo({ center: [g.lng, g.lat], zoom: 13.2, padding: folga() });
      }
    });

    // toque no mapa: pega o ponto mais perto do dedo (o dedo é maior que o ponto)
    const pertoDe = (p) => {
      const r = TOTEM || matchMedia('(pointer: coarse)').matches ? 26 : 14;
      const fs = map.queryRenderedFeatures([[p.x - r, p.y - r], [p.x + r, p.y + r]], { layers: ['gr-ponto'] });
      let melhor = null, menor = Infinity;
      fs.forEach((f) => {
        const q = map.project(f.geometry.coordinates);
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < menor) { menor = d; melhor = f.properties.id; }
      });
      return melhor;
    };
    map.on('click', (e) => { if (mapaPronto) selecionar(pertoDe(e.point), { voar: true }); });
    map.on('mousemove', (e) => { if (mapaPronto) map.getCanvas().style.cursor = pertoDe(e.point) ? 'pointer' : ''; });
    pulsar();
  }

  /* ---------- modo claro e modo escuro ---------- */
  function mostrarTema() {
    html.setAttribute('data-theme', tema);
    const b = $('[data-tema]');
    if (b) {
      const texto = tema === 'dark' ? 'Mudar para o modo claro' : 'Mudar para o modo escuro';
      b.innerHTML = `${icon(tema === 'dark' ? 'g-sol' : 'g-lua')}<span>${tema === 'dark' ? 'Modo claro' : 'Modo escuro'}</span>`;
      b.setAttribute('aria-label', texto);
      b.title = texto;
    }
    $('meta[name="theme-color"]')?.setAttribute('content', tema === 'dark' ? '#0a0a0a' : '#ffffff');
  }

  async function porTema(novo, guardar = true) {
    novo = novo === 'light' ? 'light' : 'dark';
    if (novo === tema) return;
    tema = novo;
    mostrarTema();
    // na tela de toque a escolha não fica guardada: quem manda é o endereço
    if (guardar && !TOTEM) { try { localStorage.setItem(TEMA_KEY, tema); } catch { /* sem lugar para guardar */ } }
    porFundo();
  }

  // põe no mapa o fundo do tema atual (na troca de tema e quando entra o mapa de reserva)
  async function porFundo() {
    if (!map) return null;
    const meu = ++pedidoTema;
    let style;
    try { style = await window.CHAMA_MAPA.estilo(tema); } catch { return false; }   // sem o fundo novo, o mapa fica como estava
    if (meu !== pedidoTema) return null;
    mapaPronto = false;
    map.setStyle(style, { diff: false });
    return true;
  }

  /* ---------- cliques ---------- */
  $('[data-tema]')?.addEventListener('click', () => porTema(tema === 'dark' ? 'light' : 'dark'));
  tabsEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tipo]');
    if (b) escolherTipo(b.dataset.tipo);
  });
  listaEl.addEventListener('click', (e) => {
    const casa = e.target.closest('[data-gr]');
    if (casa) { selecionar(casa.dataset.gr, { rolar: false }); return; }
    const zona = e.target.closest('[data-zona]');
    if (zona) { enquadrarZona(zona.dataset.zona); return; }
    if (e.target.closest('[data-de-novo]')) { state.erro = false; renderLista(); atualizar(); }
  });
  fichaEl.addEventListener('click', (e) => { if (e.target.closest('[data-fechar]')) selecionar(null); });
  ctlEl.addEventListener('click', (e) => {
    if (!map) return;
    const z = e.target.closest('[data-zoom]');
    if (z) { if (z.dataset.zoom === '1') map.zoomIn(); else map.zoomOut(); return; }
    if (e.target.closest('[data-tudo]')) enquadrar([], true);
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.sel) selecionar(null); });
  addEventListener('resize', () => { if (state.sel) renderFicha(); });

  /* ---------- exemplo para apresentação (?demo) ---------- */
  function exemplo() {
    const T = [{ id: 'casais', name: 'Casais', color: '#f43f5e' }, { id: 'solteiros', name: 'Solteiros', color: '#3b82f6' }, { id: 'jovens', name: 'Jovens', color: '#f59e0b' }];
    const G = [
      ['casais', 'Lucas e Ana', 'Cidade Nova', -3.031, -59.975, 4, '20:00'], ['casais', 'Rafael e Bruna', 'Novo Aleixo', -3.045, -59.946, 3, '19:30'],
      ['casais', 'Diego e Camila', 'Flores', -3.054, -60.008, 5, '20:00'], ['casais', 'Thiago e Larissa', 'Ponta Negra', -3.071, -60.091, 4, '19:30'],
      ['casais', 'André e Patrícia', 'Adrianópolis', -3.104, -60.013, 2, '20:00'], ['casais', 'Marcos e Juliana', 'Coroado', -3.085, -59.981, 6, '19:00'],
      ['casais', 'Felipe e Renata', 'Japiim', -3.113, -59.977, 3, '20:00'], ['casais', 'Paulo e Sara', 'Alvorada', -3.076, -60.05, 5, '19:30'],
      ['solteiros', 'Gabriel', 'Cidade Nova', -3.022, -59.968, 2, '19:30'], ['solteiros', 'Mariana', 'Parque Dez de Novembro', -3.089, -60.017, 4, '20:00'],
      ['solteiros', 'Pedro', 'São José Operário', -3.065, -59.94, 3, '19:30'], ['solteiros', 'Letícia', 'Dom Pedro', -3.085, -60.044, 5, '20:00'],
      ['solteiros', 'Vinícius', 'Centro', -3.13, -60.022, 1, '19:30'], ['solteiros', 'Amanda', 'Tarumã', -3.023, -60.066, 6, '18:00'],
      ['jovens', 'João', 'Cidade Nova', -3.036, -59.983, 6, '19:00'], ['jovens', 'Beatriz', 'Jorge Teixeira', -3.028, -59.929, 5, '19:30'],
      ['jovens', 'Matheus', 'Compensa', -3.101, -60.057, 6, '18:30'], ['jovens', 'Isabela', 'Petrópolis', -3.11, -59.994, 5, '19:30'],
      ['jovens', 'Samuel', 'Santa Etelvina', -2.988, -60.01, 6, '19:00'], ['jovens', 'Júlia', 'Planalto', -3.065, -60.055, 3, '19:30'],
      ['jovens', 'Davi', 'Zumbi dos Palmares', -3.081, -59.948, 6, '18:00'], ['jovens', 'Lara', 'Aleixo', -3.098, -60.0, 4, '19:30'],
    ];
    return {
      types: T, whatsapp: '5592984045474',   // o WhatsApp da igreja que o site já mostra
      grs: G.map(([type, leader, neighborhood, lat, lng, weekday, time], i) => ({
        id: `exemplo-${i + 1}`, type, leader, name: '', weekday, time, neighborhood, city: 'Manaus',
        zone: window.CHAMA_ZONA_DE ? window.CHAMA_ZONA_DE(lat, lng) : '', lat, lng, whatsapp: null,
        about: i % 3 === 0 ? 'Um tempo para conversar, orar e crescer juntos. Todo mundo é bem-vindo.' : '',
      })),
    };
  }

  // Apresentação: os GRs de exemplo e, junto, os que já estão cadastrados de verdade (d = o que o banco devolveu).
  // O tipo com o mesmo nome vira um só (vale a cor do banco); o exemplo sai quando já existe um GR de verdade com
  // o mesmo nome de líder; os de verdade vão por último, para o ponto deles ficar por cima no mapa.
  function comExemplos(d) {
    const ex = exemplo();
    const chave = (s) => String(s || '').trim().toLowerCase();
    const tipos = (Array.isArray(d?.types) ? d.types : []).filter((t) => t && t.id && t.name);
    const ids = new Set(tipos.map((t) => String(t.id)));
    const idDoNome = new Map(tipos.map((t) => [chave(t.name), t.id]));
    const reais = (Array.isArray(d?.grs) ? d.grs : []).filter((g) => g && g.id);
    const lideres = new Set(reais.map((g) => chave(g.leader)));
    const novoId = new Map(ex.types.map((t) => [t.id, idDoNome.get(chave(t.name)) || (ids.has(t.id) ? `exemplo-${t.id}` : t.id)]));
    return {
      types: [...tipos, ...ex.types.filter((t) => !idDoNome.has(chave(t.name))).map((t) => ({ ...t, id: novoId.get(t.id) }))],
      whatsapp: d?.whatsapp || ex.whatsapp,
      grs: [...ex.grs.filter((g) => !lideres.has(chave(g.leader))).map((g) => ({ ...g, type: novoId.get(g.type) })), ...reais],
    };
  }

  /* ---------- tela de toque da igreja ---------- */
  function voltarAoComeco() {
    state.tipo = '';
    selecionar(null);
    renderTabs();
    renderLista();
    listaEl.scrollTop = 0;
    syncFiltro();
    if (map) map.fitBounds(MANAUS, { padding: 40, duration: 0 });
    porTema(TEMA_INICIAL, false);
  }

  function ligarTotem() {
    const inicio = Date.now();
    let ultimo = Date.now();
    const mexeu = () => { ultimo = Date.now(); };
    ['pointerdown', 'pointermove', 'touchstart', 'wheel', 'keydown'].forEach((ev) => addEventListener(ev, mexeu, { passive: true, capture: true }));
    esperaEl.addEventListener('click', () => { esperaEl.hidden = true; mexeu(); });
    addEventListener('contextmenu', (e) => e.preventDefault());
    // iPad: sem zoom da página com dois dedos fora do mapa
    addEventListener('gesturestart', (e) => e.preventDefault());
    esperaEl.hidden = false;
    setInterval(() => {
      if (!esperaEl.hidden || Date.now() - ultimo < ESPERA_MS) return;
      // parada há muito tempo: recarrega para pegar a versão nova da página; senão só volta ao começo
      if (Date.now() - inicio > 6 * 60 * 60 * 1000 && navigator.onLine) { location.reload(); return; }
      voltarAoComeco();
      esperaEl.hidden = false;
    }, 5000);
  }

  /* ---------- início ---------- */
  function iniciar() {
    try { pendente = decodeURIComponent(location.hash.slice(1)); } catch { pendente = ''; }
    mostrarTema();
    renderTabs();
    renderLista();
    const temBanco = !!(CFG.supabaseUrl && CFG.supabaseKey);
    let guardado = null;   // o que este aparelho já viu do banco
    try { guardado = JSON.parse(localStorage.getItem(CACHE) || 'null'); } catch { /* sem cache */ }
    if (DEMO) {
      // apresentação: os GRs de exemplo aparecem na hora, com os já cadastrados que este aparelho já viu
      demoEl.hidden = false;
      mostrar(guardado);
    } else if (!temBanco) {
      state.erro = true;
      renderLista();
    } else if (guardado) {
      aplicar(guardado);   // o que já foi visto aparece na hora
    }
    if (temBanco) {
      // a conferência com o banco vem logo atrás
      atualizar();
      setInterval(() => { if (!document.hidden) atualizar(); }, ATUALIZA_MS);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) atualizar(); });
    }
    iniciarMapa();
    if (TOTEM) ligarTotem();
  }

  iniciar();
})();
