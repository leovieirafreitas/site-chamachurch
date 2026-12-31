// =========================================================
// Chama Church: serviço de pagamento dos ingressos (Mercado Pago)
//
// O que é: um programa pequeno que roda no Easypanel, ao lado do site. É o único lugar onde ficam as
// credenciais do Mercado Pago (nas variáveis do serviço). O site não vê as credenciais e o banco
// também não: quando precisa gerar um Pix ou saber se ele foi pago, o banco pede a este serviço.
//
// Como funciona:
//   1. A pessoa faz o pedido em chamachurch.com.br/eventos. O banco (Supabase) reserva os ingressos
//      e chama POST /pix aqui, com o código do pedido, o valor e os dados de quem compra.
//   2. Este serviço cria o pedido Pix no Mercado Pago (API de Orders) e devolve o "Pix copia e cola".
//   3. Para saber se foi pago, o banco chama GET /pedido/<código do Mercado Pago>. Só o que o
//      Mercado Pago responde aqui faz um pedido virar "pago".
//   4. Quando o Pix cai, o Mercado Pago avisa em POST /webhook/mercadopago. O aviso não é tratado
//      como verdade: ele só faz o banco perguntar de novo (passo 3). A assinatura do aviso é conferida.
//
// Cartão de crédito: os dados do cartão são digitados no formulário do próprio Mercado Pago, dentro da
// página do pedido. O site, o banco e este serviço nunca veem o número do cartão: recebem só um código
// descartável (token), que vale para uma cobrança. O banco chama POST /cartao com esse código e o número
// de parcelas, e este serviço cria a cobrança no Mercado Pago. Os juros do parcelamento são de quem compra
// (regra da conta do Mercado Pago): o valor mandado aqui é sempre o preço do ingresso.
//
// Quem pode chamar:
//   /pix, /cartao, /pedido e /conta   só o banco, com a chave PAGAMENTO_CHAVE (o banco guarda a chave no cofre).
//   /avisos                  também só com a chave: os últimos avisos do Mercado Pago que chegaram e se foram
//                            aceitos (sem segredo nenhum). Serve para conferir o webhook.
//   /parear                  um admin logado no painel do site. O serviço confere com o banco se é
//                            admin mesmo e grava no cofre do banco o endereço e a chave deste serviço.
//                            A chave vai direto do serviço para o banco: não passa pelo navegador.
//   /webhook/mercadopago     o Mercado Pago.
//   /saude                   qualquer um: diz só se o serviço está ligado e configurado (sem segredos).
//
// Nada fica guardado aqui: sem banco de dados e sem disco. Os pedidos moram no banco do site.
//
// Códigos de resposta: o Easypanel troca o corpo de toda resposta 5xx pela página de erro dele, e aí o
// motivo da recusa se perde no caminho. Por isso, o que o banco ou o admin precisam ler sai com 4xx:
//   424  o Mercado Pago (ou o banco do site) falhou ou recusou; o motivo vai em "erro"
//   409  falta configurar este serviço
// Só o aviso do Mercado Pago usa 503 (lá o que importa é o código: ele faz o Mercado Pago avisar de novo).
//
// Configuração (variáveis do serviço no Easypanel):
//   MP_ACCESS_TOKEN    Access Token de produção do Mercado Pago (obrigatória)
//   MP_PUBLIC_KEY      Public Key do Mercado Pago. É a parte pública da credencial: o formulário do cartão
//                      precisa dela no navegador de quem compra (ela só serve para gerar o código do cartão).
//                      O banco pega daqui (GET /conta) quando o admin liga o cartão. Sem ela, não há cartão.
//   MP_WEBHOOK_SECRET  "assinatura secreta" da tela de webhooks do Mercado Pago. Vazia: o aviso é
//                      aceito sem conferir a assinatura (ele só dispara uma consulta, nunca confirma nada).
//   PAGAMENTO_CHAVE    a chave que o banco apresenta ao chamar (obrigatória; texto longo e sorteado)
//   PAGAMENTO_URL      o endereço público deste serviço (https://...). É o que o banco passa a chamar.
//   SUPABASE_URL       endereço do banco do site (obrigatória)
//   SUPABASE_KEY       chave pública do banco, a mesma do js/config.js (obrigatória)
//   ORIGENS            endereços do site que podem chamar /parear, separados por vírgula
//   MP_API             só nos testes: um Mercado Pago de mentira
// =========================================================
import http from 'node:http';
import crypto from 'node:crypto';

// a hora em que este serviço ligou (aparece em /saude): depois de implantar, é por ela que se confere se o novo já entrou no ar
const DESDE = new Date().toISOString();

const env = process.env;
const PORTA = Number(env.PORT) || 8080;
const MP_API = (env.MP_API || 'https://api.mercadopago.com').replace(/\/+$/, '');
const MP_TOKEN = (env.MP_ACCESS_TOKEN || '').trim();
const MP_PUBLICA = (env.MP_PUBLIC_KEY || '').trim();
// só nos testes: em quanto tempo o serviço manda o banco conferir uma cobrança no cartão (ver "lembra")
const LEMBRETE_MS = Number(env.LEMBRETE_MS) > 0 ? Number(env.LEMBRETE_MS) : 25_000;
const MP_ASSINATURA = (env.MP_WEBHOOK_SECRET || '').trim();
const CHAVE = (env.PAGAMENTO_CHAVE || '').trim();
const ENDERECO = (env.PAGAMENTO_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_URL = (env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = env.SUPABASE_KEY || '';
const ORIGENS = (env.ORIGENS || 'https://chamachurch.com.br,https://www.chamachurch.com.br').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
// credencial de teste do Mercado Pago começa com TEST-; a de produção, com APP_USR-
const AMBIENTE = MP_TOKEN.startsWith('TEST-') ? 'sandbox' : 'producao';
const CHAVE_OK = CHAVE.length >= 32;
const PRONTO = !!MP_TOKEN && CHAVE_OK;

const ORDEM_OK = /^ORD[0-9A-Z]{8,60}$/;
const REF_OK = /^[A-Z0-9_-]{4,64}$/;
const EMAIL_OK = /^[^\s@]{1,64}@[^\s@]{1,120}\.[^\s@]{2,}$/;
const TOKEN_OK = /^[A-Za-z0-9_-]{16,128}$/;      // o código descartável do cartão
const METODO_OK = /^[a-z0-9_]{2,32}$/;           // a bandeira, como o Mercado Pago chama (visa, master, elo...)
const SESSAO_OK = /^[A-Za-z0-9:._-]{8,200}$/;    // identificação do aparelho que o formulário do Mercado Pago gera
// estados em que um pedido do Mercado Pago não recebe mais pagamento
const ENCERRADO = new Set(['canceled', 'expired', 'failed', 'refunded', 'charged_back']);

const registra = (...a) => console.log(new Date().toISOString(), ...a);

// ---------- ajuda ----------
function manda(res, status, obj, extra = {}) {
  const corpo = obj === undefined ? '' : JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra });
  res.end(corpo);
}
// o corpo do pedido, com limite de tamanho (64 KB chegam e sobram)
async function corpo(req, limite = 64 * 1024) {
  const partes = [];
  let total = 0;
  for await (const p of req) {
    total += p.length;
    if (total > limite) throw Object.assign(new Error('corpo grande demais'), { http: 413 });
    partes.push(p);
  }
  return Buffer.concat(partes).toString('utf8');
}
const json = (txt) => { try { return JSON.parse(txt); } catch { return null; } };
// compara dois segredos sem dar pista pelo tempo de resposta
function igual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}
const portador = (req) => { const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || ''); return m ? m[1].trim() : ''; };
const doBanco = (req) => CHAVE_OK && igual(portador(req), CHAVE);
const reais = (centavos) => (centavos / 100).toFixed(2);
const centavos = (texto) => { const n = Number(texto); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0; };
const limpo = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// freio simples para os endereços abertos (aviso e parear): no máximo N chamadas por minuto de cada origem
const contagem = new Map();
function muitas(req, n) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const agora = Date.now();
  const c = contagem.get(ip);
  if (!c || agora - c.desde > 60_000) { contagem.set(ip, { desde: agora, n: 1 }); return false; }
  c.n += 1;
  return c.n > n;
}
setInterval(() => { const agora = Date.now(); for (const [k, c] of contagem) if (agora - c.desde > 120_000) contagem.delete(k); }, 60_000).unref();

// ---------- Mercado Pago ----------
// prazo: quanto esperar o Mercado Pago, em milissegundos (sempre menos do que o banco espera por este serviço)
async function mp(metodo, caminho, dados, idem, prazo = 9000, extra = {}) {
  try {
    const r = await fetch(MP_API + caminho, {
      method: metodo,
      headers: { authorization: 'Bearer ' + MP_TOKEN, accept: 'application/json', ...(dados ? { 'content-type': 'application/json' } : {}), ...(idem ? { 'x-idempotency-key': idem } : {}), ...extra },
      body: dados ? JSON.stringify(dados) : undefined,
      signal: AbortSignal.timeout(prazo),
    });
    const txt = await r.text();
    return { status: r.status, j: json(txt) };
  } catch (e) {
    return { status: 0, j: null, falha: e && e.name === 'TimeoutError' ? 'o Mercado Pago demorou para responder' : 'não consegui falar com o Mercado Pago' };
  }
}
// o motivo de uma recusa, curto e sem dado de ninguém, para o admin entender
function motivo(r, pix = false) {
  if (r.status === 0) return r.falha;
  const j = r.j || {};
  const pg = (j.data || j).transactions?.payments?.[0] || {};
  const partes = [];
  for (const e of Array.isArray(j.errors) ? j.errors : []) partes.push([e.code, e.message, ...(Array.isArray(e.details) ? e.details : [])].filter(Boolean).join(' '));
  if (j.message && !partes.length) partes.push(String(j.message));
  let txt = `Mercado Pago respondeu ${r.status}` + (partes.length ? ': ' + limpo(partes.join(' | '), 300) : '');
  if (r.status === 401 || r.status === 403) txt += '. As credenciais guardadas no serviço foram recusadas.';
  // sem chave Pix na conta, a API de Orders responde só "processing_error"
  else if (pix && (pg.status_detail === 'processing_error' || /processing_error|13253|key enabled/i.test(txt))) txt += '. Confira se a conta do Mercado Pago tem uma chave Pix cadastrada.';
  return txt;
}

// ---------- banco do site ----------
async function banco(funcao, dados, jwt) {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${funcao}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, authorization: 'Bearer ' + (jwt || SUPABASE_KEY), 'content-type': 'application/json' },
      body: JSON.stringify(dados),
      signal: AbortSignal.timeout(20_000),
    });
    return { status: r.status, j: json(await r.text()) };
  } catch {
    return { status: 0, j: null };
  }
}

// ---------- o que o banco pede ----------
// gera o Pix de um pedido
async function criarPix(req, res) {
  const b = json(await corpo(req)) || {};
  const ref = String(b.ref || '').toUpperCase();
  const valor = Number(b.cents);
  const email = limpo(b.email, 128);
  if (!REF_OK.test(ref)) return manda(res, 400, { ok: false, erro: 'Pedido sem código.' });
  if (!Number.isInteger(valor) || valor < 1 || valor > 999_999_999) return manda(res, 400, { ok: false, erro: 'Valor do pedido inválido.' });
  if (!EMAIL_OK.test(email)) return manda(res, 400, { ok: false, erro: 'E-mail de quem compra inválido.' });
  // o Mercado Pago aceita prazo de 30 minutos a 30 dias no Pix
  const minutos = Math.min(Math.max(Math.ceil(Number(b.minutes) || 30), 30), 43_200);
  const cpf = String(b.cpf || '').replace(/\D/g, '');
  const tentativa = Number.isInteger(b.try) && b.try >= 0 ? b.try : 0;
  const nome = limpo(b.first_name, 60), sobrenome = limpo(b.last_name, 60), descricao = limpo(b.description, 120);

  const pedido = {
    type: 'online',
    external_reference: ref,
    processing_mode: 'automatic',
    total_amount: reais(valor),
    ...(descricao ? { description: descricao } : {}),
    transactions: { payments: [{ amount: reais(valor), payment_method: { id: 'pix', type: 'bank_transfer' }, expiration_time: `PT${minutos}M` }] },
    payer: { email, ...(nome ? { first_name: nome } : {}), ...(sobrenome ? { last_name: sobrenome } : {}), ...(cpf.length === 11 ? { identification: { type: 'CPF', number: cpf } } : {}) },
  };
  // a mesma tentativa do mesmo pedido nunca gera dois Pix (se a resposta se perder no caminho, a repetição devolve o mesmo)
  const r = await mp('POST', '/v1/orders', pedido, `ingresso-${ref}-${tentativa}`);
  const o = r.j || {};
  const pg = o.transactions?.payments?.[0] || {};
  const pix = pg.payment_method?.qr_code || '';
  if (r.status >= 200 && r.status < 300 && o.id && pix) {
    registra('pix', ref, 'criado', o.id);
    return manda(res, 200, { ok: true, id: String(o.id), payment_id: String(pg.id || ''), pix: String(pix), status: o.status || '', status_detail: o.status_detail || '', expires_at: pg.date_of_expiration || '', env: AMBIENTE });
  }
  const txt = motivo(r, true);
  registra('pix', ref, 'recusado', r.status, txt);
  return manda(res, 424, { ok: false, mp: r.status, erro: txt });
}

// o pedido dentro da resposta do Mercado Pago (numa recusa ele vem em "data", ao lado de "errors")
const pedidoDe = (j) => (j && j.data && j.data.id ? j.data : j && j.id ? j : null);

// Encerra no Mercado Pago um pedido que ainda não foi pago (o Pix aberto de quem decidiu pagar no cartão).
// Devolve 'encerrado' (não recebe mais pagamento), 'pago' (o Pix já tinha sido pago) ou 'incerto'.
async function encerra(id) {
  const c = await mp('POST', `/v1/orders/${id}/cancel`, null, 'cancela-' + id, 6000);
  const o = pedidoDe(c.j);
  if (c.status >= 200 && c.status < 300 && o && ENCERRADO.has(o.status)) return 'encerrado';
  // não cancelou: vê como o pedido está de verdade
  const g = await mp('GET', '/v1/orders/' + id, null, null, 6000);
  if (g.status === 404) return 'encerrado';
  if (g.status !== 200 || !g.j) return 'incerto';
  if (g.j.status === 'processed') return 'pago';
  return ENCERRADO.has(g.j.status) ? 'encerrado' : 'incerto';
}

// Rede de segurança do cartão. Um tempo depois de uma cobrança que o Mercado Pago não recusou, o serviço
// manda o banco conferir aquele pedido. No caminho normal o banco já sabe (foi ele que pediu a cobrança)
// e isso não muda nada. Serve para o caso raro de a resposta se perder entre este serviço e o banco:
// o cartão foi cobrado e o banco não ficou sabendo. Com o lembrete, o banco descobre e entrega os ingressos.
function lembra(id, ref) {
  setTimeout(() => { banco('ticket_gateway_webhook', { id, ref }).then((r) => registra('lembrete', id, r.status)); }, LEMBRETE_MS).unref();
}

// cobra um pedido no cartão de crédito
async function criarCartao(req, res) {
  const b = json(await corpo(req)) || {};
  const ref = String(b.ref || '').toUpperCase();
  const valor = Number(b.cents);
  const email = limpo(b.email, 128);
  const token = String(b.token || '');
  const metodo = String(b.method || '').toLowerCase();
  const parcelas = Number(b.installments);
  const antigo = String(b.cancel || '').toUpperCase();
  const sessao = String(b.device || '');
  if (!REF_OK.test(ref)) return manda(res, 400, { ok: false, erro: 'Pedido sem código.' });
  if (!Number.isInteger(valor) || valor < 1 || valor > 999_999_999) return manda(res, 400, { ok: false, erro: 'Valor do pedido inválido.' });
  if (!EMAIL_OK.test(email)) return manda(res, 400, { ok: false, erro: 'E-mail de quem compra inválido.' });
  if (!TOKEN_OK.test(token)) return manda(res, 400, { ok: false, erro: 'Faltou o código do cartão.' });
  if (!METODO_OK.test(metodo)) return manda(res, 400, { ok: false, erro: 'Bandeira do cartão inválida.' });
  if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > 24) return manda(res, 400, { ok: false, erro: 'Número de parcelas inválido.' });
  if (antigo && !ORDEM_OK.test(antigo)) return manda(res, 400, { ok: false, erro: 'Código do Pix anterior inválido.' });
  const tentativa = Number.isInteger(b.try) && b.try >= 0 ? b.try : 0;
  const nome = limpo(b.first_name, 60), sobrenome = limpo(b.last_name, 60), descricao = limpo(b.description, 120);
  // documento do titular do cartão (o formulário pede); se não veio, o CPF de quem compra
  const doc = String(b.doc || '').replace(/\D/g, '') || String(b.cpf || '').replace(/\D/g, '');

  // 1. Um Pix aberto do mesmo pedido sai antes de o cartão ser cobrado, para ninguém pagar duas vezes.
  if (antigo) {
    const fim = await encerra(antigo);
    if (fim === 'pago') { registra('cartao', ref, 'o Pix já estava pago', antigo); return manda(res, 200, { ok: true, status: 'ja_pago', id: antigo, env: AMBIENTE }); }
    if (fim !== 'encerrado') return manda(res, 424, { ok: false, erro: 'Não deu para encerrar o Pix deste pedido no Mercado Pago antes de cobrar o cartão. Nada foi cobrado.' });
  }

  // 2. A cobrança. O valor vem do banco: o preço do ingresso, mais a taxa do cartão quando o admin escolheu
  // que ela fica com quem compra. Os juros das parcelas quem soma é o Mercado Pago, conforme a conta da igreja.
  const pedido = {
    type: 'online',
    external_reference: ref,
    processing_mode: 'automatic',
    capture_mode: 'automatic_async',
    total_amount: reais(valor),
    ...(descricao ? { description: descricao } : {}),
    transactions: { payments: [{ amount: reais(valor), payment_method: { id: metodo, type: 'credit_card', token, installments: parcelas } }] },
    payer: { email, ...(nome ? { first_name: nome } : {}), ...(sobrenome ? { last_name: sobrenome } : {}), ...(doc.length === 11 || doc.length === 14 ? { identification: { type: doc.length === 14 ? 'CNPJ' : 'CPF', number: doc } } : {}) },
  };
  // a mesma tentativa do mesmo pedido nunca cobra duas vezes: a chave é sempre a mesma
  const idem = `ingresso-${ref}-c${tentativa}`;
  const extra = SESSAO_OK.test(sessao) ? { 'x-meli-session-id': sessao } : {};
  let r = await mp('POST', '/v1/orders', pedido, idem, 15_000, extra);
  // Sem resposta, ou erro do lado do Mercado Pago: repete o MESMO pedido com a MESMA chave. Se o primeiro
  // chegou lá, o Mercado Pago devolve o resultado dele em vez de cobrar de novo.
  if (r.status === 0 || r.status >= 500) r = await mp('POST', '/v1/orders', pedido, idem, 12_000, extra);

  const o = pedidoDe(r.j);
  if (o) {
    const pg = o.transactions?.payments?.[0] || {};
    const estado = String(o.status || '');
    const detalhe = limpo(pg.status_detail || o.status_detail || '', 60);
    registra('cartao', ref, estado, detalhe, o.id, parcelas + 'x');
    if (!ENCERRADO.has(estado)) lembra(String(o.id), ref);
    return manda(res, 200, {
      ok: true, id: String(o.id), ref: String(o.external_reference || ''), payment_id: String(pg.id || ''), status: estado, status_detail: detalhe,
      total_cents: centavos(o.total_amount), paid_cents: centavos(o.total_paid_amount),
      installments: Number(pg.payment_method?.installments) || parcelas, method: limpo(pg.payment_method?.id || metodo, 32), env: AMBIENTE,
    });
  }
  const txt = motivo(r);
  registra('cartao', ref, 'sem pedido', r.status, txt);
  if (r.status === 401 || r.status === 403) return manda(res, 424, { ok: false, mp: r.status, erro: txt });
  // a mesma chave já foi usada com outro cartão: uma tentativa anterior chegou ao Mercado Pago e o resultado dela não é conhecido aqui
  if (r.status === 409) return manda(res, 424, { ok: false, incerto: true, mp: 409, erro: txt });
  if (r.status >= 400 && r.status < 500) {
    // o Mercado Pago recusou antes de criar a cobrança (código do cartão vencido, parcela que não existe...): nada foi cobrado
    const cod = limpo((Array.isArray(r.j?.errors) && r.j.errors[0]?.code) || r.j?.error || r.j?.code || '', 60);
    return manda(res, 200, { ok: true, id: '', status: 'failed', status_detail: cod || 'recusado', erro: txt, env: AMBIENTE });
  }
  // não deu para saber se o Mercado Pago recebeu o pedido
  return manda(res, 424, { ok: false, incerto: true, mp: r.status, erro: txt });
}

// como está um pedido no Mercado Pago
async function verPedido(res, id) {
  if (!ORDEM_OK.test(id)) return manda(res, 400, { ok: false, erro: 'Código de pedido inválido.' });
  const r = await mp('GET', '/v1/orders/' + id, null, null, 6000);
  if (r.status === 404) return manda(res, 404, { ok: false, mp: 404, erro: 'O Mercado Pago não conhece esse pedido.' });
  if (r.status !== 200 || !r.j) return manda(res, 424, { ok: false, mp: r.status, erro: motivo(r) });
  const o = r.j;
  const pg = o.transactions?.payments?.[0] || {};
  return manda(res, 200, {
    ok: true, id: String(o.id || id), ref: String(o.external_reference || ''), status: String(o.status || ''), status_detail: String(o.status_detail || ''),
    total_cents: centavos(o.total_amount), paid_cents: centavos(o.total_paid_amount), payment_id: String(pg.id || ''),
    paid_at: String(pg.date_approved || pg.date_last_updated || o.last_updated_date || ''), env: AMBIENTE,
    // forma de pagamento (bank_transfer = Pix, credit_card = cartão), parcelas, bandeira e o motivo de uma recusa
    type: String(pg.payment_method?.type || ''), method: limpo(pg.payment_method?.id || '', 32),
    installments: Number(pg.payment_method?.installments) || 0, pay_detail: limpo(pg.status_detail || '', 60),
  });
}

// Quanto o Mercado Pago soma para quem compra em cada número de parcelas (taxa 0 = sem juros: quem paga
// esse custo é a conta da igreja). Quem decide isso é a configuração da conta, no painel do Mercado Pago;
// aqui o serviço só pergunta como está, com um valor de exemplo de R$ 100. Usa a Public Key, que é pública.
async function tabelaJuros() {
  if (!MP_PUBLICA) return null;
  for (const meio of ['master', 'visa']) {
    try {
      const r = await fetch(`${MP_API}/v1/payment_methods/installments?public_key=${encodeURIComponent(MP_PUBLICA)}&amount=100&payment_method_id=${meio}`,
        { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6000) });
      const j = json(await r.text());
      const plano = Array.isArray(j) ? j.find((m) => m && m.payment_type_id === 'credit_card' && Array.isArray(m.payer_costs) && m.payer_costs.length) : null;
      if (!plano) continue;
      const lista = [];
      for (const c of plano.payer_costs) {
        const n = Number(c && c.installments), taxa = Number(c && c.installment_rate);
        if (Number.isInteger(n) && n >= 1 && n <= 12 && Number.isFinite(taxa) && taxa >= 0 && taxa < 1000) lista.push({ n, taxa: Math.round(taxa * 100) / 100 });
      }
      if (lista.length) return lista.sort((a, b) => a.n - b.n);
    } catch { /* tenta a outra bandeira */ }
  }
  return null;
}

// as credenciais valem? a conta aceita Pix? como estão os juros das parcelas? (botão "Testar" do admin)
async function verConta(res) {
  const eu = await mp('GET', '/users/me');
  if (eu.status === 401 || eu.status === 403) return manda(res, 200, { ok: false, erro: 'token', mp: eu.status });
  if (eu.status !== 200 || !eu.j) return manda(res, 424, { ok: false, mp: eu.status, erro: motivo(eu) });
  const [meios, juros] = await Promise.all([mp('GET', '/v1/payment_methods'), tabelaJuros()]);
  const pix = Array.isArray(meios.j) ? meios.j.some((m) => m && m.id === 'pix' && m.status === 'active') : null;
  // public_key: o banco guarda para entregar ao formulário do cartão (é a parte pública da credencial)
  // juros: [{ n, taxa }], o que o Mercado Pago soma para quem compra em cada número de parcelas (null = não deu para saber)
  return manda(res, 200, { ok: true, env: AMBIENTE, conta: limpo(eu.j.nickname || eu.j.first_name || '', 80), pix, cartao: !!MP_PUBLICA, public_key: MP_PUBLICA, juros });
}

// ---------- parear: um admin do site liga o banco a este serviço ----------
async function parear(req, res, cors) {
  if (muitas(req, 20)) return manda(res, 429, { ok: false, erro: 'muitas' }, cors);
  const jwt = portador(req);
  if (!jwt) return manda(res, 401, { ok: false, erro: 'sessao' }, cors);
  if (!PRONTO || !ENDERECO || !SUPABASE_URL || !SUPABASE_KEY) return manda(res, 409, { ok: false, erro: 'configuracao' }, cors);
  // quem grava é o banco, em nome da pessoa: se ela não for admin do site, o banco recusa
  const r = await banco('admin_ticket_gateway_save', { p: { service_url: ENDERECO, service_key: CHAVE } }, jwt);
  if (r.status === 200 && r.j && r.j.ok === true) { registra('parear', 'ok'); return manda(res, 200, { ok: true }, cors); }
  if (r.status === 401 || r.status === 403 || (r.j && r.j.error === 'permissao')) return manda(res, 403, { ok: false, erro: 'permissao' }, cors);
  const motivoBanco = r.j && (r.j.error || r.j.message || r.j.code);
  registra('parear', 'falhou', r.status, motivoBanco);
  // o banco achou ruim o endereço ou a chave deste serviço: é configuração daqui (PAGAMENTO_URL, PAGAMENTO_CHAVE)
  if (r.status === 200 && r.j && (r.j.error === 'endereco' || r.j.error === 'chave')) return manda(res, 409, { ok: false, erro: 'configuracao' }, cors);
  // banco ainda com as funções da época do PagBank (falta rodar o eventos.sql novo): a função não existe ou responde com os erros antigos
  const antigo = r.status === 404 || (r.status === 200 && r.j && ['ambiente', 'token', 'aviso', 'prazo'].includes(r.j.error));
  return manda(res, antigo ? 409 : 424, { ok: false, erro: antigo ? 'banco_antigo' : 'banco' }, cors);
}

// ---------- aviso do Mercado Pago ----------
// A assinatura vem em x-signature ("ts=...,v1=..."). O v1 é um HMAC-SHA256 do texto
// "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" com a assinatura secreta da tela de webhooks.
// Devolve de que jeito a conta bateu (texto) ou '' se não bateu de jeito nenhum.
function assinaturaOk(req, ids) {
  const partes = Object.fromEntries(String(req.headers['x-signature'] || '').split(',').map((p) => p.split('=').map((s) => s.trim())).filter((p) => p.length === 2));
  if (!partes.ts || !/^[0-9a-f]{64}$/i.test(partes.v1 || '')) return '';
  const pedido = String(req.headers['x-request-id'] || '');
  const bate = (id, comPedido) => {
    const texto = (id ? `id:${id};` : '') + (comPedido && pedido ? `request-id:${pedido};` : '') + `ts:${partes.ts};`;
    const feito = crypto.createHmac('sha256', MP_ASSINATURA).update(texto).digest('hex');
    return crypto.timingSafeEqual(Buffer.from(feito), Buffer.from(partes.v1.toLowerCase()));
  };
  // o jeito da documentação vem primeiro: o código (em minúsculas quando tem letras), o x-request-id e o ts.
  // Os outros jeitos cobrem as variações do próprio Mercado Pago (código como veio, código que só veio no corpo,
  // aviso sem código). Todos exigem a assinatura secreta: sem ela, nenhum bate.
  for (const [nome, id] of ids) {
    if (!id) continue;
    if (bate(id.toLowerCase(), true)) return `${nome} em minúsculas`;
    if (bate(id, true)) return `${nome} como veio`;
  }
  if (bate('', true)) return 'sem código';
  return '';
}
// os últimos avisos que chegaram (só em memória e sem segredo nenhum): por aqui dá para conferir se o aviso do
// Mercado Pago está chegando e sendo aceito. Quem lê é só o banco/admin, com a chave (GET /avisos).
const ultimosAvisos = [];
const ultimosPedidos = [];
function anota(a) {
  ultimosAvisos.unshift({ quando: new Date().toISOString(), ...a });
  if (ultimosAvisos.length > 20) ultimosAvisos.length = 20;
}
async function aviso(req, res, url) {
  if (muitas(req, 300)) return manda(res, 429, { ok: false });
  const b = json(await corpo(req)) || {};
  const idEndereco = String(url.searchParams.get('data.id') || url.searchParams.get('id') || '');
  const idCorpo = String(b.data?.id || '');
  const dataId = idEndereco || idCorpo;
  const tipo = String(url.searchParams.get('type') || url.searchParams.get('topic') || b.type || '');
  const nota = {
    tipo: limpo(tipo, 40), acao: limpo(b.action, 60), id: limpo(dataId, 80),
    veio: { assinatura: !!req.headers['x-signature'], pedido: !!req.headers['x-request-id'], endereco: [...url.searchParams.keys()].slice(0, 8), corpo: Object.keys(b).slice(0, 12) },
  };
  if (MP_ASSINATURA) {
    const como = assinaturaOk(req, [['código do endereço', idEndereco], ['código do corpo', idCorpo === idEndereco ? '' : idCorpo]]);
    if (!como) {
      registra('aviso', 'assinatura recusada', tipo);
      anota({ ...nota, assinatura: 'recusada', resposta: 401 });
      return manda(res, 401, { ok: false });
    }
    nota.assinatura = 'confere (' + como + ')';
  } else nota.assinatura = 'não conferida (falta MP_WEBHOOK_SECRET)';
  const id = dataId.toUpperCase();
  // só interessa aviso de pedido (Order) com código de verdade; o resto (inclusive o teste do painel) recebe "ok"
  if (tipo !== 'order' || !ORDEM_OK.test(id)) { anota({ ...nota, resposta: 200, repassado: false }); return manda(res, 200, { ok: true }); }
  const ref = String(b.data?.external_reference || '').toUpperCase();
  const r = await banco('ticket_gateway_webhook', { id, ref: REF_OK.test(ref) ? ref : '' });
  registra('aviso', id, r.status === 200 ? 'repassado' : `banco respondeu ${r.status}`);
  anota({ ...nota, resposta: r.status === 200 ? 200 : 503, repassado: r.status === 200, banco: r.status });
  // se o banco não respondeu, devolve erro: o Mercado Pago avisa de novo mais tarde
  return manda(res, r.status === 200 ? 200 : 503, { ok: r.status === 200 });
}

// ---------- servidor ----------
const srv = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname.replace(/\/+$/, '') || '/';
    const origem = String(req.headers.origin || '').replace(/\/+$/, '');
    const cors = ORIGENS.includes(origem) ? { 'access-control-allow-origin': origem, vary: 'Origin' } : {};
    // o que chegou e o que foi respondido (sem endereço completo, sem cabeçalho e sem corpo): aparece em /avisos
    if (p !== '/saude' && p !== '/avisos') {
      res.on('finish', () => {
        ultimosPedidos.unshift({ quando: new Date().toISOString(), metodo: req.method, caminho: p.slice(0, 80), resposta: res.statusCode, de: limpo(req.headers['user-agent'], 40) });
        if (ultimosPedidos.length > 30) ultimosPedidos.length = 30;
      });
    }

    if (req.method === 'OPTIONS') {
      return manda(res, 204, undefined, { ...cors, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '600' });
    }
    if (req.method === 'GET' && p === '/saude') {
      return manda(res, 200, { ok: true, desde: DESDE, mercadopago: !!MP_TOKEN, ambiente: MP_TOKEN ? AMBIENTE : '', cartao: !!MP_PUBLICA, chave: CHAVE_OK, assinatura: !!MP_ASSINATURA, banco: !!(SUPABASE_URL && SUPABASE_KEY), endereco: !!ENDERECO }, cors);
    }
    if (req.method === 'POST' && (p === '/webhook/mercadopago' || p === '/webhook')) return await aviso(req, res, url);
    if (req.method === 'POST' && p === '/parear') return await parear(req, res, cors);

    // daqui para baixo, só o banco
    if (p === '/pix' || p === '/cartao' || p === '/conta' || p === '/avisos' || p.startsWith('/pedido/')) {
      if (!doBanco(req)) return manda(res, 401, { ok: false, erro: 'chave' });
      if (req.method === 'GET' && p === '/avisos') return manda(res, 200, { ok: true, desde: DESDE, assinatura: !!MP_ASSINATURA, avisos: ultimosAvisos, pedidos: ultimosPedidos });
      if (!MP_TOKEN) return manda(res, 409, { ok: false, erro: 'O serviço de pagamento está sem as credenciais do Mercado Pago.' });
      if (req.method === 'POST' && p === '/pix') return await criarPix(req, res);
      if (req.method === 'POST' && p === '/cartao') return await criarCartao(req, res);
      if (req.method === 'GET' && p === '/conta') return await verConta(res);
      if (req.method === 'GET' && p.startsWith('/pedido/')) return await verPedido(res, decodeURIComponent(p.slice('/pedido/'.length)).toUpperCase());
    }
    return manda(res, 404, { ok: false, erro: 'nada aqui' });
  } catch (e) {
    registra('erro', e && e.message);
    if (!res.headersSent) manda(res, e && e.http ? e.http : 500, { ok: false, erro: 'erro' });
    else res.end();
  }
});
srv.listen(PORTA, () => {
  registra(`serviço de pagamento na porta ${PORTA}`, JSON.stringify({ mercadopago: !!MP_TOKEN, ambiente: AMBIENTE, chave: CHAVE_OK, assinatura: !!MP_ASSINATURA, banco: !!SUPABASE_URL, endereco: !!ENDERECO }));
});
for (const sinal of ['SIGTERM', 'SIGINT']) process.on(sinal, () => srv.close(() => process.exit(0)));
