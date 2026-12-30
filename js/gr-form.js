/* =========================================================
   Formulário de um GR: nome, dia e horário, endereço (CEP → rua e bairro) e o ponto no mapa.
   O mesmo formulário serve ao líder (Área do Membro → Meu GR) e ao admin (aba GRs).

   Como o ponto é achado:
     1. o CEP traz a rua, o bairro e a cidade (ViaCEP);
     2. o CEP + o número da casa viram o ponto na frente da casa, pelo cadastro de endereços do IBGE (Censo 2022)
        guardado no próprio site (assets/enderecos/, feito por ferramentas/enderecos-manaus.py). Só Manaus;
     3. sem CEP, sem número ou fora de Manaus: a rua + o bairro viram um ponto no meio da rua (OpenStreetMap);
     4. a pessoa confere e, se precisar, arrasta o ponto ou toca no lugar certo.
   A zona sai do ponto (js/manaus-zonas.js).

   Uso:  const f = CHAMA_GR_FORM.montar(elemento, gr, { cor: '#f43f5e', aoMudar: () => {}, admin: false });
         f.ler()      -> os valores, prontos para o banco
         f.conferir() -> '' se está tudo certo, ou o texto do problema (e põe o foco no campo)
         f.cor(c)     -> troca a cor do ponto
         f.fim()      -> desmonta o mapa
   ========================================================= */
window.CHAMA_GR_FORM = (() => {
  'use strict';

  const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const DIAS_NOME = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const semAcento = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const soNumeros = (v) => String(v || '').replace(/\D/g, '');

  const cepMasc = (v) => { const d = soNumeros(v).slice(0, 8); return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; };
  const horaMasc = (v) => { const d = soNumeros(v).slice(0, 4); return d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d; };
  const foneMasc = (v) => {
    let d = soNumeros(v);
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    d = d.slice(0, 11);
    if (d.length <= 2) return d;
    if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  };

  function html(g, lider) {
    return `
      <div class="grf">
        <label class="a-field"><span>Nome que aparece no mapa</span>
          <input type="text" data-g="leader_name" maxlength="80" value="${esc(g.leader_name)}" placeholder="Ex.: Lucas e Ana" autocomplete="off">
          <small class="a-hint">O nome do líder ou do casal que recebe o GR.</small>
        </label>
        <label class="a-field"><span>Nome do GR (opcional)</span>
          <input type="text" data-g="name" maxlength="80" value="${esc(g.name)}" placeholder="Ex.: GR Família" autocomplete="off">
        </label>

        <div class="grf-linha">
          <div class="a-field"><span id="grf-dia">Dia do encontro</span>
            <div class="grf-dias" role="group" aria-labelledby="grf-dia">
              ${DIAS.map((d, i) => `<button type="button" data-dia="${i}" aria-pressed="${g.weekday === i}" aria-label="${DIAS_NOME[i]}">${d}</button>`).join('')}
            </div>
          </div>
          <label class="a-field grf-hora"><span>Horário</span>
            <input type="text" data-g="meet_time" inputmode="numeric" maxlength="5" value="${esc(g.meet_time)}" placeholder="20:00" autocomplete="off">
          </label>
        </div>

        <h3 class="grf-titulo">Onde o GR acontece</h3>
        <p class="grf-aviso">No mapa de GRs aparecem o ponto, o bairro e a zona. A rua, o número e o CEP ficam só com a igreja.</p>

        <div class="grf-linha">
          <label class="a-field grf-cep"><span>CEP</span>
            <input type="text" data-g="cep" inputmode="numeric" maxlength="9" value="${esc(cepMasc(g.cep))}" placeholder="69000-000" autocomplete="postal-code">
          </label>
          <label class="a-field"><span>Rua</span>
            <input type="text" data-g="street" maxlength="120" value="${esc(g.street)}" placeholder="Rua, avenida, travessa…" autocomplete="off">
          </label>
        </div>
        <p class="grf-status" data-cep-status role="status" hidden></p>
        <div class="grf-linha">
          <label class="a-field grf-num"><span>Número</span>
            <input type="text" data-g="number" maxlength="20" value="${esc(g.number)}" autocomplete="off">
          </label>
          <label class="a-field"><span>Complemento (opcional)</span>
            <input type="text" data-g="complement" maxlength="80" value="${esc(g.complement)}" placeholder="Bloco, apartamento, referência" autocomplete="off">
          </label>
        </div>
        <div class="grf-linha">
          <label class="a-field"><span>Bairro</span>
            <input type="text" data-g="neighborhood" maxlength="80" value="${esc(g.neighborhood)}" autocomplete="off">
          </label>
          <label class="a-field"><span>Cidade</span>
            <input type="text" data-g="city" maxlength="80" value="${esc(g.city || 'Manaus')}" autocomplete="off">
          </label>
        </div>

        <div class="a-field">
          <div class="grf-mapa__topo">
            <span>Ponto no mapa</span>
            <button type="button" class="btn btn--gray btn--sm" data-achar>Achar pelo endereço</button>
          </div>
          <div class="grf-mapa" data-mapa><p class="grf-mapa__msg" data-mapa-msg>Carregando o mapa…</p></div>
          <p class="grf-ponto" data-ponto role="status"></p>
        </div>
        <div>
          <label class="a-toggle"><input type="checkbox" data-g="exact_point" ${g.exact_point ? 'checked' : ''}><span class="a-toggle__track"></span>Mostrar o ponto exato no mapa de GRs</label>
          <small class="a-hint grf-dica">Desligado: o mapa mostra um ponto aproximado, a uns 100 metros da casa. Ligado: o ponto fica na frente da casa. A rua e o número nunca aparecem escritos.</small>
        </div>

        <h3 class="grf-titulo">Contato</h3>
        <label class="a-field"><span>WhatsApp do líder</span>
          <input type="text" data-g="whatsapp" inputmode="tel" maxlength="16" value="${esc(foneMasc(g.whatsapp))}" placeholder="(92) 99999-9999" autocomplete="off">
        </label>
        <div>
          <label class="a-toggle"><input type="checkbox" data-g="whatsapp_public" ${g.whatsapp_public ? 'checked' : ''}><span class="a-toggle__track"></span>O visitante fala direto ${lider ? 'comigo' : 'com o líder'} pelo WhatsApp</label>
          <small class="a-hint grf-dica">Desligado: o visitante fala com o WhatsApp da igreja, e a igreja passa o contato para ${lider ? 'você' : 'o líder'}.</small>
        </div>
        <label class="a-field"><span>Sobre o GR (opcional)</span>
          <textarea data-g="about" maxlength="400" rows="3" placeholder="Uma frase para quem está chegando. Ex.: Jantar, conversa e oração.">${esc(g.about)}</textarea>
        </label>
      </div>`;
  }

  /* ---------- CEP e ponto ---------- */
  async function viaCep(cep) {
    const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
    if (!res.ok) throw new Error('cep');
    const d = await res.json();
    if (d.erro) return null;
    return { street: d.logradouro || '', neighborhood: d.bairro || '', city: d.localidade || '' };
  }

  // CEP + número -> ponto na frente da casa, pelo cadastro de endereços do IBGE (Censo 2022) guardado no site.
  // Um arquivo por começo de CEP: { "000": [lat0, lng0, numero, dlat, dlng, ...] } (ver ferramentas/enderecos-manaus.py)
  const ENDERECOS = new URL('../assets/enderecos/', document.currentScript?.src || location.href).href;
  const pedidos = {};
  function enderecos(cep5) {
    if (!pedidos[cep5]) {
      pedidos[cep5] = fetch(`${ENDERECOS}${cep5}.json`)
        .then((res) => (res.ok ? res.json() : null))   // 404 = CEP de fora de Manaus
        .catch(() => { delete pedidos[cep5]; return null; });
    }
    return pedidos[cep5];
  }
  const numeroDe = (v) => +((String(v || '').match(/\d+/) || [])[0] || 0);   // "752-A" vale 752; "s/n" vale 0
  // devolve { lat, lng, certo }: certo = o número está no cadastro; false = ponto calculado pelos números vizinhos
  async function pontoDoNumero(cep, numero) {
    const n = numeroDe(numero);
    if (cep.length !== 8 || !n) return null;
    const dados = await enderecos(cep.slice(0, 5));
    const v = dados && dados[cep.slice(5)];
    if (!Array.isArray(v) || v.length < 5) return null;
    const casas = [];
    for (let i = 2; i + 2 < v.length; i += 3) casas.push({ n: v[i], lat: (v[0] + v[i + 1]) / 1e6, lng: (v[1] + v[i + 2]) / 1e6 });
    const igual = casas.find((c) => c.n === n);
    if (igual) return { lat: igual.lat, lng: igual.lng, certo: true };
    // o número não está no cadastro: fica entre os vizinhos do mesmo lado da rua (pares de um lado, ímpares do outro)
    const lado = casas.filter((c) => c.n % 2 === n % 2);
    const base = lado.length >= 2 ? lado : casas;
    let antes = null, depois = null;
    base.forEach((c) => {
      if (c.n < n && (!antes || c.n > antes.n)) antes = c;
      if (c.n > n && (!depois || c.n < depois.n)) depois = c;
    });
    if (antes && depois) {
      const t = (n - antes.n) / (depois.n - antes.n);
      return { lat: antes.lat + (depois.lat - antes.lat) * t, lng: antes.lng + (depois.lng - antes.lng) * t, certo: false };
    }
    const perto = antes || depois;
    return perto ? { lat: perto.lat, lng: perto.lng, certo: false } : null;
  }

  async function procurar(q, perto) {
    const caixa = perto ? '&viewbox=-60.9,-2.4,-59.2,-3.6&bounded=1' : '';
    const res = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=br&addressdetails=1${caixa}&q=${encodeURIComponent(q)}`, { headers: { 'Accept-Language': 'pt-BR' } });
    if (!res.ok) throw new Error('mapa');
    return res.json();
  }

  // rua + bairro + cidade -> { lat, lng, exato }. exato = false quando só achou o bairro.
  async function acharPonto({ street, neighborhood, city }) {
    const cidade = city || 'Manaus';
    const perto = semAcento(cidade) === 'manaus';
    const bairro = semAcento(neighborhood);
    const noBairro = (r) => bairro && [r.address?.suburb, r.address?.neighbourhood, r.address?.city_district, r.address?.quarter].some((x) => semAcento(x) === bairro);
    if (street) {
      const tentativas = [[street, neighborhood, cidade, 'Amazonas'], [street, cidade, 'Amazonas']];
      for (const partes of tentativas) {
        const r = await procurar(partes.filter(Boolean).join(', '), perto);
        const ruas = r.filter((x) => x.category === 'highway' || x.category === 'place' || x.category === 'building');
        const melhor = ruas.find(noBairro) || ruas[0];
        if (melhor) return { lat: +melhor.lat, lng: +melhor.lon, exato: true };
        if (!neighborhood) break;
      }
    }
    if (neighborhood) {
      const r = await procurar([neighborhood, cidade, 'Amazonas'].join(', '), perto);
      const melhor = r.find((x) => x.category === 'boundary' || x.category === 'place') || r[0];
      if (melhor) return { lat: +melhor.lat, lng: +melhor.lon, exato: false };
    }
    return null;
  }

  /* ---------- montagem ---------- */
  function montar(el, gr = {}, opts = {}) {
    const g = { leader_name: '', name: '', weekday: null, meet_time: '', about: '', cep: '', street: '', number: '', complement: '', neighborhood: '', city: 'Manaus', zone: '', lat: null, lng: null, whatsapp: '', whatsapp_public: false, exact_point: false, ...gr };
    const lider = !opts.admin;   // os textos falam com o líder; no admin, falam do líder
    el.innerHTML = html(g, lider);
    const campo = (k) => el.querySelector(`[data-g="${k}"]`);
    const statusEl = el.querySelector('[data-cep-status]');
    const pontoEl = el.querySelector('[data-ponto]');
    const mapaEl = el.querySelector('[data-mapa]');
    const acharBtn = el.querySelector('[data-achar]');
    const mudou = () => { if (opts.aoMudar) opts.aoMudar(); };
    let dia = Number.isInteger(g.weekday) ? g.weekday : null;
    let ponto = g.lat != null && g.lng != null ? { lat: +g.lat, lng: +g.lng } : null;
    let zona = g.zone || '';
    let cor = opts.cor || '#ffffff';
    let map = null;
    let pino = null;
    let vivo = true;
    let cepBuscado = soNumeros(g.cep);
    let buscas = 0;   // só a última busca do ponto vale (o CEP e o número disparam uma cada)
    let numBuscado = numeroDe(g.number);   // número da casa já usado para achar o ponto

    const status = (texto, erro = false) => { statusEl.textContent = texto; statusEl.hidden = !texto; statusEl.classList.toggle('is-erro', erro); };

    function mostrarPonto(aviso = '') {
      if (!ponto) {
        pontoEl.innerHTML = aviso ? esc(aviso) : 'Ainda sem ponto. Digite o CEP ou toque no mapa, no lugar do GR.';
        pontoEl.classList.toggle('is-erro', !!aviso);
        return;
      }
      pontoEl.classList.remove('is-erro');
      pontoEl.innerHTML = `<strong>${esc(zona || 'Fora das zonas de Manaus')}</strong> · ${esc(aviso || 'Confira o ponto: se não for aí, arraste ou toque no lugar certo.')}`;
    }

    function pinoEl() {
      const d = document.createElement('div');
      d.className = 'grf-pino';
      d.style.setProperty('--c', cor);
      return d;
    }

    function porPonto(p, { voar = true, aviso = '', zoom = 15 } = {}) {
      ponto = { lat: +(+p.lat).toFixed(6), lng: +(+p.lng).toFixed(6) };
      zona = window.CHAMA_ZONA_DE ? window.CHAMA_ZONA_DE(ponto.lat, ponto.lng) : zona;
      if (map) {
        if (!pino) {
          pino = new window.maplibregl.Marker({ element: pinoEl(), draggable: true }).setLngLat([ponto.lng, ponto.lat]).addTo(map);
          pino.on('dragend', () => { const l = pino.getLngLat(); porPonto({ lat: l.lat, lng: l.lng }, { voar: false }); mudou(); });
        } else {
          pino.setLngLat([ponto.lng, ponto.lat]);
        }
        if (voar) map.flyTo({ center: [ponto.lng, ponto.lat], zoom: Math.max(map.getZoom(), zoom), duration: 800 });
      }
      mostrarPonto(aviso);
    }

    async function achar() {
      const v = { street: campo('street').value.trim(), neighborhood: campo('neighborhood').value.trim(), city: campo('city').value.trim() };
      const cep = soNumeros(campo('cep').value);
      const numero = campo('number').value;
      if (!v.street && !v.neighborhood && cep.length !== 8) { mostrarPonto('Preencha o CEP, a rua ou o bairro para achar o ponto.'); return; }
      const meu = ++buscas;
      numBuscado = numeroDe(numero);
      acharBtn.disabled = true;
      acharBtn.textContent = 'Procurando…';
      try {
        // 1. pelo CEP e pelo número da casa (cadastro do IBGE, no próprio site)
        const casa = await pontoDoNumero(cep, numero);
        if (!vivo || meu !== buscas) return;
        if (casa) {
          porPonto(casa, { zoom: 17, aviso: casa.certo
            ? 'Ponto achado pelo CEP e pelo número da casa. Se não for aí, arraste ou toque no lugar certo.'
            : 'Esse número não está no cadastro: o ponto ficou entre os números vizinhos da rua. Confira e, se precisar, arraste ou toque no lugar certo.' });
          mudou();
          return;
        }
        // 2. pela rua e pelo bairro: cai no meio da rua
        if (!v.street && !v.neighborhood) { mostrarPonto('Não achei esse CEP no mapa. Preencha a rua e o bairro, ou toque no mapa, no lugar do GR.'); return; }
        const p = await acharPonto(v);
        if (!vivo || meu !== buscas) return;
        if (p) {
          porPonto(p, { aviso: !p.exato ? 'Não achei a rua, só o bairro. Arraste o ponto ou toque no lugar certo.'
            : numero.trim() ? 'Achei a rua, mas não o número: o ponto está no meio da rua. Arraste ou toque no lugar certo.'
              : 'O ponto está no meio da rua. Escreva o número da casa para ele ir ao lugar certo, ou arraste o ponto.' });
          mudou();
        } else {
          mostrarPonto('Não achei esse endereço no mapa. Toque no mapa, no lugar do GR.');
        }
      } catch {
        if (vivo) mostrarPonto('Não consegui procurar agora. Toque no mapa, no lugar do GR.');
      } finally {
        if (vivo && meu === buscas) { acharBtn.disabled = false; acharBtn.textContent = 'Achar pelo endereço'; }
      }
    }

    async function buscarCep() {
      const cep = soNumeros(campo('cep').value);
      if (cep.length !== 8 || cep === cepBuscado) return;
      cepBuscado = cep;
      status('Procurando o CEP…');
      try {
        const d = await viaCep(cep);
        if (!vivo || soNumeros(campo('cep').value) !== cep) return;
        if (!d) { status('CEP não encontrado. Confira os números ou preencha a rua e o bairro.', true); return; }
        if (d.street) campo('street').value = d.street;
        if (d.neighborhood) campo('neighborhood').value = d.neighborhood;
        if (d.city) campo('city').value = d.city;
        status(d.street ? '' : 'Esse CEP não traz a rua. Preencha a rua e o bairro e toque em “Achar pelo endereço”.');
        mudou();
        if (d.street || d.neighborhood) await achar();
      } catch {
        if (vivo) status('Não consegui consultar o CEP agora. Preencha a rua e o bairro.', true);
      }
    }

    // máscaras e dia da semana
    campo('cep').addEventListener('input', (e) => { e.target.value = cepMasc(e.target.value); if (soNumeros(e.target.value).length < 8) { cepBuscado = ''; status(''); } buscarCep(); });
    campo('meet_time').addEventListener('input', (e) => { e.target.value = horaMasc(e.target.value); });
    // número da casa escrito (ou trocado): o ponto vai para a frente da casa
    // (só quando o número muda de verdade: acertar "752" para "752 A" não tira o ponto do lugar que a pessoa escolheu)
    campo('number').addEventListener('change', () => {
      const n = numeroDe(campo('number').value);
      if (n && n !== numBuscado && soNumeros(campo('cep').value).length === 8) achar();
    });
    campo('whatsapp').addEventListener('input', (e) => { e.target.value = foneMasc(e.target.value); });
    el.querySelectorAll('[data-dia]').forEach((b) => b.addEventListener('click', () => {
      dia = dia === +b.dataset.dia ? null : +b.dataset.dia;
      el.querySelectorAll('[data-dia]').forEach((x) => x.setAttribute('aria-pressed', String(+x.dataset.dia === dia)));
      mudou();
    }));
    acharBtn.addEventListener('click', achar);
    el.querySelector('.grf').addEventListener('input', mudou);
    mostrarPonto();

    // mapa (carrega por trás; o formulário já pode ser preenchido)
    (async () => {
      const M = window.CHAMA_MAPA;
      const msg = el.querySelector('[data-mapa-msg]');
      try {
        if (!M) throw new Error('mapa');
        const [lib, style] = await Promise.all([M.lib(), M.estilo()]);
        if (!vivo) return;
        map = new lib.Map({
          container: mapaEl, style, minZoom: 8.5, maxZoom: 18, maxBounds: M.LIMITE,
          ...(ponto ? { center: [ponto.lng, ponto.lat], zoom: 15 } : { bounds: M.MANAUS, fitBoundsOptions: { padding: 20 } }),
          attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
          cooperativeGestures: true,   // no celular: um dedo rola a página, dois dedos movem o mapa
          locale: {
            'CooperativeGesturesHandler.WindowsHelpText': 'Segure Ctrl e role para aproximar o mapa',
            'CooperativeGesturesHandler.MacHelpText': 'Segure ⌘ e role para aproximar o mapa',
            'CooperativeGesturesHandler.MobileHelpText': 'Use dois dedos para mover o mapa',
          },
        });
        map.touchZoomRotate.disableRotation();
        map.addControl(new lib.AttributionControl({ compact: true }), 'bottom-right');
        map.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right');
        map.on('error', () => { /* um pedaço do mapa que falha não derruba o formulário */ });
        // a cada fundo carregado (o do Google ou o de reserva), as zonas entram de novo por cima
        map.on('style.load', () => { if (vivo && !map.getSource('zonas')) M.zonas(map, false); });
        map.on('load', () => { if (!vivo) return; msg?.remove(); if (ponto) porPonto(ponto, { voar: false }); });
        M.vigiar(map, () => M.estilo().then((reserva) => { if (vivo) map.setStyle(reserva, { diff: false }); }).catch(() => { /* sem o de reserva, fica como está */ }));
        map.on('click', (e) => { porPonto({ lat: e.lngLat.lat, lng: e.lngLat.lng }, { voar: false }); mudou(); });
      } catch {
        if (msg) msg.textContent = 'Não foi possível carregar o mapa agora. Dá para salvar o resto e marcar o ponto depois.';
      }
    })();

    function ler() {
      const v = (k) => campo(k).value.trim();
      return {
        leader_name: v('leader_name'), name: v('name'), weekday: dia, meet_time: v('meet_time'), about: v('about'),
        cep: soNumeros(v('cep')), street: v('street'), number: v('number'), complement: v('complement'),
        neighborhood: v('neighborhood'), city: v('city'), zone: ponto ? zona : '',
        lat: ponto ? ponto.lat : null, lng: ponto ? ponto.lng : null,
        whatsapp: soNumeros(v('whatsapp')), whatsapp_public: campo('whatsapp_public').checked,
        exact_point: campo('exact_point').checked,
      };
    }

    // confere antes de mandar ao banco; devolve o texto do problema ('' = tudo certo)
    function conferir() {
      const d = ler();
      const ruim = (k, texto) => { campo(k).focus(); return texto; };
      if (!d.leader_name) return ruim('leader_name', 'Escreva o nome que aparece no mapa.');
      if (d.meet_time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(d.meet_time)) return ruim('meet_time', 'Confira o horário: escreva assim, 20:00.');
      if (d.cep && d.cep.length !== 8) return ruim('cep', 'Confira o CEP: são 8 números.');
      if (d.whatsapp && !/^\d{10,13}$/.test(d.whatsapp)) return ruim('whatsapp', 'Confira o WhatsApp: escreva com o DDD, por exemplo (92) 99999-9999.');
      if (d.whatsapp_public && !d.whatsapp) return ruim('whatsapp', lider ? 'Para o visitante falar direto com você, escreva o seu WhatsApp.' : 'Para o visitante falar direto com o líder, escreva o WhatsApp dele.');
      return '';
    }

    return {
      ler, conferir,
      temPonto: () => !!ponto,
      cor(c) { cor = c || '#ffffff'; if (pino) pino.getElement().style.setProperty('--c', cor); },
      fim() { vivo = false; try { map?.remove(); } catch { /* já saiu */ } map = null; },
    };
  }

  // textos dos erros que o banco devolve
  const ERROS = {
    nome: 'Escreva o nome que aparece no mapa.',
    dia: 'Escolha o dia do encontro de novo.',
    horario: 'Confira o horário: escreva assim, 20:00.',
    cep: 'Confira o CEP: são 8 números.',
    whatsapp: 'Confira o WhatsApp: escreva com o DDD, por exemplo (92) 99999-9999.',
    ponto: 'O ponto no mapa não foi aceito. Toque no mapa de novo, no lugar do GR.',
    tipo: 'Escolha o tipo do GR.',
    email: 'Confira o e-mail do líder: parece que está incompleto.',
    sumiu: 'Esse GR não existe mais. Volte para a lista.',
    permissao: 'Você não tem permissão para mudar este GR.',
    sessao: 'Sua sessão terminou. Entre de novo.',
  };

  return { montar, ERROS, DIAS_NOME, foneMasc };
})();
