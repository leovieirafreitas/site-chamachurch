/* =========================================================
   Mapa usado nas telas de GR (página /grs, Área do Membro e admin).
   Biblioteca: MapLibre GL. Fundo: o mapa do Google, o mesmo do sistema de gestão (ruas e bairros sempre atualizados).
   Se o Google não responder, entra sozinho o mapa de reserva (OpenFreeMap).
   CHAMA_MAPA.estilo(tema) e CHAMA_MAPA.zonas(mapa, comNome, tema): tema é 'dark' (padrão) ou 'light'.
   CHAMA_MAPA.vigiar(mapa, trocar): chama trocar() se o mapa do Google não chegar (aí estilo() já devolve o de reserva).
   ========================================================= */
window.CHAMA_MAPA = (() => {
  'use strict';

  const LIB = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.2/dist/maplibre-gl';
  const LIB_JS = 'sha384-X6kbdejl82fAIaiA17OIV7LfhWyT6rQvwuUjE6h1+vcrMM+DMjVkzy6lgHDrNksF';
  const LIB_CSS = 'sha384-uTttxo/aOKbdE5RlD/SPzSDoDmNvGlUYPjONi2MN/b7c9HPSvW07OIuyP7uL6jxK';
  const MANAUS = [[-60.1156, -3.1624], [-59.8228, -2.914]];   // a cidade inteira (canto de baixo/esquerda, canto de cima/direita)
  const LIMITE = [[-61.3, -4.1], [-58.8, -2.1]];              // até onde dá para arrastar o mapa

  // carrega a biblioteca do mapa só quando a tela precisa (a página /grs já traz no HTML)
  let pedido = null;
  function lib() {
    if (window.maplibregl) return Promise.resolve(window.maplibregl);
    if (!pedido) {
      pedido = new Promise((ok, falha) => {
        const css = document.createElement('link');
        css.rel = 'stylesheet'; css.href = `${LIB}.css`; css.integrity = LIB_CSS; css.crossOrigin = 'anonymous';
        document.head.appendChild(css);
        const js = document.createElement('script');
        js.src = `${LIB}.js`; js.integrity = LIB_JS; js.crossOrigin = 'anonymous';
        js.onload = () => (window.maplibregl ? ok(window.maplibregl) : falha(new Error('mapa')));
        js.onerror = () => { pedido = null; falha(new Error('mapa')); };
        document.head.appendChild(js);
      });
    }
    return pedido;
  }

  /* ---------- os dois temas do mapa ----------
     dark  = fundo escuro (o do site);  light = fundo claro (modo claro da página /grs).
     Nos dois, a cidade (o que está dentro das 6 zonas) é pintada de verde, para não ficar tudo de uma cor só. */
  const TEMAS = {
    dark: {
      url: 'https://tiles.openfreemap.org/styles/dark',
      cidade: '#204531',                       // por dentro das zonas
      divisa: '#a7f3c0', divisaOp: 0.55,       // linha entre as zonas
      zonaNome: '#ffffff', zonaHalo: 'rgba(0,0,0,.8)',
      pinta: {
        background: ['background-color', '#0c0c0c'],
        water: ['fill-color', '#15222d'], waterway: ['line-color', '#15222d'],
        landuse_residential: ['fill-color', 'rgba(0,0,0,0)'],
        landcover_wood: ['fill-color', 'rgba(0,0,0,.2)'], landuse_park: ['fill-color', 'rgba(0,0,0,.2)'],
        building: ['fill-color', 'rgba(255,255,255,.035)'],
        // pistas de aeroporto: no estilo original são riscos pretos, que parecem defeito
        'aeroway-runway': ['line-color', '#376349'], 'aeroway-runway-casing': ['line-color', '#18301f'],
        'aeroway-taxiway': ['line-color', '#2d5540'], 'aeroway-area': ['fill-color', 'rgba(0,0,0,.14)'],
        highway_path: ['line-color', '#2c5641'],
        highway_minor: ['line-color', '#2e5a43'],
        highway_major_inner: ['line-color', '#41785a'], highway_major_casing: ['line-color', '#18301f'], highway_major_subtle: ['line-color', '#3b6e53'],
        highway_motorway_inner: ['line-color', '#4f8d6b'], highway_motorway_casing: ['line-color', '#18301f'], highway_motorway_subtle: ['line-color', '#457d5f'],
        water_name: ['text-color', '#5f7f97'],
        highway_name_other: ['text-color', '#7d9a88'], highway_name_motorway: ['text-color', '#7d9a88'],
      },
      nomes: /^place_/, nomeCor: '#b4c6ba', nomePequeno: /^place_(suburb|other)$/,
      // no mapa do Google: cor atrás da imagem, o verde da cidade (transparente, por cima) e a etiqueta de cada zona
      google: { fundo: '#0c0c0c', cidade: '#53d890', cidadeOp: 0.28 },
      etiqueta: { fundo: 'rgba(10,10,10,.82)', borda: 'rgba(255,255,255,.22)', texto: '#ffffff' },
    },
    light: {
      url: 'https://tiles.openfreemap.org/styles/positron',
      cidade: '#d3f0da',
      divisa: '#2f8f58', divisaOp: 0.75,
      zonaNome: '#17402a', zonaHalo: 'rgba(255,255,255,.9)',
      pinta: {
        background: ['background-color', '#eef0ec'],
        water: ['fill-color', '#b7d6ec'], waterway: ['line-color', '#b7d6ec'],
        landuse_residential: ['fill-color', 'rgba(0,0,0,0)'],
        park: ['fill-color', 'rgba(34,139,84,.09)'], landcover_wood: ['fill-color', 'rgba(34,139,84,.09)'],
        building: ['fill-color', 'rgba(0,0,0,.04)'],
        'aeroway-area': ['fill-color', 'rgba(255,255,255,.45)'],
        highway_path: ['line-color', '#f4fbf6'],
        highway_minor: ['line-color', '#f4fbf6'],
        highway_major_inner: ['line-color', '#ffffff'], highway_major_casing: ['line-color', '#a9cdb4'], highway_major_subtle: ['line-color', '#fbfffc'],
        highway_motorway_inner: ['line-color', '#ffffff'], highway_motorway_casing: ['line-color', '#9cc4a8'], highway_motorway_subtle: ['line-color', '#fbfffc'],
        highway_motorway_bridge_inner: ['line-color', '#ffffff'], highway_motorway_bridge_casing: ['line-color', '#9cc4a8'],
        water_name_point_label: ['text-color', '#3f6d92'], water_name_line_label: ['text-color', '#3f6d92'], waterway_line_label: ['text-color', '#3f6d92'],
        'highway-name-path': ['text-color', '#5d7767'], 'highway-name-minor': ['text-color', '#5d7767'], 'highway-name-major': ['text-color', '#4d6657'],
      },
      nomes: /^label_/, nomeCor: '#33443a', nomePequeno: /^label_(other|village)$/,
      esconde: /shield/,   // plaquinhas de rodovia: desenho de outro país
      google: { fundo: '#f2f3f4', cidade: '#2fbf62', cidadeOp: 0.18 },
      etiqueta: { fundo: 'rgba(255,255,255,.92)', borda: 'rgba(23,64,42,.28)', texto: '#17402a' },
    },
  };
  const temaDe = (t) => (t === 'light' ? 'light' : 'dark');

  // os estilos originais são quase de uma cor só: aqui as ruas, a água e os nomes ganham contraste e as cores do site
  function ajustar(style, T) {
    style.layers = style.layers.filter((l) => !(T.esconde && T.esconde.test(l.id)));
    style.layers.forEach((l) => {
      const p = T.pinta[l.id];
      if (p) {
        l.paint = { ...(l.paint || {}), [p[0]]: p[1] };
        if (l.type === 'fill') {
          delete l.paint['fill-outline-color']; delete l.paint['fill-opacity'];
          // cor transparente: sem o contorno fininho, que apareceria mais forte que o miolo
          if (/^rgba/.test(p[1])) l.paint['fill-antialias'] = false;
        }
      }
      if (l.type !== 'symbol' || !l.layout || !l.layout['text-field']) return;
      // nomes como são escritos aqui (o estilo original prefere o nome em inglês)
      l.layout['text-field'] = ['coalesce', ['get', 'name:pt'], ['get', 'name']];
      if (T.nomes.test(l.id)) {
        l.layout['text-size'] = T.nomePequeno.test(l.id) ? 12 : 14;
        l.paint = { ...(l.paint || {}), 'text-color': T.nomeCor };
      }
    });
    return style;
  }

  /* ---------- fundo: mapa do Google ----------
     O Google entrega o mapa em quadradinhos de imagem, já com as ruas e os nomes, no mesmo endereço que o sistema de gestão usa
     (não pede chave). O visual vai no próprio endereço ("apistyle"): no claro é o mapa normal do Google, só sem os pontos de
     comércio; no escuro é o mesmo mapa nas cores do site (fundo preto, ruas verdes).
     Cada regra: s.t = o que é (2 comércio, 3 rua, 49 rodovia, 50 avenida, 4 transporte, 6 água), s.e = qual parte
     (g desenho, g.s contorno, l.t.f letra, l.t.s contorno da letra, l.i ícone), p.c = cor, p.v = aparece ou não. */
  const GOOGLE = {
    light: [['s.t:2', 'p.v:off']],
    dark: [
      ['s.e:g', 'p.c:#ff0c0c0c'], ['s.e:l.t.s', 'p.c:#ff0c0c0c'], ['s.e:l.t.f', 'p.c:#ffb4c6ba'], ['s.e:l.i', 'p.v:off'],
      ['s.t:2', 'p.v:off'], ['s.t:4', 'p.v:off'],
      ['s.t:3', 's.e:g', 'p.c:#ff2e5a43'], ['s.t:3', 's.e:g.s', 'p.c:#ff18301f'],
      ['s.t:50', 's.e:g', 'p.c:#ff41785a'], ['s.t:49', 's.e:g', 'p.c:#ff4f8d6b'],
      ['s.t:3', 's.e:l.t.f', 'p.c:#ff7d9a88'],
      ['s.t:6', 's.e:g', 'p.c:#ff15222d'], ['s.t:6', 's.e:l.t.f', 'p.c:#ff5f7f97'],
    ],
  };
  function estiloGoogle(t) {
    const visual = encodeURIComponent(GOOGLE[t].map((r) => r.join('|')).join(','));
    return {
      version: 8,
      sources: {
        google: {
          type: 'raster', tileSize: 256, maxzoom: 20, attribution: 'Mapa © Google',
          // scale=2: imagem em dobro, para as letras ficarem nítidas em qualquer tela
          tiles: ['mt0', 'mt1', 'mt2', 'mt3'].map((h) => `https://${h}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=pt-BR&scale=2&apistyle=${visual}`),
        },
      },
      layers: [
        { id: 'fundo', type: 'background', paint: { 'background-color': TEMAS[t].google.fundo } },
        { id: 'google', type: 'raster', source: 'google', paint: { 'raster-fade-duration': 200 } },
      ],
    };
  }

  // o mapa do Google não respondeu nesta página: daqui em diante vale o mapa de reserva
  let semGoogle = false;
  function vigiar(map, trocar) {
    let chegou = false, falhas = 0, feito = false;
    const doGoogle = (e) => e && e.sourceId === 'google';
    map.on('data', (e) => { if (doGoogle(e) && e.tile) chegou = true; });
    map.on('error', (e) => {
      if (feito || chegou || !doGoogle(e) || ++falhas < 3) return;
      feito = true; semGoogle = true;
      trocar();
    });
  }

  /* ---------- reserva: OpenFreeMap (gratuito, sem chave) ---------- */
  const estilos = {};
  function estilo(tema) {
    const t = temaDe(tema);
    if (!semGoogle) return Promise.resolve(estiloGoogle(t));
    if (!estilos[t]) {
      estilos[t] = fetch(TEMAS[t].url)
        .then((res) => { if (!res.ok) throw new Error(String(res.status)); return res.json(); })
        .then((s) => ajustar(s, TEMAS[t]))
        .catch((e) => { estilos[t] = null; throw e; });
    }
    // cada mapa recebe a sua cópia
    return estilos[t].then((s) => JSON.parse(JSON.stringify(s)));
  }

  // as divisas, cada trecho uma vez só (a divisa entre duas zonas existe no desenho das duas)
  function divisas(z) {
    const visto = new Set();
    const linhas = [];
    z.features.forEach((f) => f.geometry.coordinates.forEach((anel) => {
      let atual = null;
      for (let i = 1; i < anel.length; i++) {
        const a = anel[i - 1], b = anel[i];
        if (visto.has(`${b}|${a}`) || visto.has(`${a}|${b}`)) { atual = null; continue; }
        visto.add(`${a}|${b}`);
        if (!atual) { atual = [a]; linhas.push(atual); }
        atual.push(b);
      }
    }));
    return { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: linhas } };
  }

  // etiqueta com o nome da zona, desenhada aqui mesmo: o mapa do Google já vem com os nomes dele gravados na imagem,
  // e texto solto por cima ficaria embolado
  function etiqueta(texto, C) {
    const r = 3, alt = 22 * r, lado = 10 * r;   // desenhada em triplo: nítida também no celular e quando o mapa a aumenta
    const c = document.createElement('canvas');
    let x = c.getContext('2d');
    const preparar = () => {
      x.font = `600 ${11 * r}px ${getComputedStyle(document.body).fontFamily || 'sans-serif'}`;
      if ('letterSpacing' in x) x.letterSpacing = `${1.4 * r}px`;
    };
    preparar();
    const larg = Math.ceil(x.measureText(texto).width) + lado * 2;
    c.width = larg; c.height = alt;
    x = c.getContext('2d'); preparar();
    const q = alt / 2 - r / 2, m = r / 2;
    x.beginPath();
    x.moveTo(m + q, m); x.lineTo(larg - m - q, m);
    x.arc(larg - m - q, alt / 2, q, -Math.PI / 2, Math.PI / 2);
    x.lineTo(m + q, alt - m);
    x.arc(m + q, alt / 2, q, Math.PI / 2, -Math.PI / 2);
    x.closePath();
    x.fillStyle = C.fundo; x.fill();
    x.lineWidth = r; x.strokeStyle = C.borda; x.stroke();
    x.fillStyle = C.texto; x.textBaseline = 'middle';
    x.fillText(texto, lado + ('letterSpacing' in x ? 0.7 * r : 0), alt / 2 + r * 0.6);
    return { dados: x.getImageData(0, 0, larg, alt), r };
  }

  // as duas zonas do centro são pequenas e vizinhas: uma etiqueta sobe e a outra desce, para não ficarem uma em cima da outra
  // (e a da Oeste desce um pouco, para não encostar na da Norte na tela do celular)
  const DESVIO = { 'Zona Centro-Sul': -14, 'Zona Centro-Oeste': 14, 'Zona Oeste': 8 };
  const DEPOIS = ['Zona Centro-Sul', 'Zona Centro-Oeste'];   // se faltar espaço, estas esperam

  // a cidade pintada por dentro das zonas, a linha entre as zonas e o nome de cada uma (precisa de js/manaus-zonas.js)
  function zonas(map, comNome = true, tema = 'dark') {
    const z = window.CHAMA_ZONAS;
    if (!z) return;
    const T = TEMAS[temaDe(tema)];
    const camadas = map.getStyle().layers;
    const primeiroNome = camadas.find((l) => l.type === 'symbol')?.id;
    map.addSource('zonas', { type: 'geojson', data: z, tolerance: 0 });
    if (map.getSource('google')) {
      // mapa do Google (imagem pronta): o verde vai por cima, transparente, e as ruas e os nomes aparecem através dele
      map.addLayer({ id: 'zonas-fundo', type: 'fill', source: 'zonas', paint: { 'fill-color': T.google.cidade, 'fill-opacity': T.google.cidadeOp, 'fill-antialias': false } });
    } else {
      // mapa de reserva: logo acima do fundo, e a água, as ruas e os nomes ficam por cima da cor
      map.addLayer({ id: 'zonas-fundo', type: 'fill', source: 'zonas', paint: { 'fill-color': T.cidade } }, camadas[1]?.id);
    }
    map.addSource('zonas-divisa', { type: 'geojson', data: divisas(z) });
    map.addLayer({ id: 'zonas-linha', type: 'line', source: 'zonas-divisa', layout: { 'line-join': 'round' }, paint: { 'line-color': T.divisa, 'line-opacity': T.divisaOp, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1, 14, 1.8], 'line-dasharray': [3, 2.5] } }, primeiroNome);
    if (!comNome) return;
    const meio = (ring) => {
      let x = 0, y = 0, a = 0;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
        a += f; x += (ring[j][0] + ring[i][0]) * f; y += (ring[j][1] + ring[i][1]) * f;
      }
      return [x / (3 * a), y / (3 * a)];
    };
    z.features.forEach((f) => {
      const id = `zona-${f.properties.nome}`;
      if (map.hasImage(id)) return;
      const e = etiqueta(f.properties.nome.toUpperCase(), T.etiqueta);
      map.addImage(id, e.dados, { pixelRatio: e.r });
    });
    map.addSource('zonas-nome', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: z.features.map((f) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: meio(f.geometry.coordinates[0]) }, properties: { nome: f.properties.nome, desvio: [0, DESVIO[f.properties.nome] || 0], vez: DEPOIS.includes(f.properties.nome) ? 1 : 0 } })) },
    });
    // some de perto (a zona inteira já não cabe na tela) e, de longe (celular), as etiquetas que baterem uma na outra:
    // as quatro zonas grandes têm a vez, as duas do centro aparecem quando couberem.
    // No mapa de reserva, os nomes de bairro que baterem nela também somem
    map.addLayer({
      id: 'zonas-nome', type: 'symbol', source: 'zonas-nome', maxzoom: 12.6,
      layout: { 'icon-image': ['concat', 'zona-', ['get', 'nome']], 'icon-size': ['interpolate', ['linear'], ['zoom'], 9, 0.75, 11, 1, 12, 1.15], 'icon-offset': ['get', 'desvio'], 'icon-padding': 1, 'symbol-sort-key': ['get', 'vez'] },
      paint: { 'icon-opacity': 0.95 },
    });
  }

  return { lib, estilo, zonas, vigiar, MANAUS, LIMITE };
})();
