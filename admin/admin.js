/* =========================================================
   Admin · Chama Church
   Edita o conteúdo do site guardado no Supabase.
   ========================================================= */
(() => {
  'use strict';

  const CFG = window.CHAMA_CONFIG || {};
  const root = document.getElementById('admin');
  const dialog = document.getElementById('editor');
  const toastEl = document.getElementById('toast');
  const LOGO = '../assets/img/logo-branco.png';
  const BUCKET = 'site';
  const MAX_UPLOAD = 5 * 1024 * 1024;
  const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

  /* ---------- utilitários ---------- */
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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
  const icon = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
  const pad = (n) => String(n ?? 0).padStart(2, '0');

  function toast(text, isError = false) {
    toastEl.textContent = text;
    toastEl.classList.toggle('is-error', isError);
    toastEl.classList.add('is-on');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove('is-on'), 3400);
  }

  function errMsg(err) {
    const m = String(err?.message || err || '').toLowerCase();
    if (m.includes('não é administrador') || m.includes('signups not allowed')) return 'Este e-mail não está na lista de administradores do site.';
    if (m.includes('expired') || m.includes('invalid') || m.includes('otp')) return 'Código incorreto ou vencido. Confira ou peça um novo.';
    if (m.includes('rate limit') || m.includes('too many')) return 'Muitas tentativas. Espere alguns minutos e tente de novo.';
    if (m.includes('row-level security') || m.includes('permission denied') || m.includes('unauthorized')) return 'Seu usuário não tem permissão para isso.';
    if (m.includes('exceeded') || m.includes('too large') || m.includes('payload')) return 'Foto muito grande. O limite é 5 MB.';
    if (m.includes('mime')) return 'Formato não aceito. Use foto em JPG, PNG ou WebP.';
    if (m.includes('members_email_key')) return 'Já existe um membro com esse e-mail.';
    if (m.includes('duplicate key')) return 'Esse item já existe.';
    if (m.includes('failed to fetch') || m.includes('network')) return 'Sem conexão com o servidor. Verifique a internet.';
    return err?.message || 'Algo deu errado. Tente de novo.';
  }

  const KIND = { dizimo: 'Dízimo', oferta: 'Oferta', missoes: 'Missões', outro: 'Outro' };
  const METHOD = { pix: 'PIX', cartao: 'Cartão', dinheiro: 'Dinheiro', transferencia: 'Transferência', outro: 'Outro' };
  const money = (cents) => ((cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const centsToInput = (cents) => (cents ? (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
  const inputToCents = (v) => {
    const s = String(v || '').replace(/[^\d,.-]/g, '');
    if (!s) return 0;
    const norm = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
    return Math.round(parseFloat(norm) * 100) || 0;
  };
  const fmtDate = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR') : '');
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const memberName = (id) => state.members.find((m) => m.id === id)?.name || '(membro removido)';
  const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();

  const normalizePhone = (v) => {
    const d = String(v || '').replace(/\D/g, '');
    return d.length === 10 || d.length === 11 ? `55${d}` : d;
  };

  /* ---------- sem configuração ---------- */
  if (!CFG.supabaseUrl || !CFG.supabaseKey || !window.supabase) {
    root.innerHTML = `
      <div class="a-auth"><div class="a-auth__card">
        <img class="a-auth__logo" src="${LOGO}" alt="Chama Church">
        <h1>Admin ainda não conectado</h1>
        <p class="a-auth__sub">Falta ligar o painel ao banco de dados. Preencha o arquivo <strong>js/config.js</strong> com a URL e a chave pública do projeto no Supabase.</p>
      </div></div>`;
    return;
  }

  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey);
  const state = { session: null, settings: {}, rows: [], members: [], filterMember: '', tab: 'geral' };

  /* =======================================================
     O QUE PODE SER EDITADO
     ======================================================= */
  const COLLECTIONS = {
    slides: {
      label: 'Destaques',
      single: 'destaque',
      hint: 'Carrossel do topo do site. A ordem aqui é a ordem no site.',
      folder: 'destaques',
      title: (r) => r.title,
      sub: (r) => r.subtitle,
      fields: [
        { k: 'title', label: 'Título', required: true },
        { k: 'subtitle', label: 'Texto', type: 'textarea' },
        { k: 'image_url', label: 'Foto', type: 'image', hint: 'Foto horizontal. Ideal: 2880 × 1300.', frames: [{ l: 'No computador', r: 1440 / 650 }, { l: 'No celular', r: 4 / 5 }] },
        { k: 'btn1_label', label: 'Botão branco: texto', half: true, placeholder: 'Planeje sua visita' },
        { k: 'btn1_url', label: 'Botão branco: link', half: true, placeholder: 'https://… ou #visite' },
        { k: 'btn2_label', label: 'Botão cinza: texto', half: true, placeholder: 'Saiba mais' },
        { k: 'btn2_url', label: 'Botão cinza: link', half: true, placeholder: 'https://… ou #sobre' },
        { k: 'active', label: 'Mostrar no site', type: 'toggle' },
      ],
    },
    events: {
      label: 'Agenda',
      single: 'evento',
      hint: 'Carrossel “Mais formas de se conectar”: séries, eventos, ação social, missões.',
      folder: 'agenda',
      title: (r) => r.title,
      sub: (r) => r.subtitle,
      fields: [
        { k: 'title', label: 'Título', required: true },
        { k: 'subtitle', label: 'Texto curto', placeholder: 'Ex.: Inscrições abertas até 30/11' },
        { k: 'image_url', label: 'Foto ou arte', type: 'image', hint: 'Horizontal. Ideal: 1970 × 1110.', frames: [{ l: 'No site (computador e celular)', r: 16 / 9 }] },
        { k: 'link_url', label: 'Link ao clicar', placeholder: 'https://… (Instagram, inscrição, WhatsApp)' },
        { k: 'active', label: 'Mostrar no site', type: 'toggle' },
      ],
    },
    ministries: {
      label: 'Ministérios',
      single: 'ministério',
      hint: 'Cards de “Um lugar para você e sua família”. Cards grandes ficam 2 por linha; normais, 3 por linha.',
      folder: 'ministerios',
      title: (r) => r.label,
      sub: (r) => r.title,
      fields: [
        { k: 'label', label: 'Nome', required: true, placeholder: 'Ex.: Kids' },
        { k: 'title', label: 'Frase', required: true, placeholder: 'Ex.: Ensinando o caminho desde cedo.' },
        { k: 'image_url', label: 'Foto', type: 'image', hint: 'Horizontal. Ideal: 1200 × 800.', frames: { half: [{ l: 'No computador (card grande)', r: 588 / 366 }, { l: 'No celular', r: 358 / 280 }], third: [{ l: 'No computador (card normal)', r: 384 / 366 }, { l: 'No celular', r: 358 / 280 }] } },
        { k: 'link_url', label: 'Link do botão “Saiba mais”', placeholder: 'https://… (WhatsApp, Instagram)' },
        { k: 'size', label: 'Tamanho do card', type: 'select', options: [{ v: 'half', l: 'Grande (2 por linha)' }, { v: 'third', l: 'Normal (3 por linha)' }] },
        { k: 'active', label: 'Mostrar no site', type: 'toggle' },
      ],
    },
    teams: {
      label: 'Times de voluntários',
      single: 'time',
      hint: 'Times da página Servir (site/servir). A ordem aqui é a ordem no site. Cada time tem o botão “Quero servir neste time”, que abre o WhatsApp da igreja.',
      folder: 'times',
      title: (r) => r.name,
      sub: (r) => r.tagline,
      fields: [
        { k: 'name', label: 'Nome do time', required: true, placeholder: 'Ex.: Recepção' },
        { k: 'tagline', label: 'Frase sobre a foto', placeholder: 'Ex.: Receba cada pessoa como família' },
        { k: 'description', label: 'Como esse time serve', type: 'textarea' },
        { k: 'image_url', label: 'Foto', type: 'image', hint: 'Horizontal. Ideal: 1600 × 900.', frames: [{ l: 'No computador', r: 16 / 9 }, { l: 'No celular', r: 4 / 3 }] },
        { k: 'active', label: 'Mostrar no site', type: 'toggle' },
      ],
    },
    units: {
      label: 'Unidades',
      single: 'unidade',
      hint: 'Cards de “Planeje sua visita” e endereços do rodapé.',
      noImage: true,
      title: (r) => r.name,
      sub: (r) => `${(r.times || []).join(' · ')}${r.address1 ? ` — ${r.address1}` : ''}`,
      fields: [
        { k: 'name', label: 'Nome da unidade', required: true, placeholder: 'Ex.: Chama Cidade Nova' },
        { k: 'label', label: 'Região', placeholder: 'Ex.: Sede · Zona Norte' },
        { k: 'times', label: 'Horários (separados por vírgula)', type: 'list', placeholder: '10h, 17h, 19h' },
        { k: 'note', label: 'Observação', placeholder: 'Ex.: Todo domingo · Culto da Família' },
        { k: 'address1', label: 'Endereço: linha 1', half: true },
        { k: 'address2', label: 'Endereço: linha 2', half: true },
        { k: 'maps_url', label: 'Link do Google Maps', placeholder: 'https://maps.app.goo.gl/…' },
        { k: 'active', label: 'Mostrar no site', type: 'toggle' },
      ],
    },

    /* ----- Área do Membro ----- */
    members: {
      label: 'Membros',
      single: 'membro',
      hint: 'Quem acessa a Área do Membro. A pessoa entra com o e-mail: ao tocar em Entrar, recebe um código de 6 números. Quem se cadastra sozinho aparece aqui como “Aguardando aprovação” até você aprovar.',
      noImage: true,
      sortable: false,
      showTotal: true,
      orderFirst: ['status', false],   // "pendente" vem antes de "aprovado": quem espera aprovação fica no topo
      order: ['name', true],
      thumb: (r) => initials(r.name),
      title: (r) => r.name,
      sub: (r) => [r.email, r.unit].filter(Boolean).join(' · '),
      extra: [{ act: 'approve', label: 'Aprovar', primary: true, show: (r) => r.status === 'pendente' }],
      deleteWarning: 'Isso apaga também as contribuições, as escalas e o histórico de leitura dessa pessoa.',
      fields: [
        { k: 'name', label: 'Nome completo', required: true },
        { k: 'email', label: 'E-mail (usado para entrar)', type: 'email', required: true, half: true },
        { k: 'phone', label: 'WhatsApp', half: true, placeholder: '(92) 90000-0000' },
        { k: 'unit', label: 'Unidade', type: 'select', half: true, options: [{ v: '', l: '—' }, { v: 'Chama Cidade Nova', l: 'Chama Cidade Nova' }, { v: 'Chama Ponta Negra', l: 'Chama Ponta Negra' }, { v: 'Online', l: 'Online' }] },
        { k: 'status', label: 'Situação do cadastro', type: 'select', half: true, options: [{ v: 'aprovado', l: 'Aprovado' }, { v: 'pendente', l: 'Aguardando aprovação' }] },
        { k: 'active', label: 'Acesso liberado', type: 'toggle' },
      ],
    },
    contributions: {
      label: 'Contribuições',
      single: 'contribuição',
      hint: 'Dízimos e ofertas de cada membro. Aparecem no histórico da Área do Membro.',
      noImage: true,
      sortable: false,
      needsMembers: true,
      filterByMember: true,
      order: ['date', false],
      thumb: (r) => money(r.amount_cents),
      title: (r) => memberName(r.member_id),
      sub: (r) => `${fmtDate(r.date)} · ${KIND[r.kind] || r.kind} · ${METHOD[r.method] || r.method}${r.notes ? ` · ${r.notes}` : ''}`,
      defaults: () => ({ date: todayISO(), kind: 'dizimo', method: 'pix', member_id: state.filterMember || '' }),
      fields: [
        { k: 'member_id', label: 'Membro', type: 'member', required: true },
        { k: 'date', label: 'Data', type: 'date', required: true, half: true },
        { k: 'amount_cents', label: 'Valor (R$)', type: 'money', required: true, half: true, placeholder: '150,00' },
        { k: 'kind', label: 'Tipo', type: 'select', half: true, options: Object.entries(KIND).map(([v, l]) => ({ v, l })) },
        { k: 'method', label: 'Forma', type: 'select', half: true, options: Object.entries(METHOD).map(([v, l]) => ({ v, l })) },
        { k: 'notes', label: 'Observação (só a tesouraria vê)' },
      ],
    },
    serving: {
      label: 'Servindo',
      single: 'escala',
      hint: 'Onde cada membro serve. Aparece em “Onde eu sirvo” na Área do Membro.',
      noImage: true,
      sortable: false,
      needsMembers: true,
      filterByMember: true,
      order: ['team', true],
      thumb: (r) => r.team,
      title: (r) => memberName(r.member_id),
      sub: (r) => [r.team, r.role, r.unit, r.schedule].filter(Boolean).join(' · '),
      defaults: () => ({ active: true, member_id: state.filterMember || '' }),
      fields: [
        { k: 'member_id', label: 'Membro', type: 'member', required: true },
        { k: 'team', label: 'Time', required: true, half: true, placeholder: 'Ex.: Louvor' },
        { k: 'role', label: 'Função', half: true, placeholder: 'Ex.: Vocal' },
        { k: 'unit', label: 'Unidade', half: true, placeholder: 'Ex.: Chama Cidade Nova' },
        { k: 'schedule', label: 'Escala', half: true, placeholder: 'Ex.: 1º e 3º domingo, 10h' },
        { k: 'active', label: 'Ativo', type: 'toggle' },
      ],
    },
    reading_items: {
      label: 'Leitura bíblica',
      single: 'leitura',
      hint: 'Plano de leitura da igreja. Cada membro marca o que leu e isso fica salvo no histórico dele.',
      noImage: true,
      sortable: false,
      order: ['date', true],
      thumb: (r) => fmtDate(r.date).slice(0, 5),
      title: (r) => r.reference,
      sub: (r) => [fmtDate(r.date), r.note].filter(Boolean).join(' · '),
      defaults: () => ({ date: todayISO() }),
      fields: [
        { k: 'date', label: 'Data', type: 'date', required: true, half: true },
        { k: 'reference', label: 'Leitura', required: true, half: true, placeholder: 'Ex.: João 3' },
        { k: 'note', label: 'Nome do plano', placeholder: 'Ex.: Evangelho de João em 21 dias' },
        { k: 'link_url', label: 'Link para ler (opcional)', placeholder: 'Se ficar vazio, abre a passagem na Bíblia NVI online' },
      ],
    },
  };

  const SETTINGS = {
    geral: {
      label: 'Geral',
      hint: 'Faixa de aviso do topo, horários e contatos.',
      fields: [
        { k: 'notice_text', label: 'Texto da faixa de aviso', hint: 'Aparece abaixo de “Próximo culto: …”, que o site calcula sozinho.' },
        { k: 'cultos', label: 'Horários dos cultos', type: 'schedule', hint: 'Usados para mostrar “Próximo culto” e “Ao vivo agora” na faixa de aviso.' },
        { k: 'whatsapp', label: 'WhatsApp da igreja', placeholder: '(92) 98404-5474', hint: 'Todos os botões de WhatsApp do site usam este número.' },
        { k: 'instagram_url', label: 'Instagram', half: true },
        { k: 'youtube_url', label: 'YouTube', half: true },
        { k: 'facebook_url', label: 'Facebook', half: true },
        { k: 'footer_text', label: 'Frase do rodapé', type: 'textarea' },
      ],
    },
    contribua: {
      label: 'Contribuição',
      hint: 'Seção “Contribua”: PIX e dados bancários.',
      fields: [
        { k: 'pix_type', label: 'Tipo da chave PIX', type: 'select', half: true, options: ['CNPJ', 'CPF', 'E-mail', 'Telefone', 'Chave aleatória'].map((v) => ({ v, l: v })) },
        { k: 'pix_key', label: 'Chave PIX', half: true },
        { k: 'bank_name', label: 'Banco', half: true, placeholder: 'Ex.: 341 · Itaú' },
        { k: 'bank_agency', label: 'Agência', half: true },
        { k: 'bank_account', label: 'Conta', half: true },
        { k: 'bank_holder', label: 'Favorecido', half: true },
        { k: 'card_url', label: 'Link de pagamento com cartão', placeholder: 'https://… (Mercado Pago, PagSeguro, InfinitePay…)', hint: 'Enquanto estiver vazio, a opção “Cartão” aparece como “em breve” no site e na Área do Membro.' },
      ],
    },
    servir: {
      label: 'Página Servir',
      hint: 'Página de voluntários (site/servir): topo, textos, fotos e perguntas frequentes. Os times ficam na aba “Times de voluntários”.',
      fields: [
        { k: 'servir_title', label: 'Título do topo', placeholder: 'Seja voluntário na Chama' },
        { k: 'servir_subtitle', label: 'Frase do topo', placeholder: 'Encontre o seu propósito.' },
        { k: 'servir_photo', label: 'Foto do topo', type: 'image', folder: 'servir', hint: 'Foto grande. Ideal: 2880 × 1120.', frames: [{ l: 'No computador', r: 1440 / 560 }, { l: 'No celular', r: 4 / 5 }] },
        { k: 'servir_intro_title', label: 'Título da apresentação', placeholder: 'Use seus dons. Sirva na Chama.' },
        { k: 'servir_intro', label: 'Texto da apresentação', type: 'textarea' },
        { k: 'servir_foto1', label: 'Carrossel: foto 1', type: 'image', folder: 'servir', frames: [{ l: 'No computador', r: 16 / 9 }, { l: 'No celular', r: 4 / 3 }] },
        { k: 'servir_legenda1', label: 'Carrossel: frase da foto 1', placeholder: 'Crie laços de verdade' },
        { k: 'servir_foto2', label: 'Carrossel: foto 2', type: 'image', folder: 'servir', frames: [{ l: 'No computador', r: 16 / 9 }, { l: 'No celular', r: 4 / 3 }] },
        { k: 'servir_legenda2', label: 'Carrossel: frase da foto 2', placeholder: 'Faça diferença na vida das pessoas' },
        { k: 'servir_foto3', label: 'Carrossel: foto 3', type: 'image', folder: 'servir', frames: [{ l: 'No computador', r: 16 / 9 }, { l: 'No celular', r: 4 / 3 }] },
        { k: 'servir_legenda3', label: 'Carrossel: frase da foto 3', placeholder: 'Receba bem quem chega' },
        { k: 'servir_faq', label: 'Perguntas frequentes', type: 'faq' },
      ],
    },
    sobre: {
      label: 'Quem somos',
      hint: 'Seção “Quem somos”: história, fundadores e números.',
      fields: [
        { k: 'about_subtitle', label: 'Frase abaixo do título' },
        { k: 'about_lead', label: 'Texto principal', type: 'textarea' },
        { k: 'about_text', label: 'Texto complementar', type: 'textarea' },
        { k: 'founders_names', label: 'Nome dos fundadores' },
        { k: 'founders_photo', label: 'Foto dos fundadores', type: 'image', folder: 'quem-somos', hint: 'Ideal: 1200 × 900.', frames: [{ l: 'No site (computador e celular)', r: 4 / 3 }] },
        { k: 'stats', label: 'Números em destaque', type: 'stats' },
      ],
    },
  };

  const TABS = [
    { k: 'geral', kind: 'settings' },
    { k: 'slides', kind: 'collection' },
    { k: 'events', kind: 'collection' },
    { k: 'ministries', kind: 'collection' },
    { k: 'units', kind: 'collection' },
    { k: 'teams', kind: 'collection' },
    { k: 'servir', kind: 'settings' },
    { sep: true },
    { k: 'contribua', kind: 'settings' },
    { k: 'sobre', kind: 'settings' },
    { sep: true },
    { k: 'members', kind: 'collection' },
    { k: 'contributions', kind: 'collection' },
    { k: 'serving', kind: 'collection' },
    { k: 'planos', kind: 'plans', label: 'Planos de leitura' },
    { sep: true },
    { k: 'admins', kind: 'admins', label: 'Administradores' },
  ];
  const tabLabel = (t) => t.label || COLLECTIONS[t.k]?.label || SETTINGS[t.k]?.label;

  /* =======================================================
     ONDE APARECE NO SITE (mapa ilustrado)
     ======================================================= */
  const WHERE = {
    geral: { zones: ['aviso', 'rodape'], anchor: '', text: 'A faixa branca de aviso fica logo abaixo do menu, no topo do site. A frase do rodapé fica no fim da página. O WhatsApp e as redes sociais são usados em todos os botões do site.' },
    slides: { zones: ['hero'], anchor: '#inicio', text: 'É o carrossel grande logo no começo do site, abaixo do menu. Cada destaque é uma tela que passa sozinha a cada 7 segundos.' },
    events: { zones: ['agenda'], anchor: '#conectar', text: 'São os cards que passam para o lado na seção “Mais formas de se conectar”, no meio da página.' },
    ministries: { zones: ['familia'], anchor: '#familia', text: 'São os cards da seção “Um lugar para você e sua família”. A ordem da lista é a ordem no site.' },
    units: { zones: ['unidades', 'rodape'], anchor: '#visite', text: 'São os cards de “Planeje sua visita”, perto do fim da página. O endereço também aparece no rodapé.' },
    contribua: { zones: ['contribua'], anchor: '#contribua', text: 'É a seção “Contribua”, com a chave PIX, o botão de copiar e os dados do banco.' },
    sobre: { zones: ['sobre'], anchor: '#sobre', text: 'É a seção “Quem somos”, com a história da igreja, a foto dos fundadores e os números.' },
  };

  const ZONES = [
    ['menu', 'Menu', `<div class="sm-row sm-between"><b style="width:20px;height:6px;border-radius:3px;background:#bbb"></b><span class="sm-row"><i style="width:8px"></i><i style="width:8px"></i><i style="width:8px"></i><i style="width:8px"></i></span></div>`],
    ['aviso', 'Faixa de aviso', `<div class="sm-row sm-between"><i style="width:55%;background:#8a8a8a"></i><b style="width:16px;height:5px;border-radius:3px;background:#111"></b></div>`],
    ['hero', 'Destaques', `<div class="sm-hero"><span class="sm-grid" style="gap:2px"><i style="width:46px;height:4px;background:#ddd"></i><i style="width:60px"></i></span><span class="sm-row"><b style="width:16px;height:5px;background:#fff"></b><b style="width:16px;height:5px;background:#7a7a7a"></b></span></div><div class="sm-row sm-center"><i style="width:7px;background:#fff"></i><i style="width:3px"></i><i style="width:3px"></i></div>`],
    ['lugar', 'Encontre o seu lugar', `<i class="sm-title"></i><div class="sm-g4"><b></b><b></b><b></b><b></b></div>`],
    ['agenda', 'Agenda', `<i class="sm-title"></i><div class="sm-row" style="align-items:center"><b style="flex:1;height:20px"></b><b style="flex:4;height:26px"></b><b style="flex:1;height:20px"></b></div>`],
    ['familia', 'Ministérios', `<i class="sm-title"></i><div class="sm-g2"><b></b><b></b></div><div class="sm-g3"><b></b><b></b><b></b></div><div class="sm-g3"><b></b><b></b><b></b></div>`],
    ['envolva', 'Como se envolver', `<i class="sm-title"></i><div class="sm-g3 sm-tall"><b></b><b></b><b></b></div>`],
    ['sobre', 'Quem somos', `<i class="sm-title"></i><div class="sm-g2 sm-taller"><b></b><b></b></div>`],
    ['contribua', 'Contribua', `<i class="sm-title"></i><b style="width:58%;height:16px;margin:0 auto"></b>`],
    ['unidades', 'Unidades', `<i class="sm-title"></i><div class="sm-g2 sm-tall"><b></b><b></b></div>`],
    ['rodape', 'Rodapé', `<div class="sm-g4"><i></i><i></i><i></i><i></i></div>`],
  ];

  const siteMapHTML = (active = []) => `
    <div class="smap" aria-hidden="true">
      ${ZONES.map(([z, label, inner]) => `<div class="sm sm--${z}${active.includes(z) ? ' is-on' : ''}">${inner}${active.includes(z) ? `<span class="sm-tag">${esc(label)}</span>` : ''}</div>`).join('')}
    </div>`;

  // página com o mapa ao lado (ou acima, no celular)
  function pageHTML(k, head, body) {
    const w = WHERE[k];
    if (!w) return head + body;
    return `
      <div class="a-page">
        <div class="a-page__head">${head}</div>
        <aside class="a-where" aria-label="Onde aparece no site">
          <p class="a-where__title">Onde aparece no site</p>
          ${siteMapHTML(w.zones)}
          <div class="a-where__info">
            <p class="a-where__text">${esc(w.text)}</p>
            <a class="a-linkbtn" href="../index.html${w.anchor}" target="_blank" rel="noopener">Ver essa parte no site</a>
          </div>
        </aside>
        <div class="a-page__body">${body}</div>
      </div>`;
  }

  /* =======================================================
     PRÉVIA AO VIVO (usa o mesmo visual do site)
     ======================================================= */
  const pImg = (url) => (url ? `<img src="${esc(url)}" alt=""${photoStyle(url)}>` : '');
  const PREVIEW = {
    slides: {
      width: () => (window.innerWidth <= 720 ? 390 : 1200),
      html: (v) => `
        <div class="hero__viewport" style="min-height:0;max-height:none">
          <article class="slide is-active">
            <div class="slide__media">${pImg(v.image_url)}</div>
            <div class="slide__content">
              <div class="slide__text"><h2>${esc(v.title || 'Título do destaque')}</h2>${v.subtitle ? `<p>${esc(v.subtitle)}</p>` : ''}</div>
              <div class="slide__ctas">
                ${v.btn1_label ? `<span class="btn btn--white btn--wide">${esc(v.btn1_label)}</span>` : ''}
                ${v.btn2_label ? `<span class="btn btn--gray btn--wide">${esc(v.btn2_label)}</span>` : ''}
              </div>
            </div>
          </article>
        </div>`,
    },
    events: {
      width: () => 640,
      html: (v) => `
        <div class="ccard">
          <span class="ccard__media">${pImg(v.image_url)}</span>
          <span class="ccard__title">${esc(v.title || 'Título')}</span>
          ${v.subtitle ? `<span class="ccard__sub">${esc(v.subtitle)}</span>` : ''}
        </div>`,
    },
    ministries: {
      width: (v) => (v.size === 'half' ? 564 : 368),
      html: (v) => `
        <div class="fcard${v.size === 'half' ? '' : ' fcard--third'}">
          <span class="fcard__media">${pImg(v.image_url)}</span>
          <span class="fcard__body"><span class="fcard__label">${esc(v.label || 'Nome')}</span><h3 class="fcard__title">${esc(v.title || 'Frase do ministério')}</h3></span>
          <span class="btn btn--gray">Saiba mais</span>
        </div>`,
    },
    units: {
      width: () => 564,
      html: (v) => `
        <article class="unit">
          ${v.label ? `<p class="unit__label">${esc(v.label)}</p>` : ''}
          <h3>${esc(v.name || 'Nome da unidade')}</h3>
          ${v.times?.length ? `<ul class="times">${v.times.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
          ${v.note ? `<p class="unit__note">${esc(v.note)}</p>` : ''}
          <div class="addr"><svg class="i"><use href="#i-pin"/></svg><p>${esc(v.address1 || 'Endereço')}${v.address2 ? `<br>${esc(v.address2)}` : ''}</p></div>
          ${v.maps_url ? '<span class="btn btn--white">Como chegar</span>' : ''}
        </article>`,
    },
  };

  function updatePreview(k, form, fields) {
    const P = PREVIEW[k];
    const box = dialog.querySelector('[data-preview]');
    if (!P || !box) return;
    const v = readForm(form, fields);
    const stage = box.querySelector('[data-stage]');
    const w = P.width(v);
    stage.style.width = `${w}px`;
    stage.innerHTML = P.html(v);
    requestAnimationFrame(() => {
      const s = Math.min(1, box.clientWidth / w);
      stage.style.transform = `scale(${s})`;
      box.style.height = `${Math.ceil(stage.offsetHeight * s)}px`;
    });
  }

  /* =======================================================
     CAMPOS DE FORMULÁRIO
     ======================================================= */
  const scheduleRow = (c = { dia: 0, hora: 10, minuto: 0 }) => `
    <div class="a-row" data-row>
      <select class="a-input" data-dia aria-label="Dia">${DIAS.map((d, i) => `<option value="${i}" ${+c.dia === i ? 'selected' : ''}>${d}</option>`).join('')}</select>
      <input class="a-input" type="time" data-hora value="${pad(c.hora)}:${pad(c.minuto)}" aria-label="Horário" required>
      <button type="button" class="a-icon a-icon--danger" data-row-remove aria-label="Remover horário">${icon('a-trash')}</button>
    </div>`;

  const statRow = (s = { value: '', label: '' }) => `
    <div class="a-row" data-row>
      <input class="a-input" type="text" data-value value="${esc(s.value)}" placeholder="Ex.: 2003" aria-label="Número ou destaque">
      <input class="a-input" type="text" data-label value="${esc(s.label)}" placeholder="Ex.: ano de fundação" aria-label="Legenda">
      <button type="button" class="a-icon a-icon--danger" data-row-remove aria-label="Remover">${icon('a-trash')}</button>
    </div>`;

  const faqRow = (x = { q: '', a: '' }) => `
    <div class="a-row a-row--faq" data-row>
      <div class="a-faq">
        <input class="a-input" type="text" data-q value="${esc(x.q)}" placeholder="Pergunta" aria-label="Pergunta">
        <textarea class="a-input" data-a rows="3" placeholder="Resposta" aria-label="Resposta">${esc(x.a)}</textarea>
      </div>
      <button type="button" class="a-icon a-icon--danger" data-row-remove aria-label="Remover pergunta">${icon('a-trash')}</button>
    </div>`;

  function fieldHTML(f, value, folder) {
    const hint = f.hint ? `<small class="a-hint">${esc(f.hint)}</small>` : '';
    const cls = `a-field${f.half ? ' a-field--half' : ''}`;
    const req = f.required ? 'required' : '';
    const ph = f.placeholder ? `placeholder="${esc(f.placeholder)}"` : '';
    switch (f.type) {
      case 'textarea':
        return `<label class="${cls}"><span>${esc(f.label)}</span><textarea name="${f.k}" ${req} ${ph}>${esc(value)}</textarea>${hint}</label>`;
      case 'select': {
        // valor salvo que não está na lista (ex.: unidade nova escolhida no cadastro): continua aparecendo, para não se perder ao salvar
        const known = value == null || value === '' || f.options.some((o) => String(o.v) === String(value));
        const opts = known ? f.options : [...f.options, { v: value, l: String(value) }];
        return `<label class="${cls}"><span>${esc(f.label)}</span><select name="${f.k}">${opts.map((o) => `<option value="${esc(o.v)}" ${String(value) === String(o.v) ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select>${hint}</label>`;
      }
      case 'toggle':
        return `<div class="a-full"><label class="a-toggle"><input type="checkbox" name="${f.k}" ${value !== false ? 'checked' : ''}><span class="a-toggle__track"></span>${esc(f.label)}</label></div>`;
      case 'list':
        return `<label class="${cls}"><span>${esc(f.label)}</span><input type="text" name="${f.k}" value="${esc((value || []).join(', '))}" ${ph}>${hint}</label>`;
      case 'image': {
        const frames = f.frames || [{ l: 'No site', r: 16 / 9 }];
        const first = (Array.isArray(frames) ? frames : frames.half)[0];
        return `
          <div class="a-field" data-image-field data-frames="${esc(JSON.stringify(frames))}">
            <span>${esc(f.label)}</span>
            <div class="a-image">
              <div class="a-image__preview" style="aspect-ratio:${first.r}">${value ? `<img src="${esc(value)}" alt=""${photoStyle(value)}>` : 'Sem foto'}</div>
              <div>
                <div class="a-image__actions">
                  <label class="btn btn--gray btn--sm">${value ? 'Trocar foto' : 'Enviar foto'}<input type="file" accept="image/jpeg,image/png,image/webp" hidden data-upload="${esc(f.folder || folder || 'geral')}"></label>
                  <button type="button" class="btn btn--white btn--sm" data-image-pos ${value ? '' : 'hidden'}>Posicionar foto</button>
                  <button type="button" class="a-linkbtn" data-image-remove ${value ? '' : 'hidden'}>Remover foto</button>
                </div>
                ${hint}
                <p class="a-hint" data-image-status></p>
              </div>
            </div>
            <input type="hidden" name="${f.k}" value="${esc(value)}">
          </div>`;
      }
      case 'schedule': {
        const rows = (Array.isArray(value) && value.length ? value : [{ dia: 0, hora: 10, minuto: 0 }]).map(scheduleRow).join('');
        return `<div class="a-field" data-rows="${f.k}" data-kind="schedule"><span>${esc(f.label)}</span><div class="a-rows">${rows}</div><button type="button" class="a-add" data-row-add>${icon('a-plus')}Adicionar horário</button>${hint}</div>`;
      }
      case 'stats': {
        const rows = (Array.isArray(value) ? value : []).map(statRow).join('');
        return `<div class="a-field" data-rows="${f.k}" data-kind="stats"><span>${esc(f.label)}</span><div class="a-rows">${rows}</div><button type="button" class="a-add" data-row-add>${icon('a-plus')}Adicionar número</button>${hint}</div>`;
      }
      case 'faq': {
        const rows = (Array.isArray(value) ? value : []).map(faqRow).join('');
        return `<div class="a-field" data-rows="${f.k}" data-kind="faq"><span>${esc(f.label)}</span><div class="a-rows">${rows}</div><button type="button" class="a-add" data-row-add>${icon('a-plus')}Adicionar pergunta</button>${hint}</div>`;
      }
      case 'email':
        return `<label class="${cls}"><span>${esc(f.label)}</span><input type="email" name="${f.k}" value="${esc(value)}" autocomplete="off" ${req} ${ph}>${hint}</label>`;
      case 'date':
        return `<label class="${cls}"><span>${esc(f.label)}</span><input type="date" name="${f.k}" value="${esc(String(value || '').slice(0, 10))}" ${req}>${hint}</label>`;
      case 'money':
        return `<label class="${cls}"><span>${esc(f.label)}</span><input type="text" inputmode="decimal" name="${f.k}" value="${esc(centsToInput(value))}" ${req} ${ph}>${hint}</label>`;
      case 'member': {
        const opts = state.members.map((m) => `<option value="${esc(m.id)}" ${m.id === value ? 'selected' : ''}>${esc(m.name)}${m.email ? ` (${esc(m.email)})` : ''}</option>`).join('');
        return `<label class="${cls}"><span>${esc(f.label)}</span><select name="${f.k}" ${req}><option value="">Escolha o membro…</option>${opts}</select>${state.members.length ? hint : '<small class="a-hint">Cadastre membros primeiro na aba “Membros”.</small>'}</label>`;
      }
      default:
        return `<label class="${cls}"><span>${esc(f.label)}</span><input type="text" name="${f.k}" value="${esc(value)}" ${req} ${ph}>${hint}</label>`;
    }
  }

  function readForm(form, fields) {
    const out = {};
    for (const f of fields) {
      const el = form.elements[f.k];
      if (f.type === 'toggle') out[f.k] = el.checked;
      else if (f.type === 'list') out[f.k] = el.value.split(',').map((s) => s.trim()).filter(Boolean);
      else if (f.type === 'schedule') {
        out[f.k] = [...form.querySelectorAll(`[data-rows="${f.k}"] [data-row]`)].map((r) => {
          const [h, m] = (r.querySelector('[data-hora]').value || '').split(':');
          return { dia: +r.querySelector('[data-dia]').value, hora: +h, minuto: +m || 0 };
        }).filter((c) => Number.isFinite(c.hora));
      } else if (f.type === 'stats') {
        out[f.k] = [...form.querySelectorAll(`[data-rows="${f.k}"] [data-row]`)].map((r) => ({
          value: r.querySelector('[data-value]').value.trim(),
          label: r.querySelector('[data-label]').value.trim(),
        })).filter((s) => s.value || s.label);
      } else if (f.type === 'faq') {
        out[f.k] = [...form.querySelectorAll(`[data-rows="${f.k}"] [data-row]`)].map((r) => ({
          q: r.querySelector('[data-q]').value.trim(),
          a: r.querySelector('[data-a]').value.trim(),
        })).filter((x) => x.q);
      } else if (f.type === 'money') {
        out[f.k] = inputToCents(el.value);
      } else if (f.type === 'date' || f.type === 'member') {
        out[f.k] = el.value || null;
      } else if (f.type === 'email') {
        out[f.k] = el.value.trim().toLowerCase();
      } else {
        let v = el.value.trim();
        if (f.k === 'whatsapp') v = normalizePhone(v);
        out[f.k] = v;
      }
    }
    return out;
  }

  // reduz fotos grandes (ex.: do celular) antes de enviar
  async function prepareImage(file, maxW = 2880) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('mime');
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, maxW / bmp.width);
      if (scale === 1 && file.size <= 1.5 * 1024 * 1024) { bmp.close?.(); return file; }
      const w = Math.round(bmp.width * scale);
      const h = Math.round(bmp.height * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
      bmp.close?.();
      const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      return await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Não foi possível processar a foto.'))), type, 0.85));
    } catch {
      return file;
    }
  }

  /* ---------- posicionar a foto no formato do site ----------
     Mostra a foto dentro de quadros com o mesmo formato de cada lugar do site (computador e celular).
     A pessoa arrasta a foto e aproxima; o resultado vai no fim do link da foto (#pos=x,y&z=zoom). */
  let posDlg = null;
  function openPositioner(field, form) {
    const input = field.querySelector('input[type="hidden"]');
    const base = String(input.value || '').split('#')[0];
    if (!base) return;
    let frames = JSON.parse(field.dataset.frames || '[]');
    if (!Array.isArray(frames)) frames = frames[form.elements.size?.value === 'third' ? 'third' : 'half'];
    const start = photoPos(input.value) || { x: 50, y: 50, z: 1 };
    const pos = { ...start };

    if (!posDlg) {
      posDlg = document.createElement('dialog');
      posDlg.className = 'a-dialog a-pos';
      posDlg.setAttribute('aria-labelledby', 'pos-title');
      document.body.append(posDlg);
      posDlg.addEventListener('click', (e) => { if (e.target === posDlg) posDlg.close(); });
    }
    posDlg.innerHTML = `
      <div class="a-dialog__head"><h2 id="pos-title">Posicionar foto</h2><button type="button" class="a-icon" data-pos-close aria-label="Fechar">${icon('a-close')}</button></div>
      <div class="a-pos__body">
        <p class="a-pos__help">Arraste a foto dentro do quadro para escolher o que aparece. Use <strong>Aproximar</strong> para dar zoom. Os quadros têm o mesmo formato do site.</p>
        <div class="a-pos__frames">${frames.map((fr, i) => `
          <figure class="a-pos__frame" style="--r:${fr.r}">
            <div class="a-pos__box" data-box="${i}" tabindex="0" aria-label="${esc(fr.l)}: arraste para posicionar (ou use as setas do teclado)"><img src="${esc(base)}" alt="" draggable="false"></div>
            <figcaption>${esc(fr.l)}</figcaption>
          </figure>`).join('')}</div>
        <label class="a-pos__zoom"><span>Aproximar</span><input type="range" min="1" max="3" step="0.01" value="${pos.z}" data-pos-zoom></label>
        <div class="a-pos__foot">
          <button type="button" class="a-linkbtn" data-pos-reset>Voltar ao centro</button>
          <span></span>
          <button type="button" class="btn btn--gray" data-pos-close>Cancelar</button>
          <button type="button" class="btn btn--white" data-pos-ok>Usar esta posição</button>
        </div>
      </div>`;
    const boxes = [...posDlg.querySelectorAll('[data-box]')];
    const imgs = boxes.map((b) => b.querySelector('img'));
    const zoom = posDlg.querySelector('[data-pos-zoom]');
    const paint = () => imgs.forEach((im) => {
      im.style.objectPosition = `${pos.x}% ${pos.y}%`;
      im.style.transformOrigin = `${pos.x}% ${pos.y}%`;
      im.style.setProperty('--z', pos.z);
    });
    paint();

    // quanto a foto "sobra" para fora do quadro (em pixels), já com o zoom
    const spare = (box) => {
      const im = box.querySelector('img');
      const nw = im.naturalWidth || 1;
      const nh = im.naturalHeight || 1;
      const W = box.clientWidth;
      const H = box.clientHeight;
      const k = Math.max(W / nw, H / nh) * pos.z;
      return { x: W - nw * k, y: H - nh * k }; // negativo = sobra
    };
    const clamp = (v) => Math.min(100, Math.max(0, v));
    const moveBy = (box, dx, dy, from) => {
      const sp = spare(box);
      if (sp.x < -0.5) pos.x = clamp(((from.x / 100) * sp.x + dx) / sp.x * 100);
      if (sp.y < -0.5) pos.y = clamp(((from.y / 100) * sp.y + dy) / sp.y * 100);
      paint();
    };
    boxes.forEach((box) => {
      box.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        box.setPointerCapture(e.pointerId);
        box.classList.add('is-dragging');
        const from = { x: pos.x, y: pos.y };
        const x0 = e.clientX;
        const y0 = e.clientY;
        const move = (ev) => moveBy(box, ev.clientX - x0, ev.clientY - y0, from);
        const up = () => { box.classList.remove('is-dragging'); box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', up); box.removeEventListener('pointercancel', up); };
        box.addEventListener('pointermove', move);
        box.addEventListener('pointerup', up);
        box.addEventListener('pointercancel', up);
      });
      box.addEventListener('keydown', (e) => {
        const step = e.shiftKey ? 30 : 8;
        const d = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
        if (!d) return;
        e.preventDefault();
        moveBy(box, d[0], d[1], { x: pos.x, y: pos.y });
      });
    });
    zoom.addEventListener('input', () => { pos.z = +zoom.value; paint(); });
    posDlg.querySelector('[data-pos-reset]').addEventListener('click', () => { pos.x = 50; pos.y = 50; pos.z = 1; zoom.value = '1'; paint(); });
    posDlg.querySelectorAll('[data-pos-close]').forEach((b) => b.addEventListener('click', () => posDlg.close()));
    posDlg.querySelector('[data-pos-ok]').addEventListener('click', () => {
      const r1 = (v) => Math.round(v * 10) / 10;
      const centered = Math.abs(pos.x - 50) < 0.05 && Math.abs(pos.y - 50) < 0.05 && pos.z < 1.005;
      const url = centered ? base : `${base}#pos=${r1(pos.x)},${r1(pos.y)}${pos.z >= 1.005 ? `&z=${pos.z.toFixed(2)}` : ''}`;
      input.value = url;
      const prev = field.querySelector('.a-image__preview');
      prev.style.aspectRatio = String(frames[0].r);
      prev.innerHTML = `<img src="${esc(url)}" alt=""${photoStyle(url)}>`;
      field.querySelector('[data-image-status]').textContent = 'Posição escolhida. Clique em Salvar para publicar.';
      form.dispatchEvent(new Event('input'));
      posDlg.close();
    });
    posDlg.showModal();
  }

  // botões de foto e de linhas (horários/números) dentro de um formulário
  function bindFormHelpers(form) {
    form.addEventListener('click', (e) => {
      const add = e.target.closest('[data-row-add]');
      if (add) {
        const box = add.closest('[data-rows]');
        box.querySelector('.a-rows').insertAdjacentHTML('beforeend', box.dataset.kind === 'schedule' ? scheduleRow() : box.dataset.kind === 'faq' ? faqRow() : statRow());
        form.dispatchEvent(new Event('input'));
        return;
      }
      const rm = e.target.closest('[data-row-remove]');
      if (rm) { rm.closest('[data-row]').remove(); form.dispatchEvent(new Event('input')); return; }
      const posBtn = e.target.closest('[data-image-pos]');
      if (posBtn) { openPositioner(posBtn.closest('[data-image-field]'), form); return; }
      const imgRm = e.target.closest('[data-image-remove]');
      if (imgRm) {
        const field = imgRm.closest('[data-image-field]');
        field.querySelector('input[type="hidden"]').value = '';
        field.querySelector('.a-image__preview').textContent = 'Sem foto';
        field.querySelector('[data-image-status]').textContent = 'Foto removida. Clique em Salvar para confirmar.';
        imgRm.hidden = true;
        field.querySelector('[data-image-pos]').hidden = true;
        form.dispatchEvent(new Event('input'));
      }
    });

    form.addEventListener('change', async (e) => {
      const input = e.target.closest('input[type="file"][data-upload]');
      if (!input || !input.files?.[0]) return;
      const field = input.closest('[data-image-field]');
      const status = field.querySelector('[data-image-status]');
      const submit = form.querySelector('[type="submit"]');
      status.textContent = 'Preparando foto…';
      submit.disabled = true;
      try {
        const blob = await prepareImage(input.files[0]);
        if (blob.size > MAX_UPLOAD) throw new Error('exceeded');
        status.textContent = 'Enviando…';
        const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
        const path = `${input.dataset.upload}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false });
        if (error) throw error;
        const url = sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
        field.querySelector('input[type="hidden"]').value = url;
        field.querySelector('.a-image__preview').innerHTML = `<img src="${esc(url)}" alt="">`;
        field.querySelector('[data-image-remove]').hidden = false;
        field.querySelector('[data-image-pos]').hidden = false;
        status.textContent = 'Foto enviada. Posicione a foto e depois clique em Salvar para publicar.';
        form.dispatchEvent(new Event('input'));
        openPositioner(field, form);
      } catch (err) {
        status.textContent = '';
        toast(errMsg(err), true);
      } finally {
        submit.disabled = false;
        input.value = '';
      }
    });
  }

  /* =======================================================
     LOGIN
     ======================================================= */
  // Etapa 1: e-mail e "Entrar". Etapa 2: código de 6 números que chega por e-mail.
  // Só e-mails da lista de administradores recebem código (o banco recusa os outros).
  let resendAt = 0;
  let resendTimer = null;

  async function sendCode(email) {
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    if (!error) { resendAt = Date.now() + 60000; return null; }
    const secs = /after (\d+) seconds?/i.exec(error.message || '');
    if (secs) { resendAt = Date.now() + Number(secs[1]) * 1000; return { wait: Number(secs[1]) }; }
    return { msg: errMsg(error) };
  }

  function showAuth(step = 'email', email = '', note = '', noteKind = 'error') {
    clearInterval(resendTimer);
    const msg = note ? `<p class="${noteKind === 'ok' ? 'a-ok' : 'a-error'}" role="alert">${esc(note)}</p>` : '';
    const card = (inner) => `
      <div class="a-auth"><div class="a-auth__card">
        <img class="a-auth__logo" src="${LOGO}" alt="Chama Church">
        ${inner}
      </div></div>`;

    if (step === 'email') {
      root.innerHTML = card(`
        <h1>Entrar</h1>
        <p class="a-auth__sub">Acesse o painel do site da Chama Church. Digite o seu e-mail de administrador e enviamos um código.</p>
        <form novalidate>
          ${msg}
          <label class="a-field"><span>E-mail</span><input type="email" name="email" autocomplete="email" inputmode="email" required value="${esc(email)}"></label>
          <button class="btn btn--white" type="submit">Entrar</button>
        </form>`);
      const form = root.querySelector('form');
      const input = form.elements.email;
      input.focus();
      if (input.value) input.select();
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const value = input.value.trim().toLowerCase();
        if (!form.reportValidity() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
          showAuth('email', value, 'Confira o e-mail: parece que está incompleto.');
          return;
        }
        const btn = form.querySelector('[type="submit"]');
        btn.disabled = true;
        btn.textContent = 'Enviando código…';
        const r = await sendCode(value);
        if (!r) showAuth('code', value, 'Enviamos um código de 6 números para o seu e-mail. Se não chegar em 1 minuto, confira a caixa de spam.', 'ok');
        else if (r.wait) showAuth('code', value, 'Já enviamos um código há pouco. Confira o seu e-mail (e o spam).', 'ok');
        else showAuth('email', value, r.msg);
      });
      return;
    }

    // ----- etapa do código -----
    root.innerHTML = card(`
      <h1>Digite o código</h1>
      <p class="a-auth__sub">Enviamos um código de 6 números para:</p>
      <div class="a-otp-email"><span>${esc(email)}</span><button type="button" class="a-linkbtn" data-change-email>Trocar e-mail</button></div>
      <form novalidate>
        ${msg}
        <div class="a-otp" role="group" aria-label="Código de 6 números">
          ${Array.from({ length: 6 }, (_, i) => `<input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" size="1" ${i === 0 ? 'autocomplete="one-time-code"' : 'autocomplete="off"'} aria-label="Número ${i + 1} de 6" data-otp="${i}">`).join('')}
        </div>
        <button class="btn btn--white" type="submit">Confirmar</button>
        <button class="a-resend" type="button" data-resend>Reenviar código</button>
      </form>`);
    const form = root.querySelector('form');
    const boxes = [...root.querySelectorAll('[data-otp]')];
    const code = () => boxes.map((x) => x.value).join('');
    const paint = () => boxes.forEach((x) => x.classList.toggle('is-filled', !!x.value));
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
        let v = box.value.replace(/\D/g, '');
        if (v.length > 6) v = v.slice(-6);            // número antigo + código inteiro (preenchimento do celular)
        if (v.length > 1) { fill(v, v.length === 6 ? 0 : i); return; }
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
        const d = t.replace(/\D/g, '');
        fill(d, d.length >= 6 ? 0 : i);
      });
    });
    boxes[0].focus();
    root.querySelector('[data-change-email]').addEventListener('click', () => showAuth('email', email));

    // reenviar com contagem regressiva (continua certa se a pessoa sair para abrir o e-mail)
    const resend = form.querySelector('[data-resend]');
    const tick = () => {
      const left = Math.ceil((resendAt - Date.now()) / 1000);
      resend.disabled = left > 0;
      resend.textContent = left > 0 ? `Reenviar código em ${left} s` : 'Reenviar código';
      if (left <= 0) clearInterval(resendTimer);
    };
    tick();
    resendTimer = setInterval(tick, 1000);
    resend.addEventListener('click', async () => {
      resend.disabled = true;
      resend.textContent = 'Enviando…';
      const r = await sendCode(email);
      if (!r) showAuth('code', email, 'Enviamos um novo código. Use sempre o último que chegou.', 'ok');
      else if (r.wait) showAuth('code', email, `Espere ${r.wait} segundos para pedir outro código.`);
      else showAuth('code', email, r.msg);
    });

    let busy = false;
    async function submit() {
      if (busy) return;
      if (code().length !== 6) { boxes[code().length].focus(); return; }
      busy = true;
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Conferindo…';
      boxes.forEach((x) => { x.disabled = true; });
      const { error } = await sb.auth.verifyOtp({ email, token: code(), type: 'email' });
      if (error) {
        showAuth('code', email, errMsg(error));
        root.querySelector('.a-otp')?.classList.add('is-wrong');
        return;
      }
      clearInterval(resendTimer);
      await boot();
    }
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  }

  function showNoAccess(email) {
    root.innerHTML = `
      <div class="a-auth"><div class="a-auth__card">
        <img class="a-auth__logo" src="${LOGO}" alt="Chama Church">
        <h1>Sem acesso</h1>
        <p class="a-auth__sub">O e-mail <strong>${esc(email)}</strong> ainda não está na lista de administradores. Peça para um administrador te adicionar em “Administradores”.</p>
        <button class="btn btn--gray" type="button" data-logout style="width:100%">Sair</button>
      </div></div>`;
    root.querySelector('[data-logout]').addEventListener('click', () => sb.auth.signOut());
  }

  /* =======================================================
     PAINEL
     ======================================================= */
  async function loadSettings() {
    const { data, error } = await sb.from('settings').select('data').eq('id', 1).maybeSingle();
    if (error) throw error;
    state.settings = data?.data || {};
  }

  function showApp() {
    const email = state.session?.user?.email || '';
    root.innerHTML = `
      <header class="a-top">
        <img class="a-top__logo" src="${LOGO}" alt="Chama Church">
        <span class="a-top__tag">Admin</span>
        <div class="a-top__right">
          <span class="a-top__email">${esc(email)}</span>
          <a class="btn btn--gray" href="../index.html" target="_blank" rel="noopener">${icon('a-ext')}Ver site</a>
          <button class="btn btn--gray" type="button" data-logout>${icon('a-out')}Sair</button>
        </div>
      </header>
      <div class="a-layout">
        <nav class="a-nav" aria-label="Seções do site">
          ${TABS.map((t) => (t.sep ? '<div class="a-nav__sep"></div>' : `<button type="button" data-tab="${t.k}">${esc(tabLabel(t))}</button>`)).join('')}
        </nav>
        <main class="a-main" id="a-main"></main>
      </div>`;
    root.querySelector('[data-logout]').addEventListener('click', () => sb.auth.signOut());
    root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => openTab(b.dataset.tab)));
    const fromHash = location.hash.slice(1);
    openTab(TABS.some((t) => t.k === fromHash) ? fromHash : 'geral');
  }

  function openTab(k) {
    if (state.leaveGuard && !state.leaveGuard()) return;
    state.leaveGuard = null;
    state.tab = k;
    window.scrollTo({ top: 0 });
    if (location.hash.slice(1) !== k) { try { history.replaceState(null, '', `#${k}`); } catch { /* ignora */ } }
    root.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-current', b.dataset.tab === k ? 'page' : 'false'));
    const tab = TABS.find((t) => t.k === k);
    if (tab.kind === 'settings') showSettings(k);
    else if (tab.kind === 'collection') showCollection(k);
    else if (tab.kind === 'plans') showPlans();
    else showAdmins();
  }

  /* =======================================================
     PLANOS DE LEITURA (como no app da Bíblia)
     Cada plano é um bloco com dias. Em cada dia: estudo (texto do pastor) + leituras da Bíblia.
     ======================================================= */
  const BIBLE = window.CHAMA_BIBLIA;
  const passageLabel = (t) => { const p = BIBLE?.parsePassage(t); return p ? p.label : null; };

  async function showPlans() {
    const main = mainEl();
    main.innerHTML = `
      ${headHTML('Planos de leitura', 'Monte planos como no app da Bíblia: cada plano tem dias, e cada dia tem um estudo e as leituras. Os planos publicados aparecem na Bíblia do site e na Área do Membro; o membro escolhe se quer começar.', `<button class="btn btn--white" type="button" data-plan-new>${icon('a-plus')}Novo plano</button>`)}
      <div class="a-list" data-list><p class="a-loading">Carregando…</p></div>`;
    main.querySelector('[data-plan-new]').addEventListener('click', () => showPlanEditor(null));
    const list = main.querySelector('[data-list]');
    let rows;
    try {
      const { data, error } = await sb.from('reading_plans')
        .select('id,title,active,image_url,position,created_at,reading_plan_days(count),member_plans(count)')
        .order('position', { ascending: true }).order('created_at', { ascending: true });
      if (error) throw error;
      rows = data || [];
    } catch (err) {
      list.innerHTML = `<div class="a-empty">${esc(errMsg(err))}</div>`;
      return;
    }
    if (state.tab !== 'planos') return;
    if (!rows.length) {
      list.innerHTML = '<div class="a-empty">Nenhum plano ainda. Clique em “Novo plano” para criar o primeiro (ex.: 7 dias de jejum).</div>';
      return;
    }
    const count = (r, k) => r[k]?.[0]?.count || 0;
    list.innerHTML = rows.map((r, i) => {
      const days = count(r, 'reading_plan_days');
      const people = count(r, 'member_plans');
      return `
      <div class="a-item${r.active ? '' : ' is-off'}">
        <div class="a-thumb">${r.image_url ? `<img src="${esc(r.image_url)}" alt=""${photoStyle(r.image_url)}>` : `<span class="a-thumb__text">${days} ${days === 1 ? 'dia' : 'dias'}</span>`}</div>
        <div class="a-item__text">
          <strong>${esc(r.title)}</strong>
          <span>${days} ${days === 1 ? 'dia' : 'dias'} · ${people ? `${people} ${people === 1 ? 'membro começou' : 'membros começaram'}` : 'ninguém começou ainda'}</span>
          ${r.active ? '' : '<span class="a-badge">Rascunho: não aparece para os membros</span>'}
        </div>
        <div class="a-item__actions">
          <button class="a-icon" type="button" data-act="up" data-i="${i}" aria-label="Subir" ${i === 0 ? 'disabled' : ''}>${icon('a-up')}</button>
          <button class="a-icon" type="button" data-act="down" data-i="${i}" aria-label="Descer" ${i === rows.length - 1 ? 'disabled' : ''}>${icon('a-down')}</button>
          ${r.active ? `<a class="btn btn--gray btn--sm" href="../biblia/?plano=${esc(r.id)}" target="_blank" rel="noopener">Ver na Bíblia</a>` : ''}
          <button class="btn btn--gray btn--sm" type="button" data-act="edit" data-i="${i}">Editar</button>
          <button class="a-icon a-icon--danger" type="button" data-act="del" data-i="${i}" aria-label="Excluir">${icon('a-trash')}</button>
        </div>
      </div>`;
    }).join('');
    list.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async () => {
      const i = +b.dataset.i;
      const row = rows[i];
      if (b.dataset.act === 'edit') { showPlanEditor(row.id); return; }
      if (b.dataset.act === 'del') {
        if (!confirm(`Excluir o plano “${row.title}”?\n\nOs dias, os estudos e o progresso dos membros nesse plano também serão apagados. Isso não pode ser desfeito.\n\nDica: para só esconder, edite e desligue “Publicado”.`)) return;
        const { error } = await sb.from('reading_plans').delete().eq('id', row.id);
        if (error) { toast(errMsg(error), true); return; }
        toast('Plano excluído.');
        showPlans();
        return;
      }
      // subir / descer
      const j = b.dataset.act === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= rows.length) return;
      [rows[i], rows[j]] = [rows[j], rows[i]];
      try {
        const ups = rows.map((r, idx) => (r.position !== idx ? sb.from('reading_plans').update({ position: idx }).eq('id', r.id) : null)).filter(Boolean);
        const res = await Promise.all(ups);
        const bad = res.find((x) => x.error);
        if (bad) throw bad.error;
      } catch (err) { toast(errMsg(err), true); }
      showPlans();
    }));
  }

  function readRowHTML(value = '') {
    return `
      <div class="a-read" data-read-row>
        <input type="text" class="a-input" data-read value="${esc(value)}" placeholder="Ex.: Mateus 6:16-18" aria-label="Leitura da Bíblia">
        <span class="a-read__ok" data-read-ok></span>
        <button type="button" class="a-icon a-icon--danger" data-read-rm aria-label="Remover leitura">${icon('a-trash')}</button>
      </div>`;
  }

  function dayHTML(d = {}, open = false) {
    const reads = (d.readings && d.readings.length ? d.readings : ['']).map(readRowHTML).join('');
    return `
      <details class="a-day" data-day data-id="${esc(d.id || '')}" ${open ? 'open' : ''}>
        <summary>
          <span class="a-day__n" data-day-n>Dia</span>
          <span class="a-day__sum" data-day-sum></span>
          <span class="a-day__meta" data-day-meta></span>
        </summary>
        <div class="a-day__body">
          <label class="a-field"><span>Título do dia (opcional)</span><input type="text" data-f="title" maxlength="160" value="${esc(d.title || '')}" placeholder="Ex.: O propósito do jejum"></label>
          <label class="a-field"><span>Estudo do dia</span>
            <textarea data-f="study" rows="10" maxlength="30000" placeholder="Escreva aqui o estudo do dia.">${esc(d.study || '')}</textarea>
            <small class="a-hint">Deixe uma linha em branco entre os parágrafos. Para destacar, use **assim** (fica em negrito).</small>
          </label>
          <div class="a-field"><span>Leituras da Bíblia</span>
            <div class="a-reads" data-reads>${reads}</div>
            <button type="button" class="a-add" data-read-add>${icon('a-plus')}Adicionar leitura</button>
            <small class="a-hint">Escreva como na Bíblia: Isaías 58 · Mateus 6:16-18 · Salmos 23 · Gênesis 1-3</small>
          </div>
          <div class="a-day__actions">
            <button type="button" class="btn btn--gray btn--sm" data-day-act="up">${icon('a-up')}Subir</button>
            <button type="button" class="btn btn--gray btn--sm" data-day-act="down">${icon('a-down')}Descer</button>
            <span></span>
            <button type="button" class="a-linkbtn a-danger" data-day-act="del">Remover este dia</button>
          </div>
        </div>
      </details>`;
  }

  async function showPlanEditor(id) {
    const main = mainEl();
    main.innerHTML = '<p class="a-loading">Carregando…</p>';
    let plan = { title: '', description: '', image_url: '', active: true };
    let days = [];
    if (id) {
      try {
        const [p1, p2] = await Promise.all([
          sb.from('reading_plans').select('*').eq('id', id).single(),
          sb.from('reading_plan_days').select('*').eq('plan_id', id).order('day', { ascending: true }),
        ]);
        if (p1.error) throw p1.error;
        if (p2.error) throw p2.error;
        plan = p1.data;
        days = p2.data || [];
      } catch (err) {
        main.innerHTML = `<div class="a-empty">${esc(errMsg(err))}</div>`;
        return;
      }
    }
    if (state.tab !== 'planos') return;
    main.innerHTML = `
      <button type="button" class="a-back" data-back>${icon('a-left')}Planos de leitura</button>
      ${headHTML(id ? 'Editar plano' : 'Novo plano', 'Monte o plano em dias. Em cada dia, escreva o estudo e coloque as leituras da Bíblia. No fim, clique em “Salvar plano”.')}
      <form class="a-planed" novalidate>
        <section class="a-card a-form">
          <label class="a-field"><span>Nome do plano</span><input type="text" name="title" maxlength="120" required value="${esc(plan.title)}" placeholder="Ex.: 7 dias de jejum"></label>
          <label class="a-field"><span>Sobre o plano</span><textarea name="description" maxlength="4000" placeholder="Aparece para o membro antes de começar: do que se trata, para quem é.">${esc(plan.description || '')}</textarea></label>
          ${fieldHTML({ k: 'image_url', label: 'Foto de capa (opcional)', type: 'image', folder: 'planos', hint: 'Horizontal. Ideal: 1600 × 900.', frames: [{ l: 'Capa do plano', r: 16 / 9 }] }, plan.image_url || '')}
          <div class="a-full"><label class="a-toggle"><input type="checkbox" name="active" ${plan.active !== false ? 'checked' : ''}><span class="a-toggle__track"></span>Publicado: aparece para os membros na Bíblia e na Área do Membro</label></div>
        </section>
        <div class="a-days__head"><h2>Dias do plano</h2><span class="a-hint" data-days-count></span></div>
        <div class="a-days" data-days>${days.map((d) => dayHTML(d, false)).join('')}</div>
        <button type="button" class="btn btn--gray" data-day-add>${icon('a-plus')}Adicionar dia</button>
        <div class="a-planed__foot">
          <span class="a-hint" data-save-status></span>
          <button type="submit" class="btn btn--white">Salvar plano</button>
        </div>
      </form>`;
    const form = main.querySelector('form');
    const box = form.querySelector('[data-days]');
    bindFormHelpers(form);
    let dirty = false;
    const markDirty = () => { dirty = true; form.querySelector('[data-save-status]').textContent = 'Alterações ainda não salvas.'; };
    state.leaveGuard = () => !dirty || confirm('Sair sem salvar as alterações deste plano?');

    // número, resumo e leituras de cada dia
    function refresh() {
      const blocks = [...box.querySelectorAll('[data-day]')];
      blocks.forEach((b, i) => {
        b.querySelector('[data-day-n]').textContent = `Dia ${i + 1}`;
        const title = b.querySelector('[data-f="title"]').value.trim();
        const study = b.querySelector('[data-f="study"]').value.trim();
        const reads = [...b.querySelectorAll('[data-read]')].map((x) => x.value.trim()).filter(Boolean);
        b.querySelector('[data-day-sum]').textContent = title || reads.map((r) => passageLabel(r) || r).join(' · ') || 'Sem conteúdo ainda';
        b.querySelector('[data-day-meta]').textContent = [study ? 'Estudo' : '', reads.length ? `${reads.length} ${reads.length === 1 ? 'leitura' : 'leituras'}` : ''].filter(Boolean).join(' · ');
        b.querySelector('[data-day-act="up"]').disabled = i === 0;
        b.querySelector('[data-day-act="down"]').disabled = i === blocks.length - 1;
        b.querySelectorAll('[data-read-row]').forEach((row) => {
          const v = row.querySelector('[data-read]').value.trim();
          const ok = row.querySelector('[data-read-ok]');
          const lbl = v ? passageLabel(v) : null;
          ok.textContent = !v ? '' : lbl ? `✓ ${lbl}` : 'Não reconheci. Ex.: João 3:16-18';
          ok.classList.toggle('is-bad', !!v && !lbl);
        });
      });
      form.querySelector('[data-days-count]').textContent = blocks.length ? `${blocks.length} ${blocks.length === 1 ? 'dia' : 'dias'}` : 'Nenhum dia ainda: clique em “Adicionar dia”.';
    }
    refresh();
    if (!days.length) { box.insertAdjacentHTML('beforeend', dayHTML({}, true)); refresh(); }

    form.addEventListener('input', () => { markDirty(); refresh(); });
    form.querySelector('[data-day-add]').addEventListener('click', () => {
      box.querySelectorAll('[data-day][open]').forEach((d) => d.removeAttribute('open'));
      box.insertAdjacentHTML('beforeend', dayHTML({}, true));
      markDirty();
      refresh();
      const last = box.lastElementChild;
      last.scrollIntoView({ block: 'start', behavior: 'smooth' });
      last.querySelector('[data-f="title"]').focus({ preventScroll: true });
    });
    box.addEventListener('click', (e) => {
      const add = e.target.closest('[data-read-add]');
      if (add) {
        const reads = add.closest('[data-day]').querySelector('[data-reads]');
        reads.insertAdjacentHTML('beforeend', readRowHTML());
        reads.lastElementChild.querySelector('input').focus();
        markDirty(); refresh();
        return;
      }
      const rm = e.target.closest('[data-read-rm]');
      if (rm) {
        const reads = rm.closest('[data-reads]');
        rm.closest('[data-read-row]').remove();
        if (!reads.children.length) reads.insertAdjacentHTML('beforeend', readRowHTML());
        markDirty(); refresh();
        return;
      }
      const act = e.target.closest('[data-day-act]');
      if (!act) return;
      const block = act.closest('[data-day]');
      if (act.dataset.dayAct === 'up' && block.previousElementSibling) block.previousElementSibling.before(block);
      else if (act.dataset.dayAct === 'down' && block.nextElementSibling) block.nextElementSibling.after(block);
      else if (act.dataset.dayAct === 'del') {
        const n = [...box.children].indexOf(block) + 1;
        if (!confirm(`Remover o Dia ${n}?${block.dataset.id ? '\n\nQuem já fez este dia perde a marcação dele.' : ''}`)) return;
        block.remove();
      }
      markDirty(); refresh();
    });
    main.querySelector('[data-back]').addEventListener('click', () => {
      if (state.leaveGuard && !state.leaveGuard()) return;
      state.leaveGuard = null;
      showPlans();
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = form.elements.title.value.trim();
      if (!title) { toast('Dê um nome ao plano.', true); form.elements.title.focus(); return; }
      const blocks = [...box.querySelectorAll('[data-day]')];
      const payloadDays = [];
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        const reads = [...b.querySelectorAll('[data-read]')].map((x) => x.value.trim()).filter(Boolean);
        const bad = reads.find((r) => !passageLabel(r));
        const day = {
          id: b.dataset.id || null,
          title: b.querySelector('[data-f="title"]').value.trim(),
          study: b.querySelector('[data-f="study"]').value.replace(/\s+$/, ''),
          readings: reads.map((r) => passageLabel(r)),
        };
        if (bad || (!day.study.trim() && !reads.length)) {
          b.setAttribute('open', '');
          b.scrollIntoView({ block: 'start', behavior: 'smooth' });
          toast(bad ? `Dia ${i + 1}: não reconheci a leitura “${bad}”. Escreva como na Bíblia, ex.: João 3:16-18.` : `Dia ${i + 1} está vazio: escreva um estudo ou coloque uma leitura (ou remova o dia).`, true);
          return;
        }
        payloadDays.push(day);
      }
      if (!payloadDays.length) { toast('Adicione pelo menos um dia ao plano.', true); return; }
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Salvando…';
      try {
        const payload = {
          id: id || null,
          title,
          description: form.elements.description.value.trim(),
          image_url: form.elements.image_url.value.trim(),
          active: form.elements.active.checked,
          days: payloadDays,
        };
        const { data, error } = await sb.rpc('admin_plan_save', { p: payload });
        if (error) throw error;
        if (!data?.ok) throw new Error(data?.error === 'permissao' ? 'Sem permissão para salvar.' : 'Não foi possível salvar o plano.');
        dirty = false;
        state.leaveGuard = null;
        toast(payload.active ? 'Plano salvo! Já aparece para os membros.' : 'Plano salvo como rascunho.');
        showPlanEditor(data.id);
      } catch (err) {
        toast(errMsg(err), true);
        btn.disabled = false;
        btn.textContent = 'Salvar plano';
      }
    });
  }

  const mainEl = () => document.getElementById('a-main');
  const headHTML = (title, hint, action = '') => `<div class="a-head"><div><h1>${esc(title)}</h1>${hint ? `<p>${esc(hint)}</p>` : ''}</div>${action}</div>`;

  /* ---------- configurações (Geral, Contribuição, Quem somos) ---------- */
  function showSettings(k) {
    const T = SETTINGS[k];
    const main = mainEl();
    main.innerHTML = pageHTML(k, headHTML(T.label, T.hint), `
      <form class="a-card a-form">
        ${T.fields.map((f) => fieldHTML(f, state.settings[f.k], f.folder)).join('')}
        <div class="a-form__foot"><button class="btn btn--white" type="submit">Salvar alterações</button></div>
      </form>`);
    const form = main.querySelector('form');
    bindFormHelpers(form);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Salvando…';
      try {
        const values = readForm(form, T.fields);
        await loadSettings(); // pega a versão mais nova antes de juntar
        const merged = { ...state.settings, ...values };
        const { error } = await sb.from('settings').upsert({ id: 1, data: merged });
        if (error) throw error;
        state.settings = merged;
        toast('Salvo! Já está no site.');
      } catch (err) {
        toast(errMsg(err), true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Salvar alterações';
      }
    });
  }

  /* ---------- listas (Destaques, Agenda, Ministérios, Unidades) ---------- */
  async function loadMembers() {
    const { data, error } = await sb.from('members').select('id,name,email,phone').order('name', { ascending: true });
    if (error) throw error;
    state.members = data || [];
  }

  async function showCollection(k) {
    const C = COLLECTIONS[k];
    const main = mainEl();
    main.innerHTML = pageHTML(
      k,
      headHTML(C.label, C.hint, `<button class="btn btn--white" type="button" data-add>${icon('a-plus')}Adicionar ${esc(C.single)}</button>`),
      `${C.filterByMember ? '<div class="a-filter" data-filter-box></div>' : C.showTotal ? '<div class="a-filter"><p class="a-filter__total" data-total></p></div>' : ''}<div class="a-list" data-list><p class="a-loading">Carregando…</p></div>`,
    );
    main.querySelector('[data-add]').addEventListener('click', () => editItem(k, null));
    if (C.needsMembers) {
      try { await loadMembers(); } catch (err) { toast(errMsg(err), true); }
      if (state.tab !== k) return;
    }
    if (C.filterByMember) renderFilter(k);
    await loadRows(k);
  }

  async function loadRows(k) {
    const C = COLLECTIONS[k];
    let q = sb.from(k).select('*');
    if (C.filterByMember && state.filterMember) q = q.eq('member_id', state.filterMember);
    if (C.sortable === false) {
      const [col, asc] = C.order || ['created_at', false];
      if (C.orderFirst) q = q.order(C.orderFirst[0], { ascending: C.orderFirst[1] });
      q = q.order(col, { ascending: asc }).order('created_at', { ascending: false }).limit(1000);
    } else {
      q = q.order('position', { ascending: true }).order('updated_at', { ascending: true });
    }
    const { data, error } = await q;
    if (state.tab !== k) return;
    if (error) {
      mainEl().querySelector('[data-list]').innerHTML = `<p class="a-error">${esc(errMsg(error))}</p>`;
      return;
    }
    state.rows = data || [];
    renderList(k);
  }

  function renderFilter(k) {
    const box = mainEl().querySelector('[data-filter-box]');
    if (state.filterMember && !state.members.some((m) => m.id === state.filterMember)) state.filterMember = '';
    box.innerHTML = `
      <label class="a-field a-filter__field"><span>Filtrar por membro</span>
        <select data-filter><option value="">Todos os membros</option>${state.members.map((m) => `<option value="${esc(m.id)}" ${m.id === state.filterMember ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
      </label>
      <p class="a-filter__total" data-total></p>`;
    box.querySelector('[data-filter]').addEventListener('change', (e) => { state.filterMember = e.target.value; loadRows(k); });
  }

  function renderList(k) {
    const C = COLLECTIONS[k];
    const list = mainEl().querySelector('[data-list]');
    const rows = state.rows;
    const totalEl = mainEl().querySelector('[data-total]');
    if (totalEl) {
      const waiting = k === 'members' ? rows.filter((r) => r.status === 'pendente').length : 0;
      totalEl.textContent = k === 'contributions'
        ? `${rows.length} ${rows.length === 1 ? 'contribuição' : 'contribuições'} · Total ${money(rows.reduce((t, r) => t + (r.amount_cents || 0), 0))}`
        : k === 'members'
          ? `${rows.length} ${rows.length === 1 ? 'membro' : 'membros'}${waiting ? ` · ${waiting} aguardando aprovação` : ''}`
          : `${rows.length} ${rows.length === 1 ? 'item' : 'itens'}`;
    }
    if (!rows.length) {
      list.innerHTML = `<div class="a-empty">Nada aqui ainda. Clique em “Adicionar ${esc(C.single)}”.</div>`;
      return;
    }
    const sortable = C.sortable !== false;
    const offLabel = k === 'members' ? 'Acesso bloqueado' : k === 'serving' ? 'Inativo' : 'Oculto no site';
    list.innerHTML = rows.map((r, i) => {
      const off = r.active === false;
      const waiting = k === 'members' && r.status === 'pendente';
      const thumb = C.thumb
        ? `<span class="a-thumb__text">${esc(C.thumb(r))}</span>`
        : C.noImage ? esc((r.times || []).join(' · ') || '—')
          : r.image_url ? `<img src="${esc(r.image_url)}" alt=""${photoStyle(r.image_url)}>` : 'Sem foto';
      return `
      <div class="a-item${off ? ' is-off' : ''}">
        <div class="a-thumb">${thumb}</div>
        <div class="a-item__text">
          <strong>${esc(C.title(r) || '(sem título)')}</strong>
          ${C.sub(r) ? `<span>${esc(C.sub(r))}</span>` : ''}
          ${waiting ? '<span class="a-badge a-badge--wait">Aguardando aprovação</span>' : ''}
          ${off ? `<span class="a-badge">${offLabel}</span>` : ''}
        </div>
        <div class="a-item__actions">
          ${sortable ? `
          <button class="a-icon" type="button" data-act="up" data-i="${i}" aria-label="Subir" ${i === 0 ? 'disabled' : ''}>${icon('a-up')}</button>
          <button class="a-icon" type="button" data-act="down" data-i="${i}" aria-label="Descer" ${i === rows.length - 1 ? 'disabled' : ''}>${icon('a-down')}</button>` : ''}
          ${(C.extra || []).filter((x) => !x.show || x.show(r)).map((x) => `<button class="btn ${x.primary ? 'btn--white' : 'btn--gray'} btn--sm" type="button" data-act="${x.act}" data-i="${i}">${esc(x.label)}</button>`).join('')}
          <button class="btn btn--gray btn--sm" type="button" data-act="edit" data-i="${i}">Editar</button>
          <button class="a-icon a-icon--danger" type="button" data-act="del" data-i="${i}" aria-label="Excluir">${icon('a-trash')}</button>
        </div>
      </div>`;
    }).join('');

    list.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
      const i = +b.dataset.i;
      const act = b.dataset.act;
      if (act === 'edit') editItem(k, rows[i]);
      else if (act === 'del') deleteItem(k, rows[i]);
      else if (act === 'approve') approveMember(k, rows[i], b);
      else moveItem(k, i, act === 'up' ? -1 : 1);
    }));
  }

  /* ---------- aprovar cadastro feito pela própria pessoa ---------- */
  // ao mudar de "pendente" para "aprovado", o banco manda um e-mail avisando a pessoa
  async function approveMember(k, row, btn) {
    if (!confirm(`Aprovar o cadastro de ${row.name}? A pessoa recebe um e-mail avisando que o acesso foi liberado.`)) return;
    btn.disabled = true;
    btn.textContent = 'Aprovando…';
    const { error } = await sb.from('members').update({ status: 'aprovado' }).eq('id', row.id);
    if (error) {
      toast(errMsg(error), true);
      btn.disabled = false;
      btn.textContent = 'Aprovar';
      return;
    }
    toast('Cadastro aprovado. A pessoa recebe um e-mail avisando.');
    await loadRows(k);
  }

  async function moveItem(k, i, dir) {
    const rows = state.rows;
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    [rows[i], rows[j]] = [rows[j], rows[i]];
    renderList(k);
    try {
      const updates = rows.map((r, idx) => (r.position !== idx ? sb.from(k).update({ position: idx }).eq('id', r.id) : null)).filter(Boolean);
      const results = await Promise.all(updates);
      const failed = results.find((r) => r.error);
      if (failed) throw failed.error;
      rows.forEach((r, idx) => { r.position = idx; });
      toast('Ordem atualizada.');
    } catch (err) {
      toast(errMsg(err), true);
      showCollection(k);
    }
  }

  async function deleteItem(k, row) {
    const C = COLLECTIONS[k];
    const tip = C.deleteWarning || (k === 'contributions' || k === 'reading_items' ? '' : 'Dica: para só esconder, edite e desligue a chave no fim do formulário.');
    if (!confirm(`Excluir “${C.title(row) || C.single}”? Isso não pode ser desfeito.${tip ? `\n\n${tip}` : ''}`)) return;
    const { error } = await sb.from(k).delete().eq('id', row.id);
    if (error) { toast(errMsg(error), true); return; }
    toast('Excluído.');
    showCollection(k);
  }

  function editItem(k, row) {
    const C = COLLECTIONS[k];
    const isNew = !row;
    const values = row || { active: true, size: 'third', ...(C.defaults ? C.defaults() : {}) };
    const hasPreview = !!PREVIEW[k];
    dialog.className = `a-dialog${hasPreview ? '' : ' a-dialog--medium'}`;
    dialog.innerHTML = `
      <div class="a-dialog__head">
        <h2 id="editor-title">${isNew ? `Adicionar ${esc(C.single)}` : `Editar ${esc(C.single)}`}</h2>
        <button class="a-icon" type="button" data-close aria-label="Fechar">${icon('a-close')}</button>
      </div>
      <div class="a-dialog__body${hasPreview ? '' : ' a-dialog__body--single'}">
        <form class="a-form">
          ${C.fields.map((f) => fieldHTML(f, values[f.k], C.folder)).join('')}
          <div class="a-form__foot">
            <button class="btn btn--gray" type="button" data-close>Cancelar</button>
            <button class="btn btn--white" type="submit">Salvar</button>
          </div>
        </form>
        ${hasPreview ? `<aside class="a-dialog__aside">
          <p class="a-where__title">Prévia: como fica no site</p>
          <div class="a-preview" data-preview><div class="a-preview__stage" data-stage></div></div>
          <p class="a-hint">A prévia muda enquanto você digita.</p>
          ${WHERE[k] ? `<p class="a-where__text a-dialog__where"><strong>Onde fica:</strong> ${esc(WHERE[k].text)}</p>` : ''}
        </aside>` : ''}
      </div>`;
    const form = dialog.querySelector('form');
    bindFormHelpers(form);
    const refresh = () => updatePreview(k, form, C.fields);
    form.addEventListener('input', refresh);
    form.addEventListener('change', refresh);
    dialog.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => dialog.close()));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Salvando…';
      try {
        const vals = readForm(form, C.fields);
        const badMoney = C.fields.find((f) => f.type === 'money' && f.required && !(vals[f.k] > 0));
        if (badMoney) { toast('Informe um valor maior que zero.', true); return; }
        let res;
        if (isNew && C.sortable === false) {
          res = await sb.from(k).insert(vals).select().single();
        } else if (isNew) {
          const maxPos = state.rows.reduce((m, r) => Math.max(m, r.position ?? 0), -1);
          res = await sb.from(k).insert({ ...vals, position: maxPos + 1 });
        } else {
          res = await sb.from(k).update(vals).eq('id', row.id);
        }
        if (res.error) throw res.error;
        showCollection(k);
        dialog.close();
        if (k === 'members' && isNew && vals.status !== 'pendente') toast('Membro salvo. A pessoa já pode entrar na Área do Membro com este e-mail.');
        else if (k === 'members' && row?.status === 'pendente' && vals.status === 'aprovado') toast('Cadastro aprovado. A pessoa recebe um e-mail avisando.');
        else toast(k in WHERE ? 'Salvo! Já está no site.' : 'Salvo!');
      } catch (err) {
        toast(errMsg(err), true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Salvar';
      }
    });
    dialog.showModal();
    refresh();
    form.querySelector('input:not([type="hidden"]):not([type="file"]), textarea')?.focus();
  }

  /* ---------- administradores ---------- */
  async function showAdmins() {
    const main = mainEl();
    const me = (state.session?.user?.email || '').toLowerCase();
    main.innerHTML = `
      ${headHTML('Administradores', 'Quem pode entrar neste painel e editar o site.')}
      <form class="a-card a-form" data-add-admin>
        <label class="a-field a-field--half"><span>E-mail da pessoa</span><input type="email" name="email" placeholder="nome@exemplo.com" required></label>
        <div class="a-field a-field--half" style="align-content:end"><button class="btn btn--white" type="submit" style="height:44px">${icon('a-plus')}Adicionar administrador</button></div>
        <p class="a-hint a-full">Depois de adicionar, a pessoa abre este painel, digita esse e-mail e entra com o código de 6 números que chega por e-mail.</p>
      </form>
      <div class="a-list" data-list style="margin-top:20px"><p class="a-loading">Carregando…</p></div>`;

    const form = main.querySelector('[data-add-admin]');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const email = form.elements.email.value.trim().toLowerCase();
      const { error } = await sb.from('admins').insert({ email });
      if (error) { toast(errMsg(error), true); return; }
      toast('Administrador adicionado.');
      showAdmins();
    });

    const { data, error } = await sb.from('admins').select('*').order('created_at', { ascending: true });
    const list = main.querySelector('[data-list]');
    if (error) { list.innerHTML = `<p class="a-error">${esc(errMsg(error))}</p>`; return; }
    list.innerHTML = (data || []).map((a) => `
      <div class="a-item" style="grid-template-columns:1fr auto">
        <div class="a-item__text"><strong>${esc(a.email)}</strong><span>${a.email === me ? 'Você' : `Adicionado em ${new Date(a.created_at).toLocaleDateString('pt-BR')}`}</span></div>
        <div class="a-item__actions">${a.email === me ? '' : `<button class="a-icon a-icon--danger" type="button" data-email="${esc(a.email)}" aria-label="Remover">${icon('a-trash')}</button>`}</div>
      </div>`).join('');
    list.querySelectorAll('[data-email]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm(`Remover ${b.dataset.email} dos administradores?`)) return;
      const { error: err } = await sb.from('admins').delete().eq('email', b.dataset.email);
      if (err) { toast(errMsg(err), true); return; }
      toast('Removido.');
      showAdmins();
    }));
  }

  /* =======================================================
     INÍCIO
     ======================================================= */
  async function boot() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { showAuth('email'); return; }
    state.session = session;
    const { data: isAdmin, error } = await sb.rpc('is_admin');
    if (error || !isAdmin) { showNoAccess(session.user.email); return; }
    try {
      await loadSettings();
    } catch (err) {
      toast(errMsg(err), true);
    }
    showApp();
  }

  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') {
      state.session = null;
      showAuth('email');
    } else if (event === 'TOKEN_REFRESHED' && session) {
      state.session = session;
    }
  });

  boot();
})();
