// =========================================================
// Chama Church: serviço do Google Drive do Criativo
//
// O que é: um programa pequeno que roda no Easypanel, ao lado do site. Ele mostra para o Criativo
// (chamachurch.com.br/criativo) as pastas e os arquivos do Google Drive. Quem fala com o Google é
// o rclone, que roda aqui dentro, escondido: de fora ninguém chega nele.
//
// Como funciona:
//   1. A página do Criativo pede uma pasta e manda junto a sessão de quem está logado.
//   2. Este serviço pergunta ao banco (função criativo_quem) se a sessão é de alguém do time.
//   3. Se for, pede a lista ao rclone e devolve só o necessário: nome, tipo, data, tamanho e o
//      endereço para abrir no Google Drive.
//
// Só leitura: o rclone é autorizado com "drive.readonly". Este serviço não apaga, não muda e não
// envia nada para o Drive. Abrir o arquivo continua sendo com a conta Google de cada pessoa.
//
// Configuração (variáveis do serviço no Easypanel):
//   DRIVE_TOKEN     a autorização do Google que o rclone gerou, em base64 (obrigatória)
//   DRIVE_CLIENT_ID e DRIVE_CLIENT_SECRET
//                   o "aplicativo" do Google do próprio Chama Church (criado no Google Cloud), com o qual a
//                   autorização acima foi gerada. Vazios: o aplicativo padrão do rclone, que é dividido com
//                   o mundo inteiro e o Google costuma bloquear ("rate_limit_exceeded").
//   SUPABASE_URL    endereço do banco do site (obrigatória)
//   SUPABASE_KEY    chave pública do banco, a mesma do js/config.js (obrigatória)
//   ORIGENS         endereços do site que podem chamar, separados por vírgula
//   DRIVE_QUEM      "admin" (padrão): só os admins do Criativo veem. "time": todo o time vê.
//   DRIVE_PASTA_ID  opcional: mostra só o que está dentro desta pasta do Drive (o código da pasta,
//                   que aparece no endereço dela). Vazio: o "Meu Drive" inteiro e os drives compartilhados.
// =========================================================
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const env = process.env;
const PORTA = Number(env.PORT) || 8080;
const SUPABASE_URL = (env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = env.SUPABASE_KEY || '';
const ORIGENS = (env.ORIGENS || 'https://chamachurch.com.br,https://www.chamachurch.com.br').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
const QUEM = env.DRIVE_QUEM === 'time' ? 'time' : 'admin';
const ID_OK = /^[A-Za-z0-9_-]{5,200}$/;
const PASTA_ID = ID_OK.test(env.DRIVE_PASTA_ID || '') ? env.DRIVE_PASTA_ID : '';
const RC_FORA = (env.RCLONE_RC || '').replace(/\/+$/, ''); // só nos testes: um rclone que já está rodando
const RC = RC_FORA || 'http://127.0.0.1:5572';
const RC_SENHA = crypto.randomBytes(24).toString('hex'); // senha do rclone: muda a cada vez que o serviço liga
const MAX_ITENS = 3000;

// a autorização do Google vem em base64 para não depender de aspas na tela de variáveis do Easypanel
function lerToken() {
  try {
    const txt = Buffer.from(env.DRIVE_TOKEN || '', 'base64').toString('utf8');
    const j = JSON.parse(txt);
    return j && typeof j.refresh_token === 'string' && j.refresh_token ? txt : '';
  } catch { return ''; }
}
const TOKEN = lerToken();
// o aplicativo do Google próprio: os dois valores andam juntos (só um deles não serve)
const APP_OK = /^[\x21-\x7e]{10,300}$/;
const APP_ID = APP_OK.test(env.DRIVE_CLIENT_ID || '') && APP_OK.test(env.DRIVE_CLIENT_SECRET || '') ? env.DRIVE_CLIENT_ID : '';
const APP_SEGREDO = APP_ID ? env.DRIVE_CLIENT_SECRET : '';
const faltando = [!SUPABASE_URL && 'SUPABASE_URL', !SUPABASE_KEY && 'SUPABASE_KEY', !TOKEN && !RC_FORA && 'DRIVE_TOKEN'].filter(Boolean);

/* ---------- rclone: roda aqui dentro, só para este serviço ---------- */
let vivo = !!RC_FORA, filho = null, quedas = 0, parando = false;
function ligarRclone() {
  if (RC_FORA || faltando.length || parando) return;
  filho = spawn('rclone', ['rcd', '--rc-addr', '127.0.0.1:5572', '--log-level', 'NOTICE'], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {
      PATH: env.PATH, HOME: env.HOME || '/tmp',
      RCLONE_CONFIG: '/notfound', // a configuração fica só na memória: o rclone não grava nada no disco do servidor
      RCLONE_RC_USER: 'criativo', RCLONE_RC_PASS: RC_SENHA,
      RCLONE_CONFIG_GDRIVE_TYPE: 'drive',
      RCLONE_CONFIG_GDRIVE_SCOPE: 'drive.readonly',
      RCLONE_CONFIG_GDRIVE_TOKEN: TOKEN,
      ...(APP_ID ? { RCLONE_CONFIG_GDRIVE_CLIENT_ID: APP_ID, RCLONE_CONFIG_GDRIVE_CLIENT_SECRET: APP_SEGREDO } : {}),
    },
  });
  const este = filho;
  filho.on('spawn', () => esperarRclone(este));
  filho.on('error', (e) => { vivo = false; console.error('rclone não ligou:', e.message); });
  filho.on('exit', (cod) => {
    vivo = false; filho = null;
    if (parando) return;
    const espera = Math.min(30000, 1000 * 2 ** Math.min(quedas++, 5));
    console.error(`rclone parou (código ${cod}). Ligando de novo em ${espera / 1000}s.`);
    setTimeout(ligarRclone, espera);
  });
}

// o rclone leva um instante para começar a atender: só conta como ligado depois de responder
async function esperarRclone(este) {
  for (let i = 0; i < 150 && filho === este && !parando; i++) {
    try {
      await rc('rc/noop', {});
      vivo = true;
      setTimeout(() => { if (vivo && filho === este) quedas = 0; }, 60000);
      return;
    } catch { await new Promise((ok) => setTimeout(ok, 200)); }
  }
}

async function rc(caminho, corpo) {
  const cab = { 'content-type': 'application/json' };
  if (!RC_FORA) cab.authorization = 'Basic ' + Buffer.from('criativo:' + RC_SENHA).toString('base64');
  const r = await fetch(`${RC}/${caminho}`, { method: 'POST', headers: cab, body: JSON.stringify(corpo), signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error((j && j.error) || `rclone respondeu ${r.status}`), { rclone: true });
  return j || {};
}

/* ---------- quem está pedindo: a sessão do Criativo, conferida no banco ---------- */
const sessoes = new Map(); // marca da sessão -> { ate, papel }
async function quem(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const marca = crypto.createHash('sha256').update(token).digest('hex'), agora = Date.now();
  const guardada = sessoes.get(marca);
  if (guardada && guardada.ate > agora) return guardada.papel ? { papel: guardada.papel } : null;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/criativo_quem`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, authorization: `Bearer ${SUPABASE_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ p_token: token }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`o banco respondeu ${r.status}`);
  const j = await r.json();
  const papel = j && j.ok === true && ['admin', 'editor', 'leitor'].includes(j.papel) ? j.papel : '';
  if (sessoes.size > 500) sessoes.clear();
  // quem entrou fica guardado por 1 minuto; sessão recusada, por 10 segundos
  sessoes.set(marca, { ate: agora + (papel ? 60000 : 10000), papel });
  return papel ? { papel } : null;
}

/* ---------- pastas e arquivos ---------- */
const ordem = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
const DESIGN = new Set(['psd', 'psb', 'ai', 'eps', 'indd', 'idml', 'fig', 'sketch', 'xd', 'cdr', 'afdesign', 'afphoto', 'afpub', 'prproj', 'aep', 'drp']);
const POR_EXT = {
  doc: 'doc', docx: 'doc', odt: 'doc', rtf: 'doc', txt: 'doc', md: 'doc', pages: 'doc',
  xls: 'planilha', xlsx: 'planilha', ods: 'planilha', csv: 'planilha', numbers: 'planilha',
  ppt: 'apresentacao', pptx: 'apresentacao', odp: 'apresentacao', key: 'apresentacao',
  zip: 'zip', rar: 'zip', '7z': 'zip', tar: 'zip', gz: 'zip',
  pdf: 'pdf', heic: 'imagem', raw: 'imagem', cr2: 'imagem', cr3: 'imagem', nef: 'imagem', arw: 'imagem', dng: 'imagem',
  mov: 'video', mp4: 'video', mkv: 'video', avi: 'video', mxf: 'video', wav: 'audio', mp3: 'audio', aif: 'audio', aiff: 'audio', m4a: 'audio',
};
// documentos do próprio Google: o rclone mostra com a extensão para a qual exportaria
const DO_GOOGLE = { docx: 'doc', xlsx: 'planilha', pptx: 'apresentacao', svg: 'desenho' };

function item(x, pasta) {
  const nomeCru = typeof x.Name === 'string' ? x.Name : '';
  if (!nomeCru) return null;
  const id = ID_OK.test(x.ID || '') ? x.ID : '';
  const ext = (/\.([A-Za-z0-9]{1,8})$/.exec(nomeCru) || [, ''])[1].toLowerCase();
  if (x.IsDir) return { n: nomeCru, c: (pasta ? pasta + '/' : '') + nomeCru, pasta: true, k: 'pasta', link: id ? `https://drive.google.com/drive/folders/${id}` : '' };
  const google = Number(x.Size) < 0 && !!DO_GOOGLE[ext];
  const mime = typeof x.MimeType === 'string' ? x.MimeType : '';
  let k = 'outro';
  if (google) k = DO_GOOGLE[ext];
  else if (DESIGN.has(ext)) k = 'design';
  else if (POR_EXT[ext]) k = POR_EXT[ext];
  else if (mime.startsWith('image/')) k = 'imagem';
  else if (mime.startsWith('video/')) k = 'video';
  else if (mime.startsWith('audio/')) k = 'audio';
  else if (mime === 'application/pdf') k = 'pdf';
  return {
    n: google ? nomeCru.slice(0, -(ext.length + 1)) : nomeCru,
    pasta: false, k, google,
    tam: Number(x.Size) >= 0 ? Number(x.Size) : null,
    mod: typeof x.ModTime === 'string' ? x.ModTime : null,
    link: !id ? '' : google ? `https://drive.google.com/open?id=${id}` : `https://drive.google.com/file/d/${id}/view`,
  };
}

// o caminho vem da página: só pedaços de nome, nunca ".." e nunca outro lugar que não o Drive
function caminhoOk(p) {
  if (typeof p !== 'string' || p.length > 1500) return null;
  if (p === '') return '';
  const partes = p.split('/');
  // eslint-disable-next-line no-control-regex
  if (partes.some((s) => s === '' || s === '.' || s === '..' || /[\u0000-\u001f\u007f]/.test(s))) return null;
  return partes.join('/');
}

let drivesEm = 0, drives = [];
async function compartilhados() {
  if (PASTA_ID) return [];
  if (Date.now() - drivesEm < 5 * 60000) return drives;
  try {
    const r = await rc('backend/command', { command: 'drives', fs: 'gdrive:' });
    drives = (Array.isArray(r.result) ? r.result : []).filter((d) => d && ID_OK.test(d.id || '') && typeof d.name === 'string')
      .map((d) => ({ id: d.id, n: d.name })).sort((a, b) => ordem.compare(a.n, b.n));
    drivesEm = Date.now();
  } catch (e) {
    // não deu para perguntar agora: fica com a última lista e tenta de novo em 15 segundos
    console.error('drives compartilhados:', e.message);
    drivesEm = Date.now() - 5 * 60000 + 15000;
  }
  return drives;
}

const listas = new Map(); // "drive|caminho" -> { em, itens, cortado }
async function listar(d, p, novo) {
  const chave = d + '|' + p, guardada = listas.get(chave);
  if (!novo && guardada && Date.now() - guardada.em < 30000) return guardada;
  // o lugar é montado aqui: da página só entram o código de um drive que este serviço mesmo listou e o caminho
  const fs = d ? `gdrive,team_drive=${d}:` : PASTA_ID ? `gdrive,root_folder_id=${PASTA_ID}:` : 'gdrive:';
  const r = await rc('operations/list', { fs, remote: p, opt: {} });
  const tudo = (Array.isArray(r.list) ? r.list : []).map((x) => item(x, p)).filter(Boolean);
  tudo.sort((a, b) => (a.pasta === b.pasta ? ordem.compare(a.n, b.n) : a.pasta ? -1 : 1));
  const res = { em: Date.now(), itens: tudo.slice(0, MAX_ITENS), cortado: tudo.length > MAX_ITENS };
  if (listas.size > 300) listas.clear();
  listas.set(chave, res);
  return res;
}

/* ---------- pedidos ---------- */
const pedidos = new Map(); // quem pediu (endereço) -> quantos neste minuto
setInterval(() => pedidos.clear(), 60000).unref();
function demais(req) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?';
  const n = (pedidos.get(ip) || 0) + 1;
  pedidos.set(ip, n);
  return n > 240;
}

function responder(req, res, status, corpo) {
  const origem = req.headers.origin;
  const cab = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', vary: 'Origin' };
  if (origem && ORIGENS.includes(origem)) {
    cab['access-control-allow-origin'] = origem;
    cab['access-control-allow-methods'] = 'POST, OPTIONS';
    cab['access-control-allow-headers'] = 'content-type';
    cab['access-control-max-age'] = '86400';
  }
  res.writeHead(status, cab);
  res.end(corpo === undefined ? '' : JSON.stringify(corpo));
}

function lerCorpo(req) {
  return new Promise((ok) => {
    let txt = '', grande = false;
    req.on('data', (c) => { if (grande) return; txt += c; if (txt.length > 8192) { grande = true; txt = ''; } });
    req.on('end', () => { if (grande) return ok(null); try { const j = JSON.parse(txt || '{}'); ok(j && typeof j === 'object' && !Array.isArray(j) ? j : null); } catch { ok(null); } });
    req.on('error', () => ok(null));
  });
}

const srv = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x').pathname.replace(/\/+$/, '') || '/';
    if (req.method === 'OPTIONS') return responder(req, res, 204);
    if (req.method === 'GET' && (url === '/' || url === '/saude')) {
      return responder(req, res, 200, { ok: true, servico: 'criativo-drive', rclone: vivo, configurado: !faltando.length, quem: QUEM, app: APP_ID ? 'proprio' : 'rclone' });
    }
    if (req.method !== 'POST' || url !== '/listar') return responder(req, res, 404, { ok: false, erro: 'nao_encontrado' });
    if (demais(req)) return responder(req, res, 429, { ok: false, erro: 'muitos_pedidos' });
    if (faltando.length) return responder(req, res, 503, { ok: false, erro: 'config' });

    const corpo = await lerCorpo(req);
    if (!corpo) return responder(req, res, 400, { ok: false, erro: 'pedido' });
    let eu;
    try { eu = await quem(corpo.token); } catch (e) { console.error('conferir a sessão:', e.message); return responder(req, res, 502, { ok: false, erro: 'banco' }); }
    if (!eu) return responder(req, res, 401, { ok: false, erro: 'sessao' });
    if (QUEM === 'admin' && eu.papel !== 'admin') return responder(req, res, 403, { ok: false, erro: 'permissao' });

    const p = caminhoOk(corpo.p === undefined ? '' : corpo.p);
    const d = corpo.d === undefined || corpo.d === '' ? '' : String(corpo.d);
    if (p === null || (d && !ID_OK.test(d))) return responder(req, res, 400, { ok: false, erro: 'pedido' });
    if (!vivo) return responder(req, res, 502, { ok: false, erro: 'drive' });
    const todos = await compartilhados();
    if (d && !todos.some((x) => x.id === d)) return responder(req, res, 404, { ok: false, erro: 'nao_encontrado' });

    let lista;
    try { lista = await listar(d, p, corpo.novo === true); } catch (e) {
      const sumiu = /not found|notFound|n[aã]o encontrad/i.test(e.message);
      if (!sumiu) console.error('listar:', e.message);
      return responder(req, res, sumiu ? 404 : 502, { ok: false, erro: sumiu ? 'nao_encontrado' : 'drive' });
    }
    const fora = { ok: true, itens: lista.itens };
    if (lista.cortado) fora.cortado = true;
    if (!d && !p) fora.drives = todos;
    return responder(req, res, 200, fora);
  } catch (e) {
    console.error('erro:', e.message);
    return responder(req, res, 500, { ok: false, erro: 'erro' });
  }
});

srv.listen(PORTA, () => {
  console.log(`Serviço do Drive do Criativo na porta ${PORTA}. Quem vê: ${QUEM === 'time' ? 'todo o time' : 'só admins'}.${PASTA_ID ? ' Preso a uma pasta.' : ''}`);
  if (faltando.length) console.error('Falta configurar: ' + faltando.join(', ') + '. Enquanto isso o serviço responde "config".');
  ligarRclone();
});

function parar() {
  parando = true;
  if (filho) filho.kill('SIGTERM');
  srv.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', parar);
process.on('SIGINT', parar);
