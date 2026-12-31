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
    { k: 'grs', kind: 'grs', label: 'GRs no mapa' },
    { sep: true },
    { k: 'ingressos', kind: 'tickets', label: 'Eventos e ingressos' },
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
    // /admin/#portaria abre direto o leitor de ingressos (para salvar na tela inicial do celular de quem fica na porta)
    if (fromHash === 'portaria') { tk.start = 'portaria'; openTab('ingressos'); return; }
    openTab(TABS.some((t) => t.k === fromHash) ? fromHash : 'geral');
  }

  function openTab(k) {
    if (state.leaveGuard && !state.leaveGuard()) return;
    state.leaveGuard = null;
    closeGR();
    closeTk();
    state.tab = k;
    window.scrollTo({ top: 0 });
    if (location.hash.slice(1) !== k) { try { history.replaceState(null, '', `#${k}`); } catch { /* ignora */ } }
    root.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-current', b.dataset.tab === k ? 'page' : 'false'));
    const tab = TABS.find((t) => t.k === k);
    if (tab.kind === 'settings') showSettings(k);
    else if (tab.kind === 'collection') showCollection(k);
    else if (tab.kind === 'plans') showPlans();
    else if (tab.kind === 'grs') showGRs();
    else if (tab.kind === 'tickets') showTickets();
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

  /* =======================================================
     GRs NO MAPA (página /grs)
     Cada GR é uma casa: tipo (Casais, Solteiros, Jovens…), líder, dia, horário e o ponto no mapa.
     O líder é ligado pelo e-mail e preenche o endereço na Área do Membro, em "Meu GR";
     o admin também pode preencher tudo por aqui. Tudo passa pelas funções admin_gr_* do banco.
     ======================================================= */
  const GRF = window.CHAMA_GR_FORM;
  const GR_CORES = ['#f43f5e', '#f97316', '#f59e0b', '#84cc16', '#22c55e', '#14b8a6', '#06b6d4', '#3b82f6', '#6366f1', '#a855f7', '#ec4899', '#ffffff'];
  let grData = { types: [], grs: [] };
  let grFilter = '';   // tipo escolhido na lista ('' = todos)
  let grOpen = null;   // formulário aberto (tem um mapa dentro)
  function closeGR() { if (grOpen) { grOpen.fim(); grOpen = null; } }
  const grColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c.toLowerCase() : '#ffffff');
  const grType = (id) => grData.types.find((t) => t.id === id) || { name: 'Sem tipo', color: '#ffffff' };
  const grHour = (t) => { const m = /^(\d{2}):(\d{2})$/.exec(t || ''); return m ? `${+m[1]}h${m[2] === '00' ? '' : m[2]}` : ''; };
  const grWhen = (g) => [g.weekday != null ? DIAS[g.weekday] : '', grHour(g.meet_time)].filter(Boolean).join(', ');
  const grDot = (c) => `<span class="gr-dot" style="--c:${grColor(c)}"></span>`;
  const grOnMap = (g) => g.active && g.lat != null && grType(g.type_id).active !== false;
  // "8 pessoas (6 membros, 2 visitantes)": quem o líder colocou no GR, na Área do Membro
  const grPlural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const grPeople = (g) => {
    const ps = g.people || [];
    if (!ps.length) return '';
    const mem = ps.filter((x) => x.kind === 'membro').length;
    return `${grPlural(ps.length, 'pessoa', 'pessoas')} (${grPlural(mem, 'membro', 'membros')}, ${grPlural(ps.length - mem, 'visitante', 'visitantes')})`;
  };

  async function loadGRs() {
    const { data, error } = await sb.rpc('admin_grs_list');
    if (error) throw error;
    if (!data?.ok) throw new Error('Seu usuário não tem permissão para isso.');
    grData = { types: data.types || [], grs: data.grs || [] };
  }

  async function showGRs() {
    closeGR();
    const main = mainEl();
    main.innerHTML = `
      ${headHTML('GRs no mapa', 'Os GRs que aparecem no mapa do site (chamachurch.com.br/grs). Cadastre o GR com o e-mail do líder: ele entra na Área do Membro, em “Meu GR”, e coloca o endereço. Você também pode preencher tudo por aqui.', `<div class="a-head__btns"><a class="btn btn--gray" href="../grs/" target="_blank" rel="noopener">${icon('a-ext')}Ver o mapa</a><button class="btn btn--gray" type="button" data-gr-types>Tipos e cores</button><button class="btn btn--white" type="button" data-gr-new>${icon('a-plus')}Novo GR</button></div>`)}
      <div class="gr-tipos a-grfilter" data-gr-filter></div>
      <div class="a-list a-list--gr" data-list><p class="a-loading">Carregando…</p></div>`;
    main.querySelector('[data-gr-new]').addEventListener('click', () => showGREditor(null));
    main.querySelector('[data-gr-types]').addEventListener('click', showGRTypes);
    const list = main.querySelector('[data-list]');
    const filter = main.querySelector('[data-gr-filter]');
    try {
      await loadGRs();
    } catch (err) {
      list.innerHTML = `<div class="a-empty">${esc(errMsg(err))}</div>`;
      return;
    }
    if (state.tab !== 'grs' || !list.isConnected) return;
    if (grFilter && !grData.types.some((t) => t.id === grFilter)) grFilter = '';

    function draw() {
      const count = (id) => grData.grs.filter((g) => !id || g.type_id === id).length;
      filter.innerHTML = `<button type="button" data-f="" aria-pressed="${grFilter === ''}">Todos · ${count('')}</button>`
        + grData.types.map((t) => `<button type="button" data-f="${esc(t.id)}" aria-pressed="${grFilter === t.id}">${grDot(t.color)}${esc(t.name)} · ${count(t.id)}</button>`).join('');
      const rows = grData.grs.filter((g) => !grFilter || g.type_id === grFilter);
      if (!rows.length) {
        list.innerHTML = `<div class="a-empty">${grData.grs.length ? 'Nenhum GR desse tipo ainda.' : 'Nenhum GR cadastrado ainda. Clique em “Novo GR” para cadastrar o primeiro.'}</div>`;
        return;
      }
      list.innerHTML = rows.map((g) => {
        const t = grType(g.type_id);
        const badges = [
          !g.active ? '<span class="a-badge">Escondido do mapa</span>' : '',
          g.active && t.active === false ? '<span class="a-badge">O tipo está escondido</span>' : '',
          g.lat == null ? '<span class="a-badge a-badge--wait">Falta o ponto no mapa</span>' : '',
          !g.leader_email ? '<span class="a-badge">Sem e-mail do líder</span>' : '',
          g.leader_status === 'pendente' ? '<span class="a-badge a-badge--wait">Líder aguardando aprovação em Membros</span>' : '',
          g.leader_status === 'desligado' ? '<span class="a-badge a-badge--wait">Líder com o acesso desligado em Membros</span>' : '',
        ].join('');
        const info = [[g.neighborhood, g.zone, grWhen(g)].filter(Boolean).join(' · ') || 'Sem endereço ainda', grPeople(g)].filter(Boolean).join(' · ');
        return `
        <div class="a-item${g.active ? '' : ' is-off'}">
          <div class="a-thumb a-thumb--gr">${grDot(t.color)}<span>${esc(t.name)}</span></div>
          <div class="a-item__text">
            <strong>${esc(g.leader_name)}${g.name ? ` · ${esc(g.name)}` : ''}</strong>
            <span><em class="a-grtipo">${esc(t.name)} · </em>${esc(info)}${g.leader_email ? ` · ${esc(g.leader_email)}` : ''}</span>
            ${badges ? `<div class="a-badges">${badges}</div>` : ''}
          </div>
          <div class="a-item__actions">
            ${grOnMap(g) ? `<a class="btn btn--gray btn--sm" href="../grs/#${esc(g.id)}" target="_blank" rel="noopener">Ver no mapa</a>` : ''}
            <button class="btn btn--gray btn--sm" type="button" data-act="edit" data-id="${esc(g.id)}">Editar</button>
            <button class="a-icon a-icon--danger" type="button" data-act="del" data-id="${esc(g.id)}" aria-label="Excluir">${icon('a-trash')}</button>
          </div>
        </div>`;
      }).join('');
    }
    draw();
    filter.addEventListener('click', (e) => {
      const b = e.target.closest('[data-f]');
      if (!b) return;
      grFilter = b.dataset.f;
      draw();
    });
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const g = grData.grs.find((x) => x.id === b.dataset.id);
      if (!g) return;
      if (b.dataset.act === 'edit') { showGREditor(g.id); return; }
      if (!confirm(`Excluir o GR de ${g.leader_name}?\n\nEle sai do mapa e o endereço cadastrado é apagado. Isso não pode ser desfeito.\n\nDica: para só esconder, edite e desligue “Mostrar no mapa”.`)) return;
      const { error } = await sb.from('grs').delete().eq('id', g.id);
      if (error) { toast(errMsg(error), true); return; }
      toast('GR excluído.');
      showGRs();
    });
  }

  function showGREditor(id) {
    closeGR();
    const main = mainEl();
    const g = id ? grData.grs.find((x) => x.id === id) : null;
    if (id && !g) { showGRs(); return; }
    const types = grData.types;
    if (!types.length) { toast('Crie primeiro um tipo de GR em “Tipos e cores”.', true); showGRTypes(); return; }
    let typeId = g?.type_id || (types.some((t) => t.id === grFilter) ? grFilter : types[0].id);
    const email0 = g?.leader_email || '';
    main.innerHTML = `
      <button type="button" class="a-back" data-back>${icon('a-left')}GRs no mapa</button>
      ${headHTML(g ? 'Editar GR' : 'Novo GR', 'Escolha o tipo e coloque o e-mail do líder. O endereço pode ser preenchido aqui ou pelo próprio líder, na Área do Membro.')}
      <form class="a-planed" novalidate>
        <section class="a-card a-gred">
          <div class="a-field"><span id="gr-tipo">Tipo de GR</span>
            <div class="gr-tipos" role="group" aria-labelledby="gr-tipo" data-gr-type>
              ${types.map((t) => `<button type="button" data-t="${esc(t.id)}" aria-pressed="${t.id === typeId}">${grDot(t.color)}${esc(t.name)}</button>`).join('')}
            </div>
          </div>
          <label class="a-field"><span>E-mail do líder</span>
            <input type="email" name="leader_email" maxlength="254" value="${esc(email0)}" placeholder="lider@email.com" autocomplete="off">
            <small class="a-hint">É com este e-mail que o líder entra na Área do Membro e cadastra o endereço em “Meu GR”. Se ele ainda não for membro, o cadastro dele é criado já aprovado.</small>
          </label>
          <label class="a-toggle"><input type="checkbox" name="notify" ${g ? '' : 'checked'}><span class="a-toggle__track"></span>Avisar o líder por e-mail, com o link para cadastrar o endereço</label>
          <div data-gr-fields></div>
          <label class="a-toggle"><input type="checkbox" name="active" ${g?.active === false ? '' : 'checked'}><span class="a-toggle__track"></span>Mostrar no mapa</label>
        </section>
        ${g ? `<section class="a-card a-grpessoas">
          <div class="a-grpessoas__topo"><h3>Pessoas do GR</h3><span>${esc(grPeople(g))}</span></div>
          <p class="a-hint">Quem coloca e tira as pessoas é o líder, na Área do Membro, em “Meu GR”.</p>
          ${(g.people || []).length ? `<ul class="a-grpessoas__lista">${g.people.map((x) => `
            <li>
              <strong>${esc(x.name)}</strong>
              <span class="a-grpessoas__tipo${x.kind === 'membro' ? ' is-membro' : ''}">${x.kind === 'membro' ? 'Membro' : 'Visitante'}</span>
              <span class="a-grpessoas__info">${[x.phone ? esc(GRF.foneMasc(x.phone)) : '', esc(x.note)].filter(Boolean).join(' · ')}</span>
            </li>`).join('')}</ul>` : '<div class="a-empty">O líder ainda não colocou ninguém na lista.</div>'}
        </section>` : ''}
        <div class="a-planed__foot">
          <span class="a-hint" data-save-status></span>
          <button type="submit" class="btn btn--white">Salvar GR</button>
        </div>
      </form>`;
    const form = main.querySelector('form');
    let dirty = false;
    const markDirty = () => { dirty = true; form.querySelector('[data-save-status]').textContent = 'Alterações ainda não salvas.'; };
    state.leaveGuard = () => !dirty || confirm('Sair sem salvar as alterações deste GR?');
    const myForm = GRF.montar(main.querySelector('[data-gr-fields]'), g || {}, { cor: grColor(grType(typeId).color), aoMudar: markDirty, admin: true });
    grOpen = myForm;

    main.querySelector('[data-gr-type]').addEventListener('click', (e) => {
      const b = e.target.closest('[data-t]');
      if (!b) return;
      typeId = b.dataset.t;
      main.querySelectorAll('[data-t]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.t === typeId)));
      myForm.cor(grColor(grType(typeId).color));
      markDirty();
    });
    // e-mail novo: já deixa marcado o aviso para o líder
    form.elements.leader_email.addEventListener('input', () => {
      const v = form.elements.leader_email.value.trim().toLowerCase();
      if (v && v !== email0) form.elements.notify.checked = true;
      if (!v) form.elements.notify.checked = false;
      markDirty();
    });
    form.elements.notify.addEventListener('change', markDirty);
    form.elements.active.addEventListener('change', markDirty);
    main.querySelector('[data-back]').addEventListener('click', () => {
      if (state.leaveGuard && !state.leaveGuard()) return;
      state.leaveGuard = null;
      showGRs();
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const bad = myForm.conferir();
      if (bad) { toast(bad, true); return; }
      const email = form.elements.leader_email.value.trim().toLowerCase();
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast(GRF.ERROS.email, true); form.elements.leader_email.focus(); return; }
      const notify = form.elements.notify.checked && !!email;
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Salvando…';
      try {
        const payload = { id: g?.id || null, type_id: typeId, leader_email: email, active: form.elements.active.checked, ...myForm.ler() };
        const { data, error } = await sb.rpc('admin_gr_save', { p: payload, p_notify: notify });
        if (error) throw error;
        if (!data?.ok) throw new Error(GRF.ERROS[data?.error] || 'Não foi possível salvar o GR.');
        dirty = false;
        state.leaveGuard = null;
        const extra = [
          data.invite === 'enviado' ? 'O líder recebeu o e-mail com o link.' : '',
          data.invite === 'falhou' ? 'O e-mail para o líder não saiu: avise por WhatsApp.' : '',
          data.leader_status === 'pendente' ? 'Atenção: esse e-mail está aguardando aprovação em Membros.' : '',
          data.leader_status === 'desligado' ? 'Atenção: esse e-mail está com o acesso desligado em Membros.' : '',
        ].filter(Boolean).join(' ');
        toast(`GR salvo.${extra ? ` ${extra}` : ''}`, data.invite === 'falhou');
        showGRs();
      } catch (err) {
        toast(errMsg(err), true);
        btn.disabled = false;
        btn.textContent = 'Salvar GR';
      }
    });
  }

  /* ---------- tipos de GR: nome, cor e ordem das abas do mapa ---------- */
  async function showGRTypes(editId) {
    closeGR();
    const main = mainEl();
    main.innerHTML = `
      <button type="button" class="a-back" data-back>${icon('a-left')}GRs no mapa</button>
      ${headHTML('Tipos e cores', 'Cada tipo vira uma aba no mapa e uma cor de ponto. A ordem aqui é a ordem das abas.', `<button class="btn btn--white" type="button" data-type-new>${icon('a-plus')}Novo tipo</button>`)}
      <div data-type-form></div>
      <div class="a-list a-list--gr" data-list><p class="a-loading">Carregando…</p></div>`;
    main.querySelector('[data-back]').addEventListener('click', showGRs);
    const list = main.querySelector('[data-list]');
    const formBox = main.querySelector('[data-type-form]');
    try {
      await loadGRs();
    } catch (err) {
      list.innerHTML = `<div class="a-empty">${esc(errMsg(err))}</div>`;
      return;
    }
    if (state.tab !== 'grs' || !list.isConnected) return;
    const rows = grData.types;

    function openForm(t) {
      let color = grColor(t?.color || GR_CORES.find((c) => !rows.some((r) => grColor(r.color) === c)) || GR_CORES[0]);
      formBox.innerHTML = `
        <form class="a-card a-gred a-typeform" novalidate>
          <label class="a-field"><span>Nome do tipo</span><input type="text" name="name" maxlength="40" value="${esc(t?.name || '')}" placeholder="Ex.: Mulheres" autocomplete="off"></label>
          <div class="a-field"><span id="gr-cor">Cor no mapa</span>
            <div class="a-cores" role="group" aria-labelledby="gr-cor">
              ${[...new Set([...GR_CORES, color])].map((c) => `<button type="button" data-c="${c}" style="--c:${c}" aria-pressed="${c === color}" aria-label="Cor ${c}"></button>`).join('')}
            </div>
          </div>
          <label class="a-toggle"><input type="checkbox" name="active" ${t?.active === false ? '' : 'checked'}><span class="a-toggle__track"></span>Mostrar no mapa</label>
          <div class="a-form__foot"><button type="button" class="btn btn--gray" data-cancel>Cancelar</button><button type="submit" class="btn btn--white">${t ? 'Salvar tipo' : 'Criar tipo'}</button></div>
        </form>`;
      const form = formBox.querySelector('form');
      form.querySelector('.a-cores').addEventListener('click', (e) => {
        const b = e.target.closest('[data-c]');
        if (!b) return;
        color = b.dataset.c;
        form.querySelectorAll('[data-c]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.c === color)));
      });
      form.querySelector('[data-cancel]').addEventListener('click', () => { formBox.innerHTML = ''; });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = form.elements.name.value.trim();
        if (!name) { toast('Dê um nome ao tipo.', true); form.elements.name.focus(); return; }
        const btn = form.querySelector('[type="submit"]');
        btn.disabled = true;
        try {
          const { data, error } = await sb.rpc('admin_gr_type_save', { p: { id: t?.id || null, name, color, active: form.elements.active.checked } });
          if (error) throw error;
          if (!data?.ok) throw new Error(data?.error === 'nome' ? 'Dê um nome ao tipo.' : data?.error === 'cor' ? 'Escolha uma cor.' : 'Não foi possível salvar o tipo.');
          toast(t ? 'Tipo salvo.' : 'Tipo criado.');
          showGRTypes();
        } catch (err) {
          toast(errMsg(err), true);
          btn.disabled = false;
        }
      });
      form.elements.name.focus();
      form.scrollIntoView({ block: 'nearest' });
    }

    list.innerHTML = rows.length ? rows.map((t, i) => `
      <div class="a-item${t.active ? '' : ' is-off'}">
        <div class="a-thumb a-thumb--gr a-thumb--cor">${grDot(t.color)}</div>
        <div class="a-item__text">
          <strong>${esc(t.name)}</strong>
          <span>${t.total} ${t.total === 1 ? 'GR' : 'GRs'}${t.active ? '' : ' · a aba e os GRs desse tipo não aparecem no mapa'}</span>
          ${t.active ? '' : '<div class="a-badges"><span class="a-badge">Escondido do mapa</span></div>'}
        </div>
        <div class="a-item__actions">
          <button class="a-icon" type="button" data-act="up" data-i="${i}" aria-label="Subir" ${i === 0 ? 'disabled' : ''}>${icon('a-up')}</button>
          <button class="a-icon" type="button" data-act="down" data-i="${i}" aria-label="Descer" ${i === rows.length - 1 ? 'disabled' : ''}>${icon('a-down')}</button>
          <button class="btn btn--gray btn--sm" type="button" data-act="edit" data-i="${i}">Editar</button>
          <button class="a-icon a-icon--danger" type="button" data-act="del" data-i="${i}" aria-label="Excluir">${icon('a-trash')}</button>
        </div>
      </div>`).join('') : '<div class="a-empty">Nenhum tipo ainda. Clique em “Novo tipo”.</div>';
    main.querySelector('[data-type-new]').addEventListener('click', () => openForm(null));
    if (editId) { const t = rows.find((x) => x.id === editId); if (t) openForm(t); }
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const i = +b.dataset.i;
      const t = rows[i];
      if (b.dataset.act === 'edit') { openForm(t); return; }
      if (b.dataset.act === 'del') {
        if (t.total > 0) { toast(`Há ${t.total} ${t.total === 1 ? 'GR' : 'GRs'} desse tipo. Mude o tipo deles antes, ou edite e desligue “Mostrar no mapa”.`, true); return; }
        if (!confirm(`Excluir o tipo “${t.name}”?`)) return;
        const { error } = await sb.from('gr_types').delete().eq('id', t.id);
        if (error) { toast(/foreign key/i.test(error.message || '') ? 'Há GRs desse tipo. Mude o tipo deles antes.' : errMsg(error), true); return; }
        toast('Tipo excluído.');
        showGRTypes();
        return;
      }
      const j = b.dataset.act === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= rows.length) return;
      [rows[i], rows[j]] = [rows[j], rows[i]];
      try {
        const ups = rows.map((r, idx) => (r.position !== idx ? sb.from('gr_types').update({ position: idx }).eq('id', r.id) : null)).filter(Boolean);
        const res = await Promise.all(ups);
        const bad = res.find((x) => x.error);
        if (bad) throw bad.error;
      } catch (err) { toast(errMsg(err), true); }
      showGRTypes();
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
     EVENTOS E INGRESSOS (página /eventos)
     Eventos com ingresso vendido pelo site, pago por Pix ou cartão de crédito (Mercado Pago). Aqui ficam: a lista dos eventos,
     o editor do evento e dos ingressos, os pedidos, a portaria (ler o QR code na entrada) e o pagamento.
     Tudo passa pelas funções admin_ticket_* do banco (supabase/eventos.sql). Excluir evento ou ingresso
     é direto na tabela: o banco recusa se já teve pedido.
     ======================================================= */
  const TK_CACHE = 'chama-admin-eventos';
  // events: lista dos eventos (fica guardada enquanto a aba do navegador estiver aberta, para a tela aparecer na hora)
  // details/orders: o que já foi aberto nesta visita · stop: desliga a câmera e os relógios da portaria
  const tk = { events: null, details: {}, orders: {}, gateway: null, stop: null, start: '', filter: { q: '', st: '' } };
  try { tk.events = JSON.parse(sessionStorage.getItem(TK_CACHE) || 'null'); } catch { /* sem cópia guardada */ }

  function closeTk() { if (tk.stop) { const f = tk.stop; tk.stop = null; f(); } }
  const tkOn = () => state.tab === 'ingressos';
  // link do grupo do WhatsApp do evento (só quem pagou recebe): o banco confere do mesmo jeito
  const TK_GROUP = /^https:\/\/(chat\.whatsapp\.com|wa\.me|whatsapp\.com|www\.whatsapp\.com|api\.whatsapp\.com)\/[A-Za-z0-9_.\/?=&%+~:@-]+$/;
  const TK_GROUP_MSG = 'O link do grupo precisa ser do WhatsApp, como https://chat.whatsapp.com/… Copie o link de convite direto do grupo.';
  const tkHash = (k) => { try { if (location.hash.slice(1) !== k) history.replaceState(null, '', `#${k}`); } catch { /* ignora */ } };
  async function tkRpc(name, args) {
    const { data, error } = await sb.rpc(name, args);
    if (error) throw error;
    if (data && data.ok === false && data.error === 'permissao') throw new Error('Seu usuário não tem permissão para isso.');
    return data;
  }
  async function tkLoadEvents() {
    const data = await tkRpc('admin_ticket_events');
    tk.events = data?.events || [];
    try { sessionStorage.setItem(TK_CACHE, JSON.stringify(tk.events)); } catch { /* sem lugar para guardar */ }
    return tk.events;
  }
  async function tkLoadOrders(evId) {
    const data = await tkRpc('admin_ticket_orders', { p_event: evId });
    tk.orders[evId] = data?.orders || [];
    return tk.orders[evId];
  }
  async function tkLoadGateway() {
    const data = await tkRpc('admin_ticket_gateway_get');
    tk.gateway = data;
    return data;
  }

  // código do ingresso do jeito que a pessoa vê: ABCD-EFGH-JKLM
  const tkCode = (c) => String(c || '').replace(/(.{4})(?=.)/g, '$1-');
  // o que o leitor leu (o endereço do ingresso) ou o que foi digitado -> só as letras e números do código
  const tkKey = (raw) => { const s = String(raw || ''); return ((s.match(/[?&]c=([A-Za-z0-9-]{6,30})/) || [])[1] || s).replace(/[^A-Za-z0-9]/g, '').toUpperCase(); };
  const tkFold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const tkSlug = (s) => tkFold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
  // Datas sempre na hora de Manaus, que não tem horário de verão: 4 horas atrás de Greenwich (-04:00),
  // não importa o fuso do computador de quem está no painel.
  const tkParts = (iso) => { const d = new Date(iso); return iso && !Number.isNaN(+d) ? new Date(+d - 4 * 3600e3) : null; };
  const tkToInput = (iso) => { const d = tkParts(iso); return d ? d.toISOString().slice(0, 16) : ''; };
  const tkFromInput = (v) => (/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v || '') ? `${v.slice(0, 16)}:00-04:00` : '');
  const tkDay = (iso) => { const d = tkParts(iso); return d ? `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}` : ''; };
  const tkHour = (iso) => { const d = tkParts(iso); return d ? `${pad(d.getUTCHours())}h${pad(d.getUTCMinutes())}` : ''; };
  const tkDate = (iso) => (tkParts(iso) ? `${tkDay(iso)} às ${tkHour(iso)}` : '');
  // hora de uma entrada: "19h02" se foi hoje, "12/03 às 19h02" se foi outro dia
  const tkClock = (iso) => (tkDay(iso) === tkDay(new Date().toISOString()) ? tkHour(iso) : `${tkDay(iso).slice(0, 5)} às ${tkHour(iso)}`);
  const tkWhen = (e) => e.when_text || tkDate(e.starts_at) || 'Sem data';
  const tkPhone = (p) => {
    let d = String(p || '').replace(/\D/g, '');
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}` : d;
  };
  // "50", "50,00", "1.250,00" ou "12.5" -> centavos. Devolve null se não for um valor.
  const tkPrice = (v) => {
    const s = String(v || '').replace(/r\$|\s/gi, '');
    let n;
    if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) n = parseFloat(s.replace(/\./g, '').replace(',', '.'));
    else if (/^\d+([.,]\d{1,2})?$/.test(s)) n = parseFloat(s.replace(',', '.'));
    else return null;
    const c = Math.round(n * 100);
    return c >= 0 && c <= 10000000 ? c : null;
  };
  const tkPriceInput = (cents) => (cents == null ? '' : (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const tkBadge = (e) => {
    if (!e.active) return '<span class="a-badge">Rascunho: não aparece na página</span>';
    if (e.sales === 'em_breve') return '<span class="a-badge a-badge--wait">Publicado · as vendas ainda não abriram</span>';
    if (e.sales === 'encerrado') return '<span class="a-badge">Publicado · vendas encerradas</span>';
    return '<span class="a-badge a-tk-badge--on">Publicado · vendas abertas</span>';
  };
  const tkFkError = (err) => /foreign key|violates|restrict|2350[13]|23001/i.test(`${err?.message || ''} ${err?.details || ''} ${err?.code || ''}`);
  const TK_STATUS = { pago: 'Pago', aguardando: 'Aguardando o pagamento', expirado: 'Expirado (não pagou)', cancelado: 'Cancelado' };
  // como o pedido foi (ou está sendo) pago
  const TK_BRAND = { master: 'Mastercard', visa: 'Visa', elo: 'Elo', amex: 'American Express', hipercard: 'Hipercard', diners: 'Diners', cabal: 'Cabal' };
  const tkForma = (o) => {
    if (o.gateway === 'gratis') return 'Gratuito';
    if (o.gateway === 'manual') return 'Confirmado à mão';
    // pedidos de antes da troca continuam aparecendo como PagBank
    const gw = `${o.gateway === 'pagbank' ? 'PagBank' : 'Mercado Pago'}${o.gateway_env === 'sandbox' ? ', teste' : ''}`;
    if (o.pay_method === 'cartao') return `Cartão de crédito${o.installments > 1 ? ` em ${o.installments}x` : o.installments === 1 ? ' à vista' : ''}${o.card_brand ? `, ${TK_BRAND[o.card_brand] || o.card_brand}` : ''} (${gw})`;
    return `Pix (${gw})`;
  };
  // taxa do cartão por conta de quem compra: o valor cobrado no cartão para a igreja receber o valor inteiro
  // (bp = a taxa do Mercado Pago em centésimos de 1%: 498 = 4,98%). A mesma conta é feita no banco.
  const tkCardTotal = (cents, bp) => (bp > 0 && bp < 10000 ? Math.round(cents * 10000 / (10000 - bp)) : cents);
  const tkPct = (bp) => ((+bp || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // "4,98", "4.98", "4,98%" ou "5" -> 498. Devolve null se não for uma taxa de 0,01% a 20%.
  const tkPctParse = (v) => {
    const s = String(v || '').replace(/[%\s]/g, '').replace(',', '.');
    if (!/^\d{1,2}(\.\d{1,2})?$/.test(s)) return null;
    const bp = Math.round(parseFloat(s) * 100);
    return bp >= 1 && bp <= 2000 ? bp : null;
  };
  // Juros das parcelas, como o Mercado Pago informou: [{ n, taxa }] (taxa = % somado para quem compra; 0 = sem acréscimo).
  // base: o valor cobrado no cartão num ingresso de R$ 100, em centavos. max: até quantas parcelas o site oferece.
  function tkRatesHTML(rates, at, max, base) {
    const list = (Array.isArray(rates) ? rates : []).filter((r) => r && r.n >= 1 && r.n <= 12);
    const foot = at ? `<small class="a-hint">Conferido com o Mercado Pago em ${esc(tkDate(at))}.</small>` : '';
    if (!list.some((r) => r.n >= 2)) {
      return '<p class="a-tk-line"><span class="a-tk-no">Ainda não conferido.</span> Clique em “Conferir agora” para o site perguntar ao Mercado Pago como a conta da igreja está parcelando.</p>';
    }
    if (max < 2) return `<p class="a-tk-line">O site está aceitando cartão só à vista, então não há juros de parcelamento.</p>${foot}`;
    const used = list.filter((r) => r.n >= 2 && r.n <= max);
    const free = used.filter((r) => +r.taxa === 0).map((r) => r.n);
    const paid = used.filter((r) => +r.taxa > 0);
    const ex = (r) => { const tot = Math.round(base * (100 + +r.taxa) / 100); return `${r.n}x de ${money(Math.round(tot / r.n))} (total ${money(tot)})`; };
    const pick = [...new Set([paid[0], paid[Math.floor((paid.length - 1) / 2)], paid[paid.length - 1]].filter(Boolean))];
    const sample = pick.length ? ` Exemplo com um ingresso de R$\u00a0100,00${base !== 10000 ? ` (${money(base)} no cartão, com a taxa)` : ''}: ${pick.map(ex).join(' · ')}.` : '';
    const run = free.length && free.every((v, i) => v === i + 2);   // sem acréscimo de 2x até Fx, sem buraco
    let text;
    if (!free.length) text = `<span class="a-tk-yes">Hoje: quem compra.</span> O Mercado Pago soma os juros para a pessoa, e ela vê o valor de cada parcela antes de pagar. A igreja não paga nada a mais por parcelar.${sample}`;
    else if (!paid.length) text = `<span class="a-tk-yes">Hoje: a igreja.</span> Quem compra parcela em até ${max}x sem acréscimo, e o custo do parcelamento sai do valor que a igreja recebe.`;
    else text = `<span class="a-tk-yes">Hoje: a igreja ${run ? `até ${free[free.length - 1]}x` : `em ${free.map((v) => `${v}x`).join(', ')}`}.</span> Nessas parcelas quem compra não paga acréscimo, e o custo sai do valor que a igreja recebe. Nas outras, os juros são de quem compra.${sample}`;
    return `<p class="a-tk-line">${text}</p>${foot}`;
  }
  const TK_MP_COSTS = 'https://www.mercadopago.com.br/costs-section';
  const TK_CARD_NO = {
    bad_filled_card_data: 'dados do cartão digitados errado', invalid_card_token: 'dados do cartão digitados errado',
    rejected_by_issuer: 'o banco do cartão não autorizou', required_call_for_authorize: 'o banco do cartão pede que a pessoa autorize a compra',
    insufficient_amount: 'cartão sem limite', card_insufficient_amount: 'cartão sem limite', amount_limit_exceeded: 'cartão sem limite',
    high_risk: 'não passou na análise de segurança do Mercado Pago', max_attempts_exceeded: 'muitas tentativas com o mesmo cartão',
    card_disabled: 'cartão bloqueado', invalid_installments: 'o cartão não aceita esse número de parcelas', processing_error: 'erro ao processar no Mercado Pago',
  };
  const tkBackBtn = (label) => `<button type="button" class="a-back" data-back>${icon('a-left')}${esc(label)}</button>`;

  async function tkDeleteEvent(e) {
    if (!confirm(`Excluir o evento “${e.title}”?\n\nOs ingressos cadastrados nele também são apagados. Isso não pode ser desfeito.\n\nDica: para só tirar do ar, edite e desligue “Publicado”.`)) return false;
    const { error } = await sb.from('ticket_events').delete().eq('id', e.id);
    if (error) {
      toast(tkFkError(error) ? 'Este evento já teve pedidos, então não pode ser excluído. Para tirar do ar, edite e desligue “Publicado”.' : errMsg(error), true);
      return false;
    }
    delete tk.details[e.id];
    if (tk.events) tk.events = tk.events.filter((x) => x.id !== e.id);
    toast('Evento excluído.');
    return true;
  }

  // aviso no topo da lista: pagamento ainda não ligado
  async function tkGatewayNote(box) {
    const paint = (g) => {
      if (!g || !box.isConnected) return;
      box.innerHTML = g.linked
        ? ''
        : '<div class="a-tk-note a-tk-note--warn"><p><strong>O pagamento ainda não está ligado.</strong> Falta ligar o site ao Mercado Pago. Sem isso, o Pix não é gerado e ninguém consegue pagar.</p><button type="button" class="btn btn--white btn--sm" data-tk-pay>Abrir Pagamento</button></div>';
      box.querySelector('[data-tk-pay]')?.addEventListener('click', () => showTkPay());
    };
    paint(tk.gateway);
    try { paint(await tkLoadGateway()); } catch { /* o aviso é só uma ajuda */ }
  }

  /* ---------- lista dos eventos ---------- */
  async function showTickets() {
    closeTk();
    if (tk.start === 'portaria') { tk.start = ''; showTkDoor(null); return; }
    tkHash('ingressos');
    // o menu é comprido: garante que o botão desta aba esteja à vista (no celular o menu rola de lado)
    const showTab = () => { try { root.querySelector('[data-tab="ingressos"]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch { /* ignora */ } };
    showTab();
    document.fonts?.ready?.then(() => { if (tkOn()) showTab(); });   // a letra do site chega depois e muda as larguras
    const main = mainEl();
    main.innerHTML = `
      ${headHTML('Eventos e ingressos', 'Eventos com ingresso vendido pelo site (chamachurch.com.br/eventos), pago por Pix ou cartão de crédito. Crie o evento e os ingressos, acompanhe os pedidos e, no dia, use a Portaria para ler o QR code de quem chega.', `<div class="a-head__btns"><a class="btn btn--gray" href="../eventos/" target="_blank" rel="noopener">${icon('a-ext')}Ver a página</a><button class="btn btn--gray" type="button" data-tk-pay>Pagamento (Mercado Pago)</button><button class="btn btn--gray" type="button" data-tk-door>Portaria</button><button class="btn btn--white" type="button" data-tk-new>${icon('a-plus')}Novo evento</button></div>`)}
      <div data-tk-note></div>
      <div class="a-list a-tk-list" data-list><p class="a-loading">Carregando…</p></div>`;
    const list = main.querySelector('[data-list]');
    main.querySelector('[data-tk-new]').addEventListener('click', () => showTkEditor(null));
    main.querySelector('[data-tk-pay]').addEventListener('click', () => showTkPay());
    main.querySelector('[data-tk-door]').addEventListener('click', () => showTkDoor(null));

    const draw = () => {
      const rows = tk.events || [];
      if (!rows.length) {
        list.innerHTML = '<div class="a-empty">Nenhum evento ainda. Clique em “Novo evento” para criar o primeiro.</div>';
        return;
      }
      list.innerHTML = rows.map((e) => `
        <div class="a-item a-tk-ev">
          <div class="a-thumb">${e.cover_url ? `<img src="${esc(e.cover_url)}" alt=""${photoStyle(e.cover_url)}>` : 'Sem capa'}</div>
          <div class="a-item__text">
            <strong>${esc(e.title)}</strong>
            <span>${esc([tkWhen(e), e.venue].filter(Boolean).join(' · '))}</span>
            <div class="a-badges">${tkBadge(e)}${e.types ? '' : '<span class="a-badge a-badge--wait">Sem ingressos cadastrados</span>'}</div>
            <div class="a-tk-nums">
              <span><b>${e.sold}</b> ${e.sold === 1 ? 'ingresso vendido' : 'ingressos vendidos'}</span>
              <span><b>${e.checked_in}</b> ${e.checked_in === 1 ? 'entrada' : 'entradas'}</span>
              <span><b>${esc(money(e.revenue_cents))}</b> arrecadado</span>
              ${e.pending ? `<span><b>${e.pending}</b> ${e.pending === 1 ? 'pedido aguardando o pagamento' : 'pedidos aguardando o pagamento'}</span>` : ''}
            </div>
          </div>
          <div class="a-item__actions">
            <button class="btn btn--gray btn--sm" type="button" data-act="edit" data-id="${esc(e.id)}">Editar</button>
            <button class="btn btn--gray btn--sm" type="button" data-act="orders" data-id="${esc(e.id)}">Pedidos</button>
            <button class="btn btn--gray btn--sm" type="button" data-act="door" data-id="${esc(e.id)}">Portaria</button>
            <a class="btn btn--gray btn--sm" href="../eventos/?e=${esc(encodeURIComponent(e.slug))}" target="_blank" rel="noopener">${e.active ? 'Ver página' : 'Ver prévia'}</a>
          </div>
        </div>`).join('');
    };
    list.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-act]');
      if (!b) return;
      const e = (tk.events || []).find((x) => x.id === b.dataset.id);
      if (!e) return;
      if (b.dataset.act === 'edit') showTkEditor(e.id);
      else if (b.dataset.act === 'orders') showTkOrders(e.id);
      else if (b.dataset.act === 'door') showTkDoor(e.id);
    });
    if (tk.events) draw();
    tkGatewayNote(main.querySelector('[data-tk-note]'));
    try {
      await tkLoadEvents();
    } catch (err) {
      if (!list.isConnected) return;
      if (tk.events) toast(errMsg(err), true);
      else list.innerHTML = `<div class="a-empty">${esc(errMsg(err))}</div>`;
      return;
    }
    if (!tkOn() || !list.isConnected) return;
    draw();
  }

  /* ---------- editor do evento e dos ingressos ---------- */
  function tkTypeHTML(t = {}) {
    const isNew = !t.id;
    const stats = isNew ? 'Novo: ainda não foi salvo' : `${t.sold || 0} ${t.sold === 1 ? 'vendido' : 'vendidos'}${t.reserved ? ` · ${t.reserved} ${t.reserved === 1 ? 'reservado' : 'reservados'} (aguardando o pagamento)` : ''}`;
    return `
      <div class="a-tk-type" data-type data-id="${esc(t.id || '')}" data-used="${t.used ? '1' : ''}">
        <div class="a-tk-type__top">
          <span class="a-day__n" data-type-n>Ingresso</span>
          <span class="a-tk-type__stats">${esc(stats)}</span>
          <span class="a-tk-type__btns">
            <button type="button" class="a-icon" data-type-act="up" aria-label="Subir ingresso">${icon('a-up')}</button>
            <button type="button" class="a-icon" data-type-act="down" aria-label="Descer ingresso">${icon('a-down')}</button>
            <button type="button" class="a-icon a-icon--danger" data-type-act="del" aria-label="Tirar ingresso">${icon('a-trash')}</button>
          </span>
        </div>
        <div class="a-tk-type__grid">
          <label class="a-field a-tk-type__name"><span>Nome do ingresso</span><input type="text" data-f="name" maxlength="80" value="${esc(t.name || '')}" placeholder="Ex.: Entrada liberada" autocomplete="off"></label>
          <label class="a-field"><span>Preço (R$)</span><input type="text" inputmode="decimal" data-f="price" value="${esc(tkPriceInput(isNew ? null : t.price_cents))}" placeholder="50,00" autocomplete="off"><small class="a-hint">0 = gratuito</small></label>
          <label class="a-field"><span>Quantidade à venda</span><input type="text" inputmode="numeric" data-f="quantity" value="${t.quantity == null ? '' : esc(t.quantity)}" placeholder="Ex.: 200" autocomplete="off"><small class="a-hint">Quantos existem para vender. Vazio = sem limite.</small></label>
          <label class="a-field"><span>Máximo por pedido</span><input type="text" inputmode="numeric" data-f="max" value="${esc(t.max_per_order || 10)}" autocomplete="off"><small class="a-hint">Quantos uma pessoa compra de uma vez (de 1 a 50).</small></label>
          <label class="a-field a-tk-type__desc"><span>Descrição (opcional)</span><input type="text" data-f="description" maxlength="300" value="${esc(t.description || '')}" placeholder="Ex.: Acesso às três noites, lugar livre" autocomplete="off"></label>
          <label class="a-toggle a-tk-type__on"><input type="checkbox" data-f="active" ${t.active === false ? '' : 'checked'}><span class="a-toggle__track"></span>À venda</label>
        </div>
        <p class="a-error a-tk-err" data-type-err hidden></p>
      </div>`;
  }

  async function showTkEditor(id) {
    closeTk();
    tkHash('ingressos');
    const main = mainEl();
    let dirty = false;
    let shown = null;      // o que está na tela (para não redesenhar à toa quando chega a versão nova do banco)
    let removed = [];      // ingressos já salvos que foram tirados da lista: são apagados ao salvar
    const back = () => {
      if (state.leaveGuard && !state.leaveGuard()) return;
      state.leaveGuard = null;
      showTickets();
    };

    function render(data) {
      shown = JSON.stringify(data);
      const ev = data.event;
      removed = [];
      dirty = false;
      main.innerHTML = `
        ${tkBackBtn('Eventos e ingressos')}
        ${headHTML(id ? 'Editar evento' : 'Novo evento', 'Preencha os dados do evento e crie os ingressos, cada um com o nome e o preço que você quiser. No fim, clique em “Salvar evento”.', id ? `<div class="a-head__btns"><a class="btn btn--gray" href="../eventos/?e=${esc(encodeURIComponent(ev.slug))}" target="_blank" rel="noopener">${icon('a-ext')}${ev.active ? 'Ver página' : 'Ver prévia'}</a><button class="btn btn--gray" type="button" data-go="orders">Pedidos</button><button class="btn btn--gray" type="button" data-go="door">Portaria</button></div>` : '')}
        <form class="a-planed" novalidate>
          <section class="a-card a-form">
            <label class="a-field"><span>Nome do evento</span><input type="text" name="title" maxlength="120" value="${esc(ev.title)}" placeholder="Ex.: Conferência Despertar Profético" autocomplete="off"><small class="a-error a-tk-err" data-err="title" hidden></small></label>
            <label class="a-field"><span>Endereço da página (opcional)</span><input type="text" name="slug" maxlength="80" value="${esc(ev.slug)}" placeholder="Se ficar vazio, é feito a partir do nome" autocomplete="off" autocapitalize="none" spellcheck="false">
              <small class="a-hint">A página fica em: <strong data-slug-view></strong>${id ? ' · Se mudar depois de divulgar, o link antigo para de funcionar.' : ''}</small><small class="a-error a-tk-err" data-err="slug" hidden></small></label>
            <label class="a-field"><span>Frase curta</span><input type="text" name="summary" maxlength="200" value="${esc(ev.summary)}" placeholder="Ex.: Três noites de avivamento, palavra e adoração." autocomplete="off"><small class="a-hint">Aparece embaixo do nome do evento.</small></label>
            <label class="a-field"><span>Descrição</span><textarea name="description" maxlength="8000" rows="9" class="a-tk-desc" placeholder="Conte o que vai acontecer, quem vai ministrar, o que está incluído no ingresso…">${esc(ev.description)}</textarea><small class="a-hint">Deixe uma linha em branco entre os parágrafos.</small></label>
            ${fieldHTML({ k: 'cover_url', label: 'Capa do evento', type: 'image', folder: 'eventos', hint: 'Foto ou arte horizontal. Ideal: 1920 × 1080.', frames: [{ l: 'Capa na página do evento', r: 16 / 9 }] }, ev.cover_url || '')}
          </section>

          <section class="a-card a-form">
            <h2 class="a-tk-h2 a-full">Quando e onde</h2>
            <label class="a-field a-field--half a-tk-half"><span>Começa em</span><input class="a-input a-tk-date" type="datetime-local" name="starts_at" value="${esc(tkToInput(ev.starts_at))}"><small class="a-hint">Dia e hora de Manaus.</small></label>
            <label class="a-field a-field--half a-tk-half"><span>Termina em (opcional)</span><input class="a-input a-tk-date" type="datetime-local" name="ends_at" value="${esc(tkToInput(ev.ends_at))}"><small class="a-error a-tk-err" data-err="ends_at" hidden></small></label>
            <label class="a-field"><span>Data escrita do seu jeito (opcional)</span><input type="text" name="when_text" maxlength="120" value="${esc(ev.when_text)}" placeholder="Ex.: 12 a 14 de março, sempre às 19h30" autocomplete="off"><small class="a-hint">Se preencher, este texto aparece no lugar da data, na página, no e-mail e no ingresso.</small></label>
            <label class="a-field a-field--half a-tk-half"><span>Local</span><input type="text" name="venue" maxlength="120" value="${esc(ev.venue)}" placeholder="Ex.: Chama Cidade Nova" autocomplete="off"></label>
            <label class="a-field a-field--half a-tk-half"><span>Endereço</span><input type="text" name="address" maxlength="200" value="${esc(ev.address)}" placeholder="Rua, número, bairro" autocomplete="off"></label>
            <label class="a-field"><span>Link do mapa (opcional)</span><input type="text" name="maps_url" maxlength="600" value="${esc(ev.maps_url)}" placeholder="https://maps.app.goo.gl/…" autocomplete="off" inputmode="url"></label>
          </section>

          <section class="a-card a-form">
            <h2 class="a-tk-h2 a-full">Depois da compra</h2>
            <label class="a-field"><span>Link do grupo do WhatsApp (opcional)</span><input type="text" name="group_url" maxlength="300" value="${esc(ev.group_url || '')}" placeholder="https://chat.whatsapp.com/…" autocomplete="off" inputmode="url"><small class="a-hint">Só quem já pagou recebe este link: ele aparece na tela de pagamento confirmado, em “Meus ingressos” e no e-mail do ingresso. Não aparece na página pública do evento. Vazio: o evento fica sem grupo.</small><small class="a-error a-tk-err" data-err="group_url" hidden></small></label>
          </section>

          <section class="a-card a-form">
            <h2 class="a-tk-h2 a-full">Vendas</h2>
            <label class="a-field a-field--half a-tk-half"><span>Vender a partir de (opcional)</span><input class="a-input a-tk-date" type="datetime-local" name="sales_start" value="${esc(tkToInput(ev.sales_start))}"><small class="a-hint">Vazio: já pode vender assim que publicar.</small></label>
            <label class="a-field a-field--half a-tk-half"><span>Vender até (opcional)</span><input class="a-input a-tk-date" type="datetime-local" name="sales_end" value="${esc(tkToInput(ev.sales_end))}"><small class="a-hint">Vazio: vende até o evento acabar.</small><small class="a-error a-tk-err" data-err="sales_end" hidden></small></label>
            <div class="a-full"><label class="a-toggle"><input type="checkbox" name="active" ${ev.active ? 'checked' : ''}><span class="a-toggle__track"></span>Publicado: aparece em chamachurch.com.br/eventos</label>
              <p class="a-hint a-tk-gap">Desligado, o evento fica como rascunho: só você vê, pelo botão “Ver prévia”.</p></div>
          </section>

          <div class="a-days__head"><h2>Ingressos</h2><span class="a-hint" data-types-count></span></div>
          <div class="a-tk-types" data-types>${data.types.map(tkTypeHTML).join('')}</div>
          <button type="button" class="btn btn--gray a-tk-add" data-type-add>${icon('a-plus')}Adicionar ingresso</button>

          <div class="a-planed__foot">
            <span class="a-hint" data-save-status></span>
            ${id ? '<button type="button" class="a-linkbtn a-danger" data-del>Excluir evento</button>' : ''}
            <button type="submit" class="btn btn--white">Salvar evento</button>
          </div>
        </form>`;
      const form = main.querySelector('form');
      const box = form.querySelector('[data-types]');
      bindFormHelpers(form);
      const status = form.querySelector('[data-save-status]');
      const markDirty = () => { dirty = true; status.textContent = 'Alterações ainda não salvas.'; };
      state.leaveGuard = () => !dirty || confirm('Sair sem salvar as alterações deste evento?');

      const refresh = () => {
        const s = tkSlug(form.elements.slug.value) || tkSlug(form.elements.title.value);
        form.querySelector('[data-slug-view]').textContent = `chamachurch.com.br/eventos/?e=${s || '…'}`;
        const blocks = [...box.querySelectorAll('[data-type]')];
        blocks.forEach((b, i) => {
          b.querySelector('[data-type-n]').textContent = `Ingresso ${i + 1}`;
          b.querySelector('[data-type-act="up"]').disabled = i === 0;
          b.querySelector('[data-type-act="down"]').disabled = i === blocks.length - 1;
          b.classList.toggle('is-off', !b.querySelector('[data-f="active"]').checked);
        });
        form.querySelector('[data-types-count]').textContent = blocks.length ? `${blocks.length} ${blocks.length === 1 ? 'ingresso' : 'ingressos'}` : 'Nenhum ingresso ainda: clique em “Adicionar ingresso”.';
      };
      const clearErrors = () => form.querySelectorAll('.a-tk-err').forEach((x) => { x.hidden = true; x.textContent = ''; });
      const fieldError = (name, msg) => {
        const el = form.querySelector(`[data-err="${name}"]`);
        if (el) { el.textContent = msg; el.hidden = false; }
        toast(msg, true);
        const input = form.elements[name];
        input?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        input?.focus({ preventScroll: true });
      };
      const typeError = (i, field, msg) => {
        const b = box.querySelectorAll('[data-type]')[i];
        if (!b) { toast(msg, true); return; }
        const el = b.querySelector('[data-type-err]');
        el.textContent = msg;
        el.hidden = false;
        toast(`Ingresso ${i + 1}: ${msg}`, true);
        b.scrollIntoView({ block: 'center', behavior: 'smooth' });
        b.querySelector(`[data-f="${field}"]`)?.focus({ preventScroll: true });
      };
      refresh();

      form.addEventListener('input', () => { markDirty(); refresh(); });
      form.addEventListener('change', () => { markDirty(); refresh(); });
      form.querySelector('[data-type-add]').addEventListener('click', () => {
        box.insertAdjacentHTML('beforeend', tkTypeHTML());
        markDirty();
        refresh();
        const last = box.lastElementChild;
        last.scrollIntoView({ block: 'center', behavior: 'smooth' });
        last.querySelector('[data-f="name"]').focus({ preventScroll: true });
      });
      box.addEventListener('click', (e) => {
        const act = e.target.closest('[data-type-act]');
        if (!act) return;
        const b = act.closest('[data-type]');
        if (act.dataset.typeAct === 'up' && b.previousElementSibling) b.previousElementSibling.before(b);
        else if (act.dataset.typeAct === 'down' && b.nextElementSibling) b.nextElementSibling.after(b);
        else if (act.dataset.typeAct === 'del') {
          const name = b.querySelector('[data-f="name"]').value.trim() || 'este ingresso';
          if (b.dataset.used) {
            toast(`“${name}” já teve pedido, então não dá para tirar. Para parar de vender, é só desligar “À venda”.`, true);
            return;
          }
          if (b.dataset.id && !confirm(`Tirar o ingresso “${name}”?\n\nEle some da página quando você salvar o evento.`)) return;
          if (b.dataset.id) removed.push(b.dataset.id);
          b.remove();
        } else return;
        markDirty();
        refresh();
      });
      main.querySelector('[data-back]').addEventListener('click', back);
      main.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => {
        if (state.leaveGuard && !state.leaveGuard()) return;
        state.leaveGuard = null;
        if (b.dataset.go === 'orders') showTkOrders(id); else showTkDoor(id);
      }));
      form.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (await tkDeleteEvent({ id, title: ev.title })) { state.leaveGuard = null; showTickets(); }
      });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        clearErrors();
        const f = form.elements;
        const title = f.title.value.trim();
        if (!title) { fieldError('title', 'Dê um nome ao evento.'); return; }
        if (f.slug.value.trim() && tkSlug(f.slug.value).length < 2) { fieldError('slug', 'O endereço precisa ter pelo menos 2 letras ou números.'); return; }
        const payload = {
          id: id || null, title, slug: f.slug.value.trim(), summary: f.summary.value.trim(), description: f.description.value.trim(),
          cover_url: f.cover_url.value.trim(),
          starts_at: tkFromInput(f.starts_at.value), ends_at: tkFromInput(f.ends_at.value), when_text: f.when_text.value.trim(),
          venue: f.venue.value.trim(), address: f.address.value.trim(), maps_url: f.maps_url.value.trim(), group_url: f.group_url.value.trim(),
          sales_start: tkFromInput(f.sales_start.value), sales_end: tkFromInput(f.sales_end.value), active: f.active.checked, types: [],
        };
        if (payload.starts_at && payload.ends_at && payload.ends_at < payload.starts_at) { fieldError('ends_at', 'O fim do evento não pode ser antes do começo.'); return; }
        if (payload.sales_start && payload.sales_end && payload.sales_end < payload.sales_start) { fieldError('sales_end', 'O fim das vendas não pode ser antes do começo das vendas.'); return; }
        if (payload.maps_url && !/^https?:\/\//i.test(payload.maps_url)) { fieldError('maps_url', 'O link do mapa precisa começar com https://'); return; }
        if (payload.group_url && !TK_GROUP.test(payload.group_url)) { fieldError('group_url', TK_GROUP_MSG); return; }
        const blocks = [...box.querySelectorAll('[data-type]')];
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i];
          const val = (k) => b.querySelector(`[data-f="${k}"]`).value.trim();
          const price = tkPrice(val('price'));
          if (!val('name')) { typeError(i, 'name', 'Dê um nome ao ingresso.'); return; }
          if (price == null) { typeError(i, 'price', 'Escreva o preço só com números, ex.: 50,00. Para ingresso gratuito, escreva 0.'); return; }
          if (val('quantity') && !/^\d{1,7}$/.test(val('quantity'))) { typeError(i, 'quantity', 'A quantidade é um número inteiro. Deixe vazio se não tiver limite.'); return; }
          if (!/^\d{1,2}$/.test(val('max')) || +val('max') < 1 || +val('max') > 50) { typeError(i, 'max', 'O máximo por pedido vai de 1 a 50.'); return; }
          payload.types.push({ id: b.dataset.id || null, name: val('name'), description: val('description'), price_cents: price, quantity: val('quantity'), max_per_order: +val('max'), active: b.querySelector('[data-f="active"]').checked });
        }
        if (payload.active && !payload.types.some((t) => t.active) && !confirm('Este evento vai ficar publicado sem nenhum ingresso à venda: a página aparece, mas ninguém consegue comprar.\n\nSalvar assim mesmo?')) return;

        const btn = form.querySelector('[type="submit"]');
        btn.disabled = true;
        btn.textContent = 'Salvando…';
        const restore = () => { btn.disabled = false; btn.textContent = 'Salvar evento'; };
        try {
          const r = await tkRpc('admin_ticket_event_save', { p: payload });
          if (!r?.ok) {
            restore();
            const T = { ingresso_nome: ['name', 'Dê um nome ao ingresso.'], ingresso_preco: ['price', 'Confira o preço (até R$ 100.000,00).'], ingresso_quantidade: ['quantity', 'Confira a quantidade (até 1.000.000).'], ingresso_limite: ['max', 'O máximo por pedido vai de 1 a 50.'] }[r?.error];
            if (T) typeError(r.index || 0, T[0], T[1]);
            else if (r?.error === 'titulo') fieldError('title', 'Dê um nome ao evento.');
            else if (r?.error === 'slug') fieldError('slug', 'O endereço precisa ter pelo menos 2 letras ou números.');
            else if (r?.error === 'slug_usado') fieldError('slug', 'Já existe outro evento com esse endereço. Escolha outro.');
            else if (r?.error === 'datas') fieldError('ends_at', 'Confira as datas: o fim do evento não pode ser antes do começo.');
            else if (r?.error === 'datas_venda') fieldError('sales_end', 'Confira as datas de venda: o fim não pode ser antes do começo.');
            else if (r?.error === 'grupo') fieldError('group_url', TK_GROUP_MSG);
            else if (r?.error === 'nao_encontrado') toast('Este evento não existe mais. Volte para a lista.', true);
            else toast('Não foi possível salvar o evento.', true);
            return;
          }
          // ingressos tirados da lista: apaga agora (o banco recusa se, nesse meio tempo, alguém comprou)
          let kept = 0;
          for (const tid of removed) {
            const { error } = await sb.from('ticket_types').delete().eq('id', tid);
            if (error) kept++;
          }
          dirty = false;
          state.leaveGuard = null;
          delete tk.details[r.id];
          try {
            const g = await tkRpc('admin_ticket_event_get', { p_id: r.id });
            if (g?.ok) tk.details[r.id] = { event: g.event, types: g.types || [] };
          } catch { /* sem a cópia nova, o editor busca de novo ao abrir */ }
          if (!tkOn() || !form.isConnected) return;
          toast(kept ? 'Evento salvo. Um ingresso não pôde ser tirado porque já teve pedido: desligue “À venda” nele.' : payload.active ? 'Evento salvo! Já está na página de eventos.' : 'Evento salvo como rascunho.', !!kept);
          tkLoadEvents().catch(() => {});
          showTkEditor(r.id);
        } catch (err) {
          toast(errMsg(err), true);
          restore();
        }
      });
    }

    if (!id) {
      render({ event: { title: '', slug: '', summary: '', description: '', cover_url: '', starts_at: null, ends_at: null, when_text: '', venue: '', address: '', maps_url: '', group_url: '', sales_start: null, sales_end: null, active: false }, types: [] });
      main.querySelector('[name="title"]').focus();
      return;
    }
    // evento já aberto antes: aparece na hora e confere por trás (só redesenha se nada foi mexido)
    if (tk.details[id]) render(tk.details[id]);
    else main.innerHTML = `${tkBackBtn('Eventos e ingressos')}<p class="a-loading">Carregando…</p>`;
    main.querySelector('[data-back]')?.addEventListener('click', back);
    try {
      const r = await tkRpc('admin_ticket_event_get', { p_id: id });
      if (!tkOn() || !main.isConnected) return;
      if (!r?.ok) throw new Error('Este evento não existe mais.');
      const fresh = { event: r.event, types: r.types || [] };
      tk.details[id] = fresh;
      if (!dirty && JSON.stringify(fresh) !== shown && mainEl().querySelector('.a-planed, .a-loading')) render(fresh);
    } catch (err) {
      if (!tkOn()) return;
      if (shown) toast(errMsg(err), true);
      else { main.innerHTML = `${tkBackBtn('Eventos e ingressos')}<div class="a-empty">${esc(errMsg(err))}</div>`; main.querySelector('[data-back]').addEventListener('click', back); }
    }
  }

  /* ---------- pedidos de um evento ---------- */
  function tkCsv(ev, orders) {
    // célula que começa com = + - @ ganha um apóstrofo: o Excel não trata como fórmula
    const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
    const head = ['Pedido', 'Situação', 'Feito em', 'Pago em', 'Comprador', 'E-mail', 'WhatsApp', 'Valor do pedido', 'Taxa do cartão paga por quem comprou', 'Forma', 'Ingresso', 'Código do ingresso', 'Situação do ingresso', 'Entrou em', 'Anotação'];
    const lines = [head.map(cell).join(';')];
    orders.forEach((o) => {
      const base = [o.code, TK_STATUS[o.status] || o.status, tkDate(o.created_at), tkDate(o.paid_at), o.buyer_name, o.buyer_email, tkPhone(o.buyer_phone), (o.total_cents / 100).toFixed(2).replace('.', ','), o.card_fee_cents ? (o.card_fee_cents / 100).toFixed(2).replace('.', ',') : '', tkForma(o)];
      const tix = o.tickets?.length ? o.tickets : [null];
      tix.forEach((t) => lines.push([...base, t ? t.name : o.items.map((i) => `${i.quantity} x ${i.name}`).join(', '), t ? tkCode(t.code) : '',
        t ? (t.status !== 'valido' || o.status !== 'pago' ? 'Cancelado' : t.checked_in_at ? 'Entrou' : 'Válido') : '', t ? tkDate(t.checked_in_at) : '', o.note].map(cell).join(';')));
    });
    const blob = new Blob([`\ufeff${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pedidos-${ev.slug || 'evento'}-${todayISO()}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  async function showTkOrders(evId) {
    closeTk();
    tkHash('ingressos');
    if (tk.filter.ev !== evId) tk.filter = { q: '', st: '', ev: evId };
    const main = mainEl();
    const evOf = () => (tk.events || []).find((x) => x.id === evId) || tk.details[evId]?.event || { id: evId, title: 'Evento', slug: '' };
    main.innerHTML = `
      ${tkBackBtn('Eventos e ingressos')}
      ${headHTML(`Pedidos · ${evOf().title}`, 'Quem comprou, o que comprou e como está o pagamento. O pagamento é confirmado sozinho; os botões servem para os casos fora do comum.', `<div class="a-head__btns"><button class="btn btn--gray" type="button" data-refresh>Atualizar</button><button class="btn btn--gray" type="button" data-door>Portaria</button><button class="btn btn--white" type="button" data-csv>Baixar planilha (CSV)</button></div>`)}
      <div class="a-tk-sum" data-sum></div>
      <div class="a-tk-filter">
        <label class="a-field"><span>Procurar</span><input type="search" class="a-input" data-q value="${esc(tk.filter.q)}" placeholder="Nome, e-mail, código do pedido ou do ingresso" autocomplete="off"></label>
        <label class="a-field"><span>Situação</span><select data-st>
          <option value="">Todos os pedidos</option><option value="pago">Pagos</option><option value="aguardando">Aguardando o pagamento</option><option value="expirado">Expirados (não pagaram)</option><option value="cancelado">Cancelados</option>
        </select></label>
      </div>
      <p class="a-hint a-tk-count" data-count></p>
      <div class="a-tk-orders" data-list><p class="a-loading">Carregando…</p></div>`;
    const list = main.querySelector('[data-list]');
    const q = main.querySelector('[data-q]');
    const st = main.querySelector('[data-st]');
    st.value = tk.filter.st;
    main.querySelector('[data-back]').addEventListener('click', showTickets);
    main.querySelector('[data-door]').addEventListener('click', () => showTkDoor(evId));

    const filtered = () => {
      const term = tkFold(q.value.trim());
      const key = tkKey(q.value);
      return (tk.orders[evId] || []).filter((o) => (!st.value || o.status === st.value)
        && (!term || tkFold(`${o.buyer_name} ${o.buyer_email} ${o.code}`).includes(term) || (key.length >= 4 && (o.code.includes(key) || (o.tickets || []).some((t) => t.code.includes(key))))));
    };
    const draw = () => {
      const all = tk.orders[evId] || [];
      const paid = all.filter((o) => o.status === 'pago');
      const tix = paid.flatMap((o) => o.tickets || []).filter((t) => t.status === 'valido');
      const waiting = all.filter((o) => o.status === 'aguardando').length;
      main.querySelector('[data-sum]').innerHTML = `
        <div><b>${paid.length}</b><span>${paid.length === 1 ? 'pedido pago' : 'pedidos pagos'}</span></div>
        <div><b>${tix.length}</b><span>${tix.length === 1 ? 'ingresso emitido' : 'ingressos emitidos'}</span></div>
        <div><b>${esc(money(paid.reduce((s, o) => s + (o.total_cents || 0), 0)))}</b><span>arrecadado</span></div>
        <div><b>${tix.filter((t) => t.checked_in_at).length}</b><span>já entraram</span></div>
        <div><b>${waiting}</b><span>aguardando o pagamento</span></div>`;
      const rows = filtered();
      main.querySelector('[data-count]').textContent = all.length ? `Mostrando ${rows.length} de ${all.length} ${all.length === 1 ? 'pedido' : 'pedidos'}. A planilha traz os pedidos que estão na lista.` : '';
      if (!rows.length) {
        list.innerHTML = `<div class="a-empty">${all.length ? 'Nenhum pedido com esse filtro.' : 'Nenhum pedido ainda. Assim que alguém comprar, aparece aqui.'}</div>`;
        return;
      }
      list.innerHTML = rows.map((o) => {
        const forma = tkForma(o);
        const cartao = o.status !== 'aguardando' ? '' : o.card_state === 'analise' ? 'Cartão em análise no Mercado Pago. Os ingressos ficam reservados até sair o resultado, o que pode levar até 2 dias úteis.'
          : o.card_state === 'recusado' ? `Cartão recusado${TK_CARD_NO[o.card_error] ? `: ${TK_CARD_NO[o.card_error]}` : ''}. Nada foi cobrado; a pessoa pode tentar de novo ou pagar com Pix.`
          : o.card_state === 'incerto' ? 'A cobrança no cartão ficou sem resposta. O site está conferindo com o Mercado Pago se ela foi feita.' : '';
        const wa = String(o.buyer_phone || '').replace(/\D/g, '');
        // pedido que foi pago e depois cancelado: não oferece "Conferir pagamento" (o Mercado Pago ainda diria "pago" e o pedido voltaria sozinho)
        const undone = o.status === 'cancelado' && !!o.paid_at;
        const acts = [
          o.status !== 'pago' && o.gateway_order && !undone ? '<button class="btn btn--gray btn--sm" type="button" data-act="conferir">Conferir pagamento</button>' : '',
          o.status !== 'pago' ? `<button class="btn btn--gray btn--sm" type="button" data-act="confirmar">${undone ? 'Desfazer cancelamento' : 'Confirmar à mão'}</button>` : '',
          o.status === 'pago' ? '<button class="btn btn--gray btn--sm" type="button" data-act="reenviar">Reenviar e-mail</button>' : '',
          o.status === 'pago' || o.status === 'aguardando' ? '<button class="a-linkbtn a-danger" type="button" data-act="cancelar">Cancelar pedido</button>' : '',
        ].join('');
        return `
        <article class="a-tk-order" data-order="${esc(o.id)}">
          <div class="a-tk-order__top">
            <div class="a-tk-order__who">
              <strong>${esc(o.buyer_name)}</strong>
              <span>${esc(o.buyer_email)}${wa ? ` · <a href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener">${esc(tkPhone(o.buyer_phone))}</a>` : ''}${o.buyer_cpf ? ` · CPF ${esc(o.buyer_cpf)}` : ''}</span>
            </div>
            <div class="a-tk-order__val"><strong>${esc(o.total_cents ? money(o.total_cents) : 'Gratuito')}</strong><span class="a-badge${o.status === 'pago' ? ' a-tk-badge--on' : o.status === 'aguardando' ? ' a-badge--wait' : ''}">${esc(TK_STATUS[o.status] || o.status)}</span></div>
          </div>
          <p class="a-tk-order__meta">Pedido <b>${esc(o.code)}</b> · ${esc(tkDate(o.created_at))} · ${esc(o.items.map((i) => `${i.quantity}\u00a0×\u00a0${i.name}`).join(', '))} · ${esc(forma)}${o.card_fee_cents ? ` · mais ${esc(money(o.card_fee_cents))} de taxa do cartão, por conta de quem comprou` : ''}${o.status === 'pago' ? ` · ${o.email_sent ? 'e-mail enviado' : 'e-mail ainda não saiu'}` : ''}${o.status === 'aguardando' ? ` · reservado até ${esc(tkHour(o.expires_at))}` : ''}</p>
          ${o.note ? `<p class="a-tk-order__meta">Anotação: ${esc(o.note)}</p>` : ''}
          ${cartao ? `<p class="a-tk-order__meta">${esc(cartao)}</p>` : ''}
          ${o.gateway_error && o.status !== 'pago' ? `<p class="a-error">${/^Cartão:/.test(o.gateway_error) ? `O pagamento no cartão deste pedido não foi concluído. Motivo: ${esc(o.gateway_error.replace(/^Cartão:\s*/, ''))}` : `O Pix deste pedido não foi gerado. Motivo: ${esc(o.gateway_error)}`}</p>` : ''}
          ${o.tickets?.length ? `<ul class="a-tk-tix">${o.tickets.map((t) => `
            <li><a href="../eventos/ingresso/?c=${esc(t.code)}" target="_blank" rel="noopener">${esc(tkCode(t.code))}</a><span>${esc(t.name)}</span>${t.status !== 'valido' || o.status !== 'pago' ? '<em>Cancelado</em>' : t.checked_in_at ? `<em class="is-in">Entrou · ${esc(tkClock(t.checked_in_at))}</em>` : '<em>Ainda não entrou</em>'}</li>`).join('')}</ul>` : ''}
          ${acts ? `<div class="a-tk-order__acts">${acts}</div>` : ''}
        </article>`;
      }).join('');
    };
    const load = async (quiet) => {
      try {
        await tkLoadOrders(evId);
      } catch (err) {
        if (!list.isConnected) return;
        if (tk.orders[evId] || quiet) toast(errMsg(err), true);
        else list.innerHTML = `<div class="a-empty">${esc(errMsg(err))}</div>`;
        return;
      }
      if (tkOn() && list.isConnected) draw();
    };
    q.addEventListener('input', () => { tk.filter.q = q.value; draw(); });
    st.addEventListener('change', () => { tk.filter.st = st.value; draw(); });
    main.querySelector('[data-refresh]').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      await load(true);
      if (e.currentTarget) e.currentTarget.disabled = false;
      if (list.isConnected) toast('Lista atualizada.');
    });
    main.querySelector('[data-csv]').addEventListener('click', () => {
      const rows = filtered();
      if (!rows.length) { toast('Não há pedidos na lista para baixar.', true); return; }
      tkCsv(evOf(), rows);
    });
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const o = (tk.orders[evId] || []).find((x) => x.id === b.closest('[data-order]').dataset.order);
      if (!o) return;
      const act = b.dataset.act;
      let note = '';
      if (act === 'confirmar') {
        note = o.status === 'cancelado' && o.paid_at
          ? prompt(`Desfazer o cancelamento do pedido de ${o.buyer_name}?\n\nO pedido volta a ficar pago, os ingressos voltam a valer na portaria e a pessoa recebe o e-mail de novo.\n\nEscreva uma anotação para lembrar depois:`, 'Cancelamento desfeito')
          : prompt(`Confirmar à mão o pedido de ${o.buyer_name} (${o.total_cents ? money(o.total_cents) : 'gratuito'})?\n\nUse quando a pessoa pagou de outro jeito (dinheiro, Pix direto, cortesia). Os ingressos saem na hora e ela recebe o e-mail.\n\nEscreva uma anotação para lembrar depois:`, 'Pagou em dinheiro');
        if (note === null) return;
      } else if (act === 'cancelar') {
        if (!confirm(`Cancelar o pedido ${o.code}, de ${o.buyer_name}?\n\nOs ingressos dele deixam de valer na portaria.${o.status === 'pago' && (o.gateway === 'mercadopago' || o.gateway === 'pagbank') ? `\n\nAtenção: aqui só o pedido é cancelado. A devolução do dinheiro é feita por você, no painel do ${o.gateway === 'pagbank' ? 'PagBank' : 'Mercado Pago'}.` : ''}`)) return;
      }
      const label = b.textContent;
      b.disabled = true;
      b.textContent = 'Um instante…';
      try {
        const r = await tkRpc('admin_ticket_order_action', { p_order: o.id, p_action: act, p_note: note });
        // o pedido não segura mais os ingressos (cancelado ou fora do prazo) e a quantidade acabou: o banco não vende além
        // (aviso que fica na tela até a pessoa fechar: é comprido demais para o aviso que some sozinho)
        if (r?.error === 'esgotado') {
          if (b.isConnected) { b.disabled = false; b.textContent = label; }
          alert(`Não dá para confirmar este pedido.\n\nEle tem ${r.wanted} de “${r.type_name}” e ${r.left === 0 ? 'não sobrou nenhum' : r.left === 1 ? 'só sobrou 1' : `só sobraram ${r.left}`} (os outros já foram vendidos).\n\nPara confirmar mesmo assim, aumente a quantidade desse ingresso em “Editar” no evento e confirme de novo.`);
          return;
        }
        if (!r?.ok) throw new Error({ envio: 'O e-mail não saiu agora. Tente de novo em instantes.', nao_pago: 'Este pedido não está pago.', nao_encontrado: 'Este pedido não existe mais.' }[r?.error] || 'Não foi possível fazer isso agora.');
        toast(act === 'conferir' ? (r.status === 'pago' ? 'Pagamento confirmado pelo Mercado Pago! Os ingressos foram emitidos.' : `O Mercado Pago ainda não recebeu esse pagamento. Situação: ${TK_STATUS[r.status] || r.status}.`)
          : act === 'confirmar' ? 'Pedido confirmado. Os ingressos foram emitidos e enviados por e-mail.'
            : act === 'cancelar' ? 'Pedido cancelado.' : 'E-mail enviado de novo.', act === 'conferir' && r.status !== 'pago');
        await load(true);
        tkLoadEvents().catch(() => {});
      } catch (err) {
        toast(errMsg(err), true);
        if (b.isConnected) { b.disabled = false; b.textContent = label; }
      }
    });
    if (tk.orders[evId]) draw();
    if (!tk.events) tkLoadEvents().then(() => { const h = main.querySelector('.a-head h1'); if (h && tkOn()) h.textContent = `Pedidos · ${evOf().title}`; }).catch(() => {});
    await load(false);
  }

  /* ---------- portaria: ler o QR code na entrada ---------- */
  let tkDetector;                                    // leitor do próprio navegador (undefined = ainda não tentou; null = não tem)
  let tkJsqr = null;                                 // leitor reserva (jsQR), baixado só quando precisa
  const tkCanvas = document.createElement('canvas');
  function tkLoadJsqr() {
    tkJsqr = tkJsqr || new Promise((resolve, reject) => {
      if (window.jsQR) { resolve(window.jsQR); return; }
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
      s.integrity = 'sha384-b5Ya4Bq3qCyz39m2ISh+4DxjAIljdeFwK/BsXLuj9gugaNwAcj/ia15fxNZL9Nlx';
      s.crossOrigin = 'anonymous';
      s.onload = () => (window.jsQR ? resolve(window.jsQR) : reject(new Error('leitor')));
      s.onerror = () => { tkJsqr = null; s.remove(); reject(new Error('leitor')); };
      document.head.append(s);
    });
    return tkJsqr;
  }
  // lê um quadro (o vídeo da câmera, uma imagem ou um canvas) e devolve o que está escrito no QR code, ou ''
  async function tkReadFrame(src) {
    const w0 = src.videoWidth || src.naturalWidth || src.width;
    const h0 = src.videoHeight || src.naturalHeight || src.height;
    if (!w0 || !h0) return '';
    if (tkDetector === undefined) {
      tkDetector = null;
      try {
        if ('BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats()).includes('qr_code')) tkDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch { /* fica com o leitor reserva */ }
    }
    if (tkDetector) {
      try { return (await tkDetector.detect(src))[0]?.rawValue || ''; } catch { tkDetector = null; }
    }
    const jsQR = await tkLoadJsqr();
    const k = Math.min(1, 900 / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * k));
    const h = Math.max(1, Math.round(h0 * k));
    tkCanvas.width = w;
    tkCanvas.height = h;
    const ctx = tkCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, w, h);
    return jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })?.data || '';
  }

  async function showTkDoor(evId) {
    closeTk();
    tkHash('portaria');
    const main = mainEl();

    // sem evento escolhido: mostra os eventos para escolher (se só tem um, já abre)
    if (!evId) {
      const pick = () => (tk.events || []).filter((e) => e.active || e.sold > 0);
      const drawPick = () => {
        const rows = pick();
        main.innerHTML = `
          ${tkBackBtn('Eventos e ingressos')}
          ${headHTML('Portaria', 'Escolha o evento para começar a ler os ingressos na entrada.')}
          <div class="a-list a-tk-list" data-list>${rows.length ? rows.map((e) => `
            <div class="a-item a-tk-ev">
              <div class="a-thumb">${e.cover_url ? `<img src="${esc(e.cover_url)}" alt=""${photoStyle(e.cover_url)}>` : 'Sem capa'}</div>
              <div class="a-item__text"><strong>${esc(e.title)}</strong><span>${esc([tkWhen(e), e.venue].filter(Boolean).join(' · '))}</span>
                <div class="a-tk-nums"><span><b>${e.checked_in} de ${e.sold}</b> já entraram</span></div></div>
              <div class="a-item__actions"><button class="btn btn--white btn--sm" type="button" data-id="${esc(e.id)}">Abrir portaria</button></div>
            </div>`).join('') : `<div class="a-empty">${tk.events ? 'Nenhum evento publicado ainda.' : 'Carregando…'}</div>`}</div>`;
        main.querySelector('[data-back]').addEventListener('click', showTickets);
        main.querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', () => showTkDoor(b.dataset.id)));
      };
      if (tk.events && pick().length === 1) { showTkDoor(pick()[0].id); return; }
      drawPick();
      try { await tkLoadEvents(); } catch (err) { toast(errMsg(err), true); return; }
      if (!tkOn() || !main.querySelector('.a-tk-list')) return;
      if (pick().length === 1) showTkDoor(pick()[0].id); else drawPick();
      return;
    }

    const evOf = () => (tk.events || []).find((x) => x.id === evId) || tk.details[evId]?.event || { id: evId, title: 'Evento', sold: 0, checked_in: 0 };
    main.innerHTML = `
      ${tkBackBtn('Eventos e ingressos')}
      <div class="a-tk-doorhead">${headHTML(`Portaria · ${evOf().title}`, 'Aponte a câmera para o QR code do ingresso (na tela do celular ou no papel). Também dá para digitar o código ou procurar pelo nome.', (tk.events || []).filter((e) => e.active || e.sold > 0).length > 1 ? '<button class="btn btn--gray" type="button" data-other>Trocar de evento</button>' : '')}</div>
      <div class="a-tk-door">
        <div class="a-tk-door__main">
          <div class="a-tk-result" data-result role="status" aria-live="assertive"></div>
          <div class="a-tk-cam" data-cam>
            <video playsinline muted hidden></video>
            <div class="a-tk-cam__off" data-cam-off>
              <p data-cam-msg>A câmera está desligada.</p>
              <button class="btn btn--white" type="button" data-cam-on>Ligar a câmera</button>
            </div>
            <span class="a-tk-cam__aim" hidden></span>
            <button class="a-tk-cam__stop" type="button" data-cam-stop hidden>Desligar a câmera</button>
          </div>
        </div>
        <div class="a-tk-door__side">
          <p class="a-tk-door__count" data-count></p>
          <form class="a-tk-codeform" data-code-form novalidate>
            <label class="a-field"><span>Código do ingresso</span><input type="text" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-EFGH-JKLM" enterkeyhint="go"></label>
            <button class="btn btn--white" type="submit">Dar entrada</button>
            <small class="a-hint">Leitor de mão (USB ou Bluetooth): clique no campo e é só bipar.</small>
          </form>
          <div class="a-tk-search">
            <label class="a-field"><span>Procurar pelo nome</span><input type="search" class="a-input" data-q placeholder="Nome, e-mail ou código" autocomplete="off"></label>
            <div class="a-tk-people" data-people><p class="a-hint">Para quem está sem o celular: digite o nome e toque em “Dar entrada”.</p></div>
          </div>
        </div>
      </div>`;
    const result = main.querySelector('[data-result]');
    const video = main.querySelector('video');
    const camBox = main.querySelector('[data-cam]');
    const camOff = main.querySelector('[data-cam-off]');
    const camMsg = main.querySelector('[data-cam-msg]');
    const camStop = main.querySelector('[data-cam-stop]');
    const aim = main.querySelector('.a-tk-cam__aim');
    const codeForm = main.querySelector('[data-code-form]');
    const q = main.querySelector('[data-q]');
    const peopleBox = main.querySelector('[data-people]');
    const fine = window.matchMedia?.('(pointer: fine)').matches;

    let alive = true;       // esta tela ainda está aberta
    let busy = false;       // esperando a resposta do banco
    let stream = null;
    let wanted = false;     // a pessoa ligou a câmera (para religar ao voltar para a página)
    let scanTimer = null;
    let pauseUntil = 0;
    let lastKey = '';
    let lastAt = 0;
    let lastOk = null;      // última entrada liberada (para o "Desfazer")
    let wake = null;
    let actx = null;
    let idleTimer = null;

    function beep(ok) {
      try {
        actx = actx || new (window.AudioContext || window.webkitAudioContext)();
        if (actx.state === 'suspended') actx.resume();
        (ok ? [[880, 0, 0.14]] : [[196, 0, 0.17], [196, 0.26, 0.17]]).forEach(([freq, at, dur]) => {
          const o = actx.createOscillator();
          const g = actx.createGain();
          o.type = ok ? 'sine' : 'square';
          o.frequency.value = freq;
          g.gain.setValueAtTime(0.0001, actx.currentTime + at);
          g.gain.exponentialRampToValueAtTime(ok ? 0.5 : 0.22, actx.currentTime + at + 0.012);
          g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + at + dur);
          o.connect(g);
          g.connect(actx.destination);
          o.start(actx.currentTime + at);
          o.stop(actx.currentTime + at + dur + 0.03);
        });
      } catch { /* sem som neste aparelho */ }
      try { navigator.vibrate?.(ok ? 90 : [140, 90, 140]); } catch { /* sem vibração */ }
    }

    // O contador e a busca por nome vêm de uma consulta leve do banco (admin_ticket_door): só os números e, quando
    // a pessoa escreve um nome, até 40 ingressos. A portaria não baixa a lista de pedidos: são vários celulares,
    // na rede do evento, perguntando a cada poucos segundos.
    tk.door = tk.door || {};
    const door = tk.door[evId] = tk.door[evId] || { total: null, inside: null };
    let people = [];        // ingressos achados pela busca que está escrita
    let more = 0;           // quantos achados ficaram de fora (a busca devolve 40)
    let found = '';         // a busca a que "people" responde
    let asked = 0;          // número do último pedido de busca (resposta atrasada não passa por cima da nova)
    let searching = false;
    let qTimer = null;
    const HINT = '<p class="a-hint">Para quem está sem o celular: digite o nome e toque em “Dar entrada”.</p>';
    const drawCount = () => {
      const e = evOf();
      const total = door.total ?? e.sold ?? 0;
      const inside = door.inside ?? e.checked_in ?? 0;
      main.querySelector('[data-count]').innerHTML = `<b>${inside} de ${total}</b> já entraram`;
    };
    const drawPeople = () => {
      const term = q.value.trim();
      if (term.length < 2) { peopleBox.innerHTML = term ? '<p class="a-hint">Escreva pelo menos 2 letras.</p>' : HINT; return; }
      if (found !== term) { peopleBox.innerHTML = '<p class="a-hint">Procurando…</p>'; return; }
      if (!people.length) { peopleBox.innerHTML = '<p class="a-hint">Ninguém com esse nome tem ingresso pago neste evento.</p>'; return; }
      peopleBox.innerHTML = people.map((t) => `
        <div class="a-tk-person${t.checked_in_at ? ' is-in' : ''}">
          <div><strong>${esc(t.buyer_name)}</strong><span>${esc(t.name)} · ${esc(tkCode(t.code))}${t.checked_in_at ? ` · entrou ${esc(tkClock(t.checked_in_at))}` : ''}</span></div>
          ${t.checked_in_at ? `<button class="a-linkbtn" type="button" data-undo="${esc(t.code)}">Desfazer</button>` : `<button class="btn btn--white btn--sm" type="button" data-enter="${esc(t.code)}">Dar entrada</button>`}
        </div>`).join('') + (more > 0 ? `<p class="a-hint">Mostrando 40 de ${people.length + more}. Escreva mais do nome.</p>` : '');
    };
    // pergunta ao banco: o contador sempre; a lista, se há uma busca escrita
    const loadDoor = async () => {
      const term = q.value.trim();
      const mine = ++asked;
      searching = true;
      try {
        const r = await tkRpc('admin_ticket_door', { p_event: evId, p_q: term.length >= 2 ? term : '' });
        if (!alive || mine !== asked || !r?.ok) return;
        door.total = r.total;
        door.inside = r.checked_in;
        const e = (tk.events || []).find((x) => x.id === evId);
        if (e) { e.checked_in = r.checked_in; e.sold = Math.max(e.sold || 0, r.total); }
        people = term.length >= 2 ? (r.people || []) : [];
        more = term.length >= 2 ? (r.more || 0) : 0;
        found = term;
        drawCount();
        drawPeople();
      } catch (err) {
        if (alive && mine === asked && term.length >= 2 && found !== term) peopleBox.innerHTML = `<p class="a-hint">${esc(errMsg(err))} A busca tenta de novo sozinha.</p>`;
      } finally {
        if (mine === asked) searching = false;
      }
    };
    // guarda na tela o que o banco acabou de responder: o ingresso (na lista da busca) e o contador, que vem
    // junto em cada resposta da portaria
    const patchLocal = (t, count) => {
      if (t) people.forEach((x) => { if (x.code === t.code) x.checked_in_at = t.checked_in_at; });
      if (count && Number.isFinite(+count.total)) {
        door.total = +count.total;
        door.inside = +count.checked_in;
        const e = (tk.events || []).find((x) => x.id === evId);
        if (e) e.checked_in = door.inside;
      }
      drawCount();
      drawPeople();
    };

    function showIdle() {
      clearTimeout(idleTimer);
      result.className = 'a-tk-result';
      result.innerHTML = '<p class="a-tk-result__title">Pronto para ler</p><p class="a-tk-result__sub">O resultado de cada ingresso aparece aqui.</p>';
    }
    function showResult(r) {
      clearTimeout(idleTimer);
      const t = r?.ticket;
      const ok = !!r?.ok;
      const titles = { ja_entrou: 'Já entrou', cancelado: 'Ingresso cancelado', outro_evento: 'Ingresso de outro evento', nao_encontrado: 'Ingresso não encontrado', rede: 'Não deu para conferir' };
      const subs = {
        ja_entrou: t?.checked_in_at ? `Este ingresso já foi usado ${tkClock(t.checked_in_at).includes('às') ? 'em' : 'às'} ${tkClock(t.checked_in_at)}${t.checked_in_by ? `, marcado por ${t.checked_in_by}` : ''}.` : 'Este ingresso já foi usado.',
        cancelado: 'O pedido deste ingresso foi cancelado. Ele não vale para entrar.',
        outro_evento: t?.event_title ? `Este ingresso é de “${t.event_title}”.` : 'Este ingresso é de outro evento.',
        nao_encontrado: 'Confira o código, ou peça para a pessoa abrir o ingresso de novo.',
        rede: r?.msg || 'Sem conexão com o servidor. Tente de novo.',
      };
      result.className = `a-tk-result ${ok ? 'is-ok' : r?.error === 'rede' ? 'is-warn' : 'is-bad'}`;
      result.innerHTML = `
        <p class="a-tk-result__title">${ok ? 'Entrada liberada' : esc(titles[r?.error] || 'Não liberado')}</p>
        ${t ? `<p class="a-tk-result__name">${esc(t.buyer_name)}</p><p class="a-tk-result__type">Ingresso: ${esc(t.name)}${t.total > 1 ? ` (${t.seq} de ${t.total} do pedido)` : ''}</p>` : ''}
        ${ok ? '' : `<p class="a-tk-result__sub">${esc(subs[r?.error] || '')}</p>`}
        ${t ? `<p class="a-tk-result__code">${esc(tkCode(t.code))}</p>` : ''}
        ${ok ? '<button class="a-tk-result__undo" type="button" data-undo-last>Desfazer esta entrada</button>' : ''}`;
      beep(ok);
      // depois de alguns segundos o resultado fica apagado: quem está na porta vê que ele é da pessoa anterior
      idleTimer = setTimeout(() => { if (alive) result.classList.add('is-old'); }, 7000);
      if (ok) lastOk = t;
      if (t) patchLocal(r.error === 'outro_evento' ? null : t, r.door);
    }

    async function enter(raw) {
      if (busy || !alive) return;
      const key = tkKey(raw);
      if (key.length < 6) { showResult({ ok: false, error: 'nao_encontrado' }); return; }
      busy = true;
      try {
        showResult(await tkRpc('admin_ticket_checkin', { p_code: raw, p_action: 'entrar', p_event: evId }));
      } catch (err) {
        showResult({ ok: false, error: 'rede', msg: errMsg(err) });
        lastKey = '';       // falhou a rede: o mesmo ingresso pode ser lido de novo na hora
      } finally {
        busy = false;
        pauseUntil = Date.now() + 1400;
      }
    }
    async function undo(code) {
      if (busy || !alive) return;
      busy = true;
      try {
        const r = await tkRpc('admin_ticket_checkin', { p_code: code, p_action: 'desfazer', p_event: evId });
        if (!r?.ok) throw new Error('Não foi possível desfazer.');
        patchLocal(r.ticket, r.door);
        if (lastOk?.code === code) { lastOk = null; showIdle(); }
        lastKey = '';
        toast('Entrada desfeita.');
      } catch (err) {
        toast(errMsg(err), true);
      } finally {
        busy = false;
      }
    }

    // ----- câmera -----
    function camDown() {
      clearTimeout(scanTimer);
      if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
      video.srcObject = null;
      video.hidden = true;
      aim.hidden = true;
      camOff.hidden = false;
      camStop.hidden = true;
      camBox.classList.remove('is-on');
      try { wake?.release?.(); } catch { /* ignora */ }
      wake = null;
    }
    async function scan() {
      if (!stream || !alive) return;
      if (!busy && video.readyState >= 2 && Date.now() > pauseUntil) {
        let text = '';
        try {
          text = await tkReadFrame(video);
        } catch {
          camDown();
          wanted = false;
          camMsg.textContent = 'O leitor de QR code não carregou (confira a internet). Digite o código do ingresso ou tente ligar a câmera de novo.';
          return;
        }
        if (text && stream && alive) {
          const key = tkKey(text);
          // o mesmo ingresso parado na frente da câmera não é bipado de novo por 5 segundos
          if (key !== lastKey || Date.now() - lastAt > 5000) {
            lastKey = key;
            lastAt = Date.now();
            await enter(text);
          } else {
            lastAt = Date.now();
          }
        }
      }
      scanTimer = setTimeout(scan, 170);
    }
    async function camUp() {
      if (stream || !alive) return;
      if (!navigator.mediaDevices?.getUserMedia) { camMsg.textContent = 'Este navegador não deixa usar a câmera aqui. Digite o código do ingresso ou procure pelo nome.'; return; }
      camMsg.textContent = 'Ligando a câmera…';
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
        if (!alive || !wanted) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        video.srcObject = s;
        video.hidden = false;
        aim.hidden = false;
        camOff.hidden = true;
        camStop.hidden = false;
        camBox.classList.add('is-on');
        await video.play().catch(() => {});
        try { wake = await navigator.wakeLock?.request?.('screen'); } catch { /* a tela pode apagar: tudo bem */ }
        scan();
      } catch (err) {
        wanted = false;
        camDown();
        camMsg.textContent = /NotAllowed|Permission|denied/i.test(`${err?.name} ${err?.message}`)
          ? 'A câmera está bloqueada para este site. Libere a câmera nas permissões do navegador e toque em “Ligar a câmera”. Enquanto isso, dá para digitar o código.'
          : 'Não achei uma câmera neste aparelho. Digite o código do ingresso ou procure pelo nome.';
      }
    }
    const onVisible = () => {
      if (document.hidden) { camDown(); return; }
      if (wanted && alive) camUp();
      sync();       // voltou para a página: confere o contador na hora
    };
    document.addEventListener('visibilitychange', onVisible);

    main.querySelector('[data-cam-on]').addEventListener('click', () => { wanted = true; beepWake(); camUp(); });
    camStop.addEventListener('click', () => { wanted = false; camDown(); camMsg.textContent = 'A câmera está desligada.'; });
    // os navegadores só deixam tocar som depois de um toque da pessoa: aproveita o primeiro
    function beepWake() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch { /* sem som */ } }

    codeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      beepWake();
      const input = codeForm.elements.code;
      const raw = input.value.trim();
      if (!raw) { input.focus(); return; }
      input.value = '';
      lastKey = tkKey(raw);
      lastAt = Date.now();
      await enter(raw);
      if (fine) input.focus();
    });
    q.addEventListener('input', () => {
      clearTimeout(qTimer);
      drawPeople();
      if (q.value.trim().length >= 2) qTimer = setTimeout(loadDoor, 250);
    });
    peopleBox.addEventListener('click', (e) => {
      const en = e.target.closest('[data-enter]');
      const un = e.target.closest('[data-undo]');
      beepWake();
      if (en) enter(en.dataset.enter);
      else if (un) undo(un.dataset.undo);
    });
    result.addEventListener('click', (e) => { if (e.target.closest('[data-undo-last]') && lastOk) undo(lastOk.code); });
    main.querySelector('[data-back]').addEventListener('click', showTickets);
    main.querySelector('[data-other]')?.addEventListener('click', () => { closeTk(); tk.stop = null; showTkDoorPick(); });

    // o contador (e a busca que estiver escrita) são conferidos de novo a cada 20 segundos: outra pessoa pode
    // estar bipando em outra porta
    const sync = () => { if (alive && !busy && !searching && !document.hidden) loadDoor(); };
    const syncTimer = setInterval(sync, 20000);

    tk.stop = () => {
      alive = false;
      wanted = false;
      clearInterval(syncTimer);
      clearTimeout(idleTimer);
      clearTimeout(qTimer);
      document.removeEventListener('visibilitychange', onVisible);
      camDown();
      try { actx?.close?.(); } catch { /* ignora */ }
    };

    showIdle();
    drawCount();
    if (fine) codeForm.elements.code.focus();
    sync();
    // abriu a portaria direto, sem passar pela lista: busca o nome do evento para o título
    if (!tk.events) tkLoadEvents().then(() => { const h = main.querySelector('.a-head h1'); if (h && alive) h.textContent = `Portaria · ${evOf().title}`; drawCount(); }).catch(() => {});
  }
  // escolher outro evento na portaria (mesmo quando só um está publicado, mostra a lista)
  function showTkDoorPick() {
    closeTk();
    tkHash('portaria');
    const main = mainEl();
    const rows = (tk.events || []).filter((e) => e.active || e.sold > 0);
    main.innerHTML = `
      ${tkBackBtn('Eventos e ingressos')}
      ${headHTML('Portaria', 'Escolha o evento para começar a ler os ingressos na entrada.')}
      <div class="a-list a-tk-list">${rows.map((e) => `
        <div class="a-item a-tk-ev">
          <div class="a-thumb">${e.cover_url ? `<img src="${esc(e.cover_url)}" alt=""${photoStyle(e.cover_url)}>` : 'Sem capa'}</div>
          <div class="a-item__text"><strong>${esc(e.title)}</strong><span>${esc([tkWhen(e), e.venue].filter(Boolean).join(' · '))}</span>
            <div class="a-tk-nums"><span><b>${e.checked_in} de ${e.sold}</b> já entraram</span></div></div>
          <div class="a-item__actions"><button class="btn btn--white btn--sm" type="button" data-id="${esc(e.id)}">Abrir portaria</button></div>
        </div>`).join('') || '<div class="a-empty">Nenhum evento publicado ainda.</div>'}</div>`;
    main.querySelector('[data-back]').addEventListener('click', showTickets);
    main.querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', () => showTkDoor(b.dataset.id)));
  }

  /* ---------- pagamento (Mercado Pago) ----------
     As credenciais do Mercado Pago não passam por aqui: ficam no serviço de pagamento (pasta pagamento/,
     no Easypanel). Esta tela liga o banco a esse serviço, testa, guarda o prazo do Pix e liga o cartão de crédito. */
  async function showTkPay() {
    closeTk();
    tkHash('ingressos');
    const main = mainEl();
    const SVC = String(CFG.pagamentoUrl || '').replace(/\/+$/, '');
    let dirty = false;

    function render(g, test) {
      dirty = false;
      main.innerHTML = `
        ${tkBackBtn('Eventos e ingressos')}
        ${headHTML('Pagamento (Mercado Pago)', 'Os ingressos são pagos por Pix ou cartão de crédito, pelo Mercado Pago. O dinheiro cai na conta do Mercado Pago da igreja. Aqui você liga o pagamento, testa, define o prazo do Pix e escolhe se aceita cartão, em quantas parcelas e quem paga a taxa.')}
        <form class="a-planed" novalidate>
          <section class="a-card a-gred">
            <p class="a-tk-line"><span class="${g.linked ? 'a-tk-yes' : 'a-tk-no'}">${g.linked ? 'Ligado.' : 'Não ligado.'}</span> ${g.linked
              ? 'O site está ligado ao serviço de pagamento, que fala com o Mercado Pago. Clique em “Testar” para conferir se está tudo certo.'
              : 'Falta ligar o site ao serviço de pagamento. Clique em “Ligar ao Mercado Pago”: sem isso, o Pix não é gerado e ninguém consegue pagar.'}</p>
            <div class="a-tk-payacts">
              <button type="button" class="btn ${g.linked ? 'btn--gray' : 'btn--white'}" data-link-btn>${g.linked ? 'Ligar de novo' : 'Ligar ao Mercado Pago'}</button>
              <button type="button" class="btn ${g.linked ? 'btn--white' : 'btn--gray'}" data-test-btn>Testar</button>
            </div>
            <div class="a-tk-test ${test ? test.cls : ''}" data-test ${test ? '' : 'hidden'}>${test ? esc(test.text) : ''}</div>
            <label class="a-field a-tk-short"><span>Prazo para pagar o Pix (em minutos)</span><input type="text" inputmode="numeric" name="pix_minutes" value="${esc(g.pix_minutes || 30)}" autocomplete="off">
              <small class="a-hint">De 30 a 1440 (1 dia). O Mercado Pago não aceita Pix com menos de 30 minutos. Enquanto o prazo corre, os ingressos do pedido ficam reservados para a pessoa.</small></label>
          </section>

          <section class="a-card a-gred">
            <h2 class="a-tk-h2">Cartão de crédito</h2>
            <label class="a-toggle"><input type="checkbox" name="card_enabled" ${g.card_enabled ? 'checked' : ''}><span class="a-toggle__track"></span>Aceitar cartão de crédito</label>
            <small class="a-hint">Com isto ligado, quem compra escolhe entre Pix e cartão. Os dados do cartão são digitados no formulário do Mercado Pago: não passam pelo site nem ficam guardados no banco da igreja.</small>
            <label class="a-field a-tk-short"><span>Parcelar em até</span><select name="card_installments">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${(+g.card_installments || 12) === i + 1 ? 'selected' : ''}>${i === 0 ? '1x (só à vista)' : `${i + 1}x`}</option>`).join('')}</select>
              <small class="a-hint">É o máximo de parcelas que aparece para quem compra.</small></label>

            <div class="a-tk-sub">
              <h3 class="a-tk-h3">Taxa do cartão: quem paga?</h3>
              <p class="a-hint">É a taxa que o Mercado Pago cobra da igreja em toda venda no cartão.</p>
              <div class="a-tk-who" role="radiogroup" aria-label="Quem paga a taxa do cartão">
                <label class="a-tk-opt"><input type="radio" name="card_fee_buyer" value="false" ${g.card_fee_buyer ? '' : 'checked'}><span class="a-tk-opt__box"><strong>A igreja</strong><small>Quem compra paga só o valor do ingresso. A taxa sai do que a igreja recebe.</small></span></label>
                <label class="a-tk-opt"><input type="radio" name="card_fee_buyer" value="true" ${g.card_fee_buyer ? 'checked' : ''}><span class="a-tk-opt__box"><strong>Quem compra</strong><small>O site soma a taxa ao valor quando o pagamento é no cartão, e a igreja recebe o valor inteiro do ingresso. No Pix o valor não muda.</small></span></label>
              </div>
              <label class="a-field a-tk-short"><span>Taxa do Mercado Pago no cartão (%)</span><input type="text" inputmode="decimal" name="card_fee_pct" value="${esc(tkPct(g.card_fee_bp ?? 498))}" autocomplete="off">
                <small class="a-hint">Confira a da sua conta no Mercado Pago, em Negócio → Taxas e parcelas → Checkout → Cartão de crédito.</small></label>
              <p class="a-tk-line" data-fee-ex></p>
            </div>

            <div class="a-tk-sub">
              <h3 class="a-tk-h3">Juros das parcelas: quem paga?</h3>
              <div data-rates></div>
              <p class="a-hint">Essa troca é feita dentro da conta do Mercado Pago, porque é ele quem cobra os juros: o site não consegue mudar por lá. No Mercado Pago, abra Negócio → Taxas e parcelas → Checkout → Por parcelamento. Em “Parcelado vendedor”, clique em “Oferecer” para a igreja pagar os juros (quem compra parcela sem acréscimo), ou desligue para os juros voltarem para quem compra. Depois, clique em “Conferir agora” aqui.</p>
              <div class="a-tk-payacts">
                <a class="btn btn--gray" href="${TK_MP_COSTS}" target="_blank" rel="noopener">Abrir no Mercado Pago</a>
                <button type="button" class="btn btn--gray" data-rates-btn>Conferir agora</button>
              </div>
            </div>
            <small class="a-hint">Devolução de dinheiro e contestação de compra no cartão são tratadas no painel do Mercado Pago.</small>
          </section>

          <section class="a-card a-tk-how">
            <h2 class="a-tk-h2">Onde ficam as credenciais</h2>
            <p class="a-tk-line">As credenciais da conta do Mercado Pago (Public Key e Access Token) ficam guardadas no servidor, nas variáveis do serviço de pagamento, no Easypanel. Elas não aparecem em nenhuma tela: nem aqui, nem no site, nem no banco.</p>
            <p class="a-hint">Para trocar de conta ou de credencial: mude as variáveis do serviço no Easypanel, implante o serviço de novo e clique em “Testar” aqui.</p>
          </section>

          <section class="a-card a-tk-how">
            <h2 class="a-tk-h2">Como o site fica sabendo que o pagamento foi feito</h2>
            <p class="a-tk-line"><span class="${g.cron ? 'a-tk-yes' : 'a-tk-no'}">${g.cron ? 'Ligada.' : 'Desligada.'}</span> Conferência de minuto em minuto: o banco pergunta ao Mercado Pago pelos pedidos em aberto, mesmo com a página do comprador fechada.${g.cron ? '' : ' Para ligar: no Supabase, em Database → Extensions, ligue “pg_cron” e rode de novo o arquivo supabase/eventos.sql. Sem ela, o pagamento ainda é confirmado pela página do comprador e pelo aviso do Mercado Pago.'}</p>
            ${SVC ? `<div class="a-field"><span>Endereço de aviso do Mercado Pago (webhook)</span><code class="a-tk-hook">${esc(SVC)}/webhook/mercadopago</code>
              <small class="a-hint">É o endereço cadastrado no painel do Mercado Pago (Suas integrações → Webhooks, evento “Order (Mercado Pago)”). Por ele o Mercado Pago avisa o site na hora em que o pagamento cai. O site nunca confia só no aviso: sempre pergunta ao Mercado Pago antes de confirmar.</small></div>` : ''}
          </section>

          <div class="a-planed__foot">
            <span class="a-hint" data-save-status></span>
            <button type="submit" class="btn btn--white">Salvar</button>
          </div>
        </form>`;
      const form = main.querySelector('form');
      const status = form.querySelector('[data-save-status]');
      const markDirty = () => { dirty = true; status.textContent = 'Mudanças ainda não salvas.'; };
      // os exemplos em dinheiro acompanham o que está escolhido no formulário (ainda sem salvar)
      let rates = g.card_rates, ratesAt = g.card_rates_at;
      const feeBuyer = () => form.elements.card_fee_buyer.value === 'true';
      function payExamples() {
        const pctField = form.elements.card_fee_pct;
        const bp = tkPctParse(pctField.value);
        pctField.closest('label').hidden = !feeBuyer();
        const ex = form.querySelector('[data-fee-ex]');
        if (feeBuyer()) {
          ex.textContent = bp ? `Exemplo: num ingresso de R$\u00a0100,00, quem paga no cartão paga ${money(tkCardTotal(10000, bp))} (${money(tkCardTotal(10000, bp) - 10000)} de taxa) e a igreja recebe os R$\u00a0100,00. No Pix continua R$\u00a0100,00.` : 'Diga a taxa em %, de 0,01 a 20 (ex.: 4,98).';
        } else {
          const fee = Math.round(10000 * (bp || +g.card_fee_bp || 498) / 10000);
          ex.textContent = `Exemplo: num ingresso de R$\u00a0100,00, quem compra paga R$\u00a0100,00 e a igreja recebe ${money(10000 - fee)} (o Mercado Pago fica com ${money(fee)}).`;
        }
        form.querySelector('[data-rates]').innerHTML = tkRatesHTML(rates, ratesAt, +form.elements.card_installments.value || 12, feeBuyer() && bp ? tkCardTotal(10000, bp) : 10000);
      }
      payExamples();
      form.addEventListener('input', payExamples);
      form.addEventListener('change', payExamples);
      state.leaveGuard = () => !dirty || confirm('Sair sem salvar as mudanças do pagamento?');
      form.addEventListener('input', markDirty);
      form.addEventListener('change', markDirty);
      main.querySelector('[data-back]').addEventListener('click', () => {
        if (state.leaveGuard && !state.leaveGuard()) return;
        state.leaveGuard = null;
        showTickets();
      });
      // mostra o resultado de um teste sem perder o que a pessoa mudou no formulário
      const showTest = (cls, text) => {
        const box = form.querySelector('[data-test]');
        box.hidden = false;
        box.className = `a-tk-test ${cls}`;
        box.textContent = text;
        box.scrollIntoView({ block: 'center', behavior: 'smooth' });
      };

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = form.querySelector('[type="submit"]');
        const mins = form.elements.pix_minutes.value.trim();
        if (!/^\d{2,4}$/.test(mins) || +mins < 30 || +mins > 1440) { toast('O prazo do Pix vai de 30 a 1440 minutos.', true); form.elements.pix_minutes.focus(); return; }
        const buyer = feeBuyer();
        const bp = tkPctParse(form.elements.card_fee_pct.value);
        if (buyer && !bp) { toast('Diga a taxa do cartão em %, de 0,01 a 20 (ex.: 4,98).', true); form.elements.card_fee_pct.focus(); return; }
        btn.disabled = true;
        btn.textContent = 'Salvando…';
        try {
          const card = form.elements.card_enabled.checked;
          // ligar o cartão faz o banco buscar a Public Key no serviço: só vai quando muda
          const r = await tkRpc('admin_ticket_gateway_save', { p: { pix_minutes: +mins, card_installments: +form.elements.card_installments.value,
            card_fee_buyer: buyer, ...(buyer ? { card_fee_bp: bp } : {}), ...(card !== !!g.card_enabled ? { card_enabled: card } : {}) } });
          if (r?.ok) {
            const fresh = await tkLoadGateway();
            state.leaveGuard = null;
            if (tkOn() && form.isConnected) render(fresh);
            toast(card !== !!g.card_enabled ? (card ? 'Salvo. O cartão de crédito já aparece para quem compra.' : 'Salvo. O cartão de crédito foi desligado.') : 'Pagamento salvo.');
            return;
          }
          toast({
            prazo: 'O prazo do Pix vai de 30 a 1440 minutos.',
            parcelas: 'Escolha de 1 a 12 parcelas.',
            taxa: 'Diga a taxa do cartão em %, de 0,01 a 20 (ex.: 4,98).',
            desligado: 'Para aceitar cartão, primeiro ligue o pagamento: clique em “Ligar ao Mercado Pago”.',
            token: 'O cartão não foi ligado: o Mercado Pago recusou as credenciais guardadas no serviço. Confira o Access Token nas variáveis do serviço, no Easypanel.',
            servico: 'O cartão não foi ligado: o serviço de pagamento não respondeu. Tente de novo em instantes.',
            cartao_chave: 'O cartão não foi ligado: falta a Public Key do Mercado Pago nas variáveis do serviço de pagamento (MP_PUBLIC_KEY), no Easypanel.',
          }[r?.error] || 'Não foi possível salvar.', true);
        } catch (err) {
          toast(errMsg(err), true);
        }
        if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Salvar'; }
      });

      // pergunta ao banco, que pergunta ao serviço, que pergunta ao Mercado Pago
      async function runTest() {
        const r = await tkRpc('admin_ticket_gateway_test');
        if (!tkOn() || !form.isConnected) return;
        if (r?.ok && Array.isArray(r.rates)) { rates = r.rates; ratesAt = r.rates_at; payExamples(); }
        const conta = r?.account ? ` (conta ${r.account})` : '';
        const teste = r?.env === 'sandbox' ? ' Atenção: as credenciais são de teste, então os Pix gerados não valem dinheiro de verdade.' : '';
        if (r?.ok && r.pix === false) showTest('a-error', `O Mercado Pago aceitou as credenciais${conta}, mas a conta ainda não tem chave Pix cadastrada. Sem ela, o Pix não é gerado. Cadastre uma chave Pix no aplicativo do Mercado Pago (Pix → Minhas chaves) e teste de novo.`);
        else if (r?.ok) showTest('a-ok', `Tudo certo: o Mercado Pago aceitou as credenciais${conta}${r.pix === true ? ' e a conta aceita Pix' : ''}.${g.card_enabled ? (r.card === false ? ' Atenção: o cartão está ligado aqui, mas falta a Public Key nas variáveis do serviço de pagamento, então o formulário do cartão não abre.' : ' O cartão de crédito está ligado.') : ''}${teste}`);
        else if (r?.error === 'desligado') showTest('a-error', 'O pagamento ainda não foi ligado. Clique em “Ligar ao Mercado Pago”.');
        else if (r?.error === 'servico') showTest('a-error', 'O serviço de pagamento não respondeu. Tente de novo em instantes. Se continuar, confira no Easypanel se o serviço está no ar.');
        else if (r?.error === 'chave') showTest('a-error', 'O serviço de pagamento não reconheceu a chave guardada no banco. Clique em “Ligar de novo”.');
        else if (r?.error === 'token') showTest('a-error', 'O Mercado Pago recusou as credenciais guardadas no serviço. Confira o Access Token nas variáveis do serviço, no Easypanel.');
        else showTest('a-error', r?.detail ? `O teste não passou: ${String(r.detail).replace(/[.\s]+$/, '')}. Tente de novo em instantes.` : `O serviço de pagamento respondeu de um jeito inesperado (código ${r?.http ?? '?'}). Tente de novo em instantes.`);
      }
      // "Conferir agora": pergunta ao Mercado Pago como estão os juros das parcelas, sem mexer no resto da tela
      async function askRates(quiet) {
        const r = await tkRpc('admin_ticket_gateway_test');
        if (!tkOn() || !form.isConnected) return;
        if (r?.ok && Array.isArray(r.rates) && r.rates.length) { rates = r.rates; ratesAt = r.rates_at; payExamples(); if (!quiet) toast('Conferido com o Mercado Pago.'); return; }
        if (!quiet) toast(r?.error === 'desligado' ? 'Primeiro ligue o pagamento: clique em “Ligar ao Mercado Pago”.' : 'Não deu para conferir com o Mercado Pago agora. Tente de novo em instantes.', true);
      }
      form.querySelector('[data-rates-btn]').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Conferindo…';
        try { await askRates(false); } catch (err) { toast(errMsg(err), true); } finally {
          if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Conferir agora'; }
        }
      });
      // a tela abre com o que já estava guardado e confere por trás se isso tem mais de 6 horas (ou nunca foi conferido)
      if (g.linked && !test && (!ratesAt || Date.now() - Date.parse(ratesAt) > 6 * 3600e3)) askRates(true).catch(() => {});
      form.querySelector('[data-test-btn]').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Testando…';
        try { await runTest(); } catch (err) { if (form.isConnected) showTest('a-error', errMsg(err)); } finally {
          if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Testar'; }
        }
      });

      // "Ligar": o serviço de pagamento confere com o banco se quem pediu é admin e grava ele mesmo, no cofre
      // do banco, o endereço e a chave dele. A chave não passa por este navegador.
      form.querySelector('[data-link-btn]').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const label = btn.textContent;
        if (!SVC) { showTest('a-error', 'Falta o endereço do serviço de pagamento no arquivo js/config.js (pagamentoUrl).'); return; }
        const typed = dirty ? { mins: form.elements.pix_minutes.value, card: form.elements.card_enabled.checked, inst: form.elements.card_installments.value, buyer: form.elements.card_fee_buyer.value, pct: form.elements.card_fee_pct.value } : null;
        btn.disabled = true;
        btn.textContent = 'Ligando…';
        try {
          const { data: { session } } = await sb.auth.getSession();
          if (!session) { showTest('a-error', 'Sua sessão venceu. Saia e entre de novo no painel.'); return; }
          let st = 0, j = null;
          try {
            const res = await fetch(`${SVC}/parear`, { method: 'POST', headers: { authorization: `Bearer ${session.access_token}` } });
            st = res.status;
            j = await res.json().catch(() => null);
          } catch { st = 0; }
          if (!tkOn() || !form.isConnected) return;
          if (st === 200 && j?.ok) {
            const fresh = await tkLoadGateway();
            if (!tkOn() || !form.isConnected) return;
            render(fresh, { cls: 'a-hint', text: 'Ligado. Testando com o Mercado Pago…' });
            // o que a pessoa estava mudando volta para o formulário
            if (typed) { const f2 = mainEl().querySelector('form'); f2.elements.pix_minutes.value = typed.mins; f2.elements.card_enabled.checked = typed.card; f2.elements.card_installments.value = typed.inst; f2.elements.card_fee_buyer.value = typed.buyer; f2.elements.card_fee_pct.value = typed.pct; f2.elements.pix_minutes.dispatchEvent(new Event('input', { bubbles: true })); }
            mainEl().querySelector('[data-test-btn]')?.click();
            return;
          }
          showTest('a-error', {
            sessao: 'Sua sessão venceu. Saia e entre de novo no painel.',
            permissao: 'Seu usuário não tem permissão para ligar o pagamento.',
            configuracao: 'O serviço de pagamento ainda não está pronto: faltam variáveis no Easypanel (credenciais do Mercado Pago, chave ou endereço).',
            banco_antigo: 'O banco ainda não recebeu a atualização do pagamento. Rode o arquivo supabase/eventos.sql no Supabase e tente de novo.',
            banco: 'O banco não aceitou a ligação agora. Tente de novo em instantes.',
            muitas: 'Muitas tentativas seguidas. Espere um minuto e tente de novo.',
          }[j?.erro] || (st === 0 ? 'Não consegui falar com o serviço de pagamento. Confira no Easypanel se ele está no ar e tente de novo.' : `O serviço de pagamento respondeu de um jeito inesperado (código ${st}).`));
        } catch (err) {
          if (form.isConnected) showTest('a-error', errMsg(err));
        } finally {
          if (btn.isConnected) { btn.disabled = false; btn.textContent = label; }
        }
      });
    }

    if (tk.gateway) render(tk.gateway);
    else { main.innerHTML = `${tkBackBtn('Eventos e ingressos')}<p class="a-loading">Carregando…</p>`; main.querySelector('[data-back]').addEventListener('click', showTickets); }
    try {
      const before = JSON.stringify(tk.gateway);
      const g = await tkLoadGateway();
      if (!tkOn() || !main.isConnected) return;
      if (!g?.ok) throw new Error('Não foi possível abrir o pagamento.');
      if (!dirty && JSON.stringify(g) !== before) render(g);
    } catch (err) {
      if (!tkOn()) return;
      if (main.querySelector('form')) toast(errMsg(err), true);
      else { main.innerHTML = `${tkBackBtn('Eventos e ingressos')}<div class="a-empty">${esc(errMsg(err))}</div>`; main.querySelector('[data-back]').addEventListener('click', showTickets); }
    }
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
      closeTk();
      state.session = null;
      showAuth('email');
    } else if (event === 'TOKEN_REFRESHED' && session) {
      state.session = session;
    }
  });

  boot();
})();
