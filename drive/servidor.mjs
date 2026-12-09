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
//   3. Se for, confere o que essa pessoa pode ver (cada pessoa do time pode ter as suas pastas),
//      pede a lista ao rclone e devolve só o necessário: nome, tipo, data, tamanho e o endereço
//      para abrir no Google Drive.
//   4. Junto com a lista vai um "bilhete" daquela pasta. É com ele que a página mostra as miniaturas,
//      abre a imagem ou o vídeo e baixa o arquivo, tudo por aqui, sem a pessoa precisar entrar no
//      Google. O bilhete vale só para aquela pessoa e aquela pasta, e a cada uso a sessão é conferida de novo.
//   5. A página também pode procurar uma pasta pelo nome, perguntar onde fica uma pasta a partir do
//      endereço dela no Google Drive (é assim que o cartão de um material abre a pasta da arte) e
//      perguntar quanto espaço do Drive já foi usado. Sempre com a sessão e com a mesma regra de quem vê o quê.
//
// Só leitura: a autorização do Google é "drive.readonly". Este serviço não apaga, não muda e não
// envia nada para o Drive.
//
// Nada fica guardado no servidor: o arquivo passa direto do Google para o navegador de quem pediu,
// sem ser gravado em disco (nem o rclone grava: a configuração dele fica só na memória).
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
//   DRIVE_PADRAO    o que vê quem é do time e ainda não teve as pastas escolhidas por um admin:
//                   "tudo" (padrão) ou "nada". Os admins sempre veem tudo.
//   DRIVE_PASTA_ID  opcional: mostra só o que está dentro desta pasta do Drive (o código da pasta,
//                   que aparece no endereço dela). Vazio: o "Meu Drive" inteiro e os drives compartilhados.
// =========================================================
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { Readable, pipeline } from 'node:stream';
import zlib from 'node:zlib';

// a hora em que este serviço ligou (aparece em /saude): depois de implantar, é por ela que se confere se o novo já entrou no ar
const DESDE = new Date().toISOString();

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
const PADRAO = env.DRIVE_PADRAO === 'nada' ? 'nada' : 'tudo';
// só nos testes: um Google de mentira (vale apenas junto com o rclone de fora, que também é só de teste)
const GOOGLE_TESTE = RC_FORA ? (env.GOOGLE_TESTE || '').replace(/\/+$/, '') : '';
const G_API = GOOGLE_TESTE || 'https://www.googleapis.com';
const G_TOKEN = GOOGLE_TESTE ? GOOGLE_TESTE + '/token' : 'https://oauth2.googleapis.com/token';
const MAX_MINI = 8 * 1024 * 1024; // uma miniatura maior que isto não é miniatura
const MAX_FLUXOS = 32;            // arquivos passando ao mesmo tempo (ver e baixar)
// baixar a pasta inteira (um .zip montado na hora): até onde vai
const MAX_ZIP_ARQS = 2000, MAX_ZIP_BYTES = (RC_FORA && Number(env.ZIP_MAX_BYTES)) || 3.5 * 1024 ** 3, MAX_ZIPS = 4; // (o limite menor é só para os testes)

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
// ver e baixar por aqui: precisa do aplicativo do Google próprio (é com ele que este serviço renova a autorização)
const RENOVAR = TOKEN ? JSON.parse(TOKEN).refresh_token : '';
const MIDIA = !!(RENOVAR && APP_ID);
// relé de vídeo (opcional): um serviço pequeno numa rede perto de quem assiste (Cloudflare Workers). Quem assiste
// pega o vídeo por ele, direto do Google, sem passar por este servidor. Ele pergunta aqui, a cada vídeo, se pode
// (com a chave abaixo), e este serviço confere o bilhete, a sessão e a permissão como sempre.
const RELE_URL = (env.RELE_URL || '').trim().replace(/\/+$/, '');
const RELE_CHAVE = /^[\x21-\x7e]{32,200}$/.test(env.RELE_CHAVE || '') ? env.RELE_CHAVE : '';
const RELE = MIDIA && RELE_CHAVE && (/^https:\/\/[a-z0-9.-]+$/i.test(RELE_URL) || (RC_FORA && /^http:\/\/localhost:\d+$/.test(RELE_URL))) ? RELE_URL : '';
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

async function rc(caminho, corpo, espera = 30000) {
  const cab = { 'content-type': 'application/json' };
  if (!RC_FORA) cab.authorization = 'Basic ' + Buffer.from('criativo:' + RC_SENHA).toString('base64');
  const r = await fetch(`${RC}/${caminho}`, { method: 'POST', headers: cab, body: JSON.stringify(corpo), signal: AbortSignal.timeout(espera) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error((j && j.error) || `rclone respondeu ${r.status}`), { rclone: true });
  return j || {};
}

/* ---------- quem está pedindo: a sessão do Criativo, conferida no banco ---------- */
const sessoes = new Map(); // marca da sessão -> { ate, papel, drive }
async function quem(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const marca = crypto.createHash('sha256').update(token).digest('hex'), agora = Date.now();
  const guardada = sessoes.get(marca);
  if (guardada && guardada.ate > agora) return guardada.papel ? { papel: guardada.papel, drive: guardada.drive, marca } : null;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/criativo_quem`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, authorization: `Bearer ${SUPABASE_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ p_token: token }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`o banco respondeu ${r.status}`);
  const j = await r.json();
  const papel = j && j.ok === true && ['admin', 'editor', 'leitor'].includes(j.papel) ? j.papel : '';
  const drive = papel && j.drive !== undefined ? j.drive : null;
  if (sessoes.size > 500) sessoes.clear();
  // quem entrou fica guardado por 20 segundos (é o tempo que uma mudança de permissão leva para valer);
  // sessão recusada, por 10 segundos
  sessoes.set(marca, { ate: agora + (papel ? 20000 : 10000), papel, drive });
  return papel ? { papel, drive, marca } : null;
}

// sessão que este serviço já conferiu e aceitou (mesmo que já esteja na hora de conferir de novo), de alguém que vê o Drive
function conhecida(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return false;
  const g = sessoes.get(crypto.createHash('sha256').update(token).digest('hex'));
  return !!(g && g.papel && alcance(g) !== 'nada');
}

/* ---------- o que cada pessoa vê ----------
   A regra vem do banco (coluna "drive" da pessoa, que só um admin muda):
     nada escolhido ainda   vale o DRIVE_PADRAO
     { t: 'tudo' }          vê tudo
     { t: 'nada' }          não vê o Drive
     { t: 'sel', m, c }     vê só as pastas do início do Meu Drive com os nomes de "m" (e o que está dentro)
                            e os drives compartilhados com os códigos de "c"
   Admin sempre vê tudo. Regra que este serviço não entende: não vê nada. */
function alcance(eu) {
  if (eu.papel === 'admin') return 'tudo';
  if (QUEM === 'admin') return 'nada';
  const r = eu.drive;
  if (r === null || r === undefined) return PADRAO;
  if (typeof r !== 'object' || Array.isArray(r)) return 'nada';
  if (r.t === 'tudo') return 'tudo';
  if (r.t === 'sel') {
    const m = r.m === undefined ? [] : r.m, c = r.c === undefined ? [] : r.c;
    if (!Array.isArray(m) || !Array.isArray(c)) return 'nada';
    return { m: new Set(m.filter((x) => typeof x === 'string' && x)), c: new Set(c.filter((x) => typeof x === 'string' && ID_OK.test(x))) };
  }
  return 'nada';
}
function podeAbrir(al, d, p) {
  if (al === 'tudo') return true;
  if (al === 'nada') return false;
  if (d) return al.c.has(d);
  if (!p) return true; // o início: aparece, mas só com o que foi escolhido
  return al.m.has(p.split('/')[0]);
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

// o que o navegador mostra na própria página (o resto só baixa)
const NA_TELA = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/bmp',
  'video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v', 'video/ogg',
  'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/aac', 'audio/flac']);
const TELA_EXT = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
  mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac',
};

function item(x, pasta, porId) {
  const nomeCru = typeof x.Name === 'string' ? x.Name : '';
  if (!nomeCru) return null;
  const idCru = String(x.ID || '').split('\t')[0]; // atalho: o rclone junta dois códigos; o primeiro é o do arquivo de verdade
  const id = ID_OK.test(idCru) ? idCru : '';
  const ext = (/\.([A-Za-z0-9]{1,8})$/.exec(nomeCru) || [, ''])[1].toLowerCase();
  if (x.IsDir) return { n: nomeCru, c: (pasta ? pasta + '/' : '') + nomeCru, pasta: true, k: 'pasta', id, link: id ? `https://drive.google.com/drive/folders/${id}` : '' };
  const google = Number(x.Size) < 0 && !!DO_GOOGLE[ext];
  const mime = typeof x.MimeType === 'string' ? x.MimeType.split(';')[0].trim().toLowerCase() : '';
  let k = 'outro';
  if (google) k = DO_GOOGLE[ext];
  else if (DESIGN.has(ext)) k = 'design';
  else if (POR_EXT[ext]) k = POR_EXT[ext];
  else if (mime.startsWith('image/')) k = 'imagem';
  else if (mime.startsWith('video/')) k = 'video';
  else if (mime.startsWith('audio/')) k = 'audio';
  else if (mime === 'application/pdf') k = 'pdf';
  const n = google ? nomeCru.slice(0, -(ext.length + 1)) : nomeCru;
  const tela = google ? '' : NA_TELA.has(mime) ? mime : TELA_EXT[ext] || '';
  const fora = {
    n, pasta: false, k, google,
    tam: Number(x.Size) >= 0 ? Number(x.Size) : null,
    mod: typeof x.ModTime === 'string' ? x.ModTime : null,
    link: !id ? '' : google ? `https://drive.google.com/open?id=${id}` : `https://drive.google.com/file/d/${id}/view`,
  };
  if (id) {
    fora.id = id;
    // ver: como abre dentro do Criativo. nat: o navegador mostra o arquivo original (senão, só a prévia que o Google faz)
    const ver = tela ? (tela.startsWith('image/') ? 'imagem' : tela.startsWith('video/') ? 'video' : 'audio') : k === 'imagem' ? 'imagem' : '';
    if (ver && !google) fora.ver = ver;
    if (tela.startsWith('image/')) fora.nat = true;
    if (porId && !porId.has(id)) porId.set(id, { nome: n, mime, google, tela, k, tam: fora.tam, mod: fora.mod });
  }
  return fora;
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
let drivesIndo = null; // a pergunta que ainda não voltou: quem chega junto espera a mesma, sem perguntar de novo
function compartilhados() {
  if (PASTA_ID) return Promise.resolve([]);
  if (Date.now() - drivesEm < 5 * 60000) return Promise.resolve(drives);
  if (drivesIndo) return drivesIndo;
  const pr = (async () => {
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
    drivesIndo = null;
    return drives;
  })();
  drivesIndo = pr;
  return pr;
}

const listas = new Map(); // "drive|caminho" -> { em, itens, cortado, porId }
const listando = new Map(); // "drive|caminho" -> lista que ainda está vindo: quem pede a mesma pasta junto espera a mesma
function listar(d, p, novo) {
  const chave = d + '|' + p, guardada = listas.get(chave);
  if (!novo && guardada && Date.now() - guardada.em < 30000) return Promise.resolve(guardada);
  const indo = listando.get(chave);
  if (indo && !novo) return indo;
  const pr = listarAgora(d, p, chave);
  listando.set(chave, pr);
  const fim = () => { if (listando.get(chave) === pr) listando.delete(chave); };
  pr.then(fim, fim);
  return pr;
}
async function listarAgora(d, p, chave) {
  // o lugar é montado aqui: da página só entram o código de um drive que este serviço mesmo listou e o caminho
  const fs = d ? `gdrive,team_drive=${d}:` : PASTA_ID ? `gdrive,root_folder_id=${PASTA_ID}:` : 'gdrive:';
  const r = await rc('operations/list', { fs, remote: p, opt: {} });
  const porId = new Map(); // código do arquivo -> o que este serviço precisa para mostrar ou baixar (não vai para a página)
  const tudo = (Array.isArray(r.list) ? r.list : []).map((x) => item(x, p, porId)).filter(Boolean);
  tudo.sort((a, b) => (a.pasta === b.pasta ? ordem.compare(a.n, b.n) : a.pasta ? -1 : 1));
  const res = { em: Date.now(), itens: tudo.slice(0, MAX_ITENS), cortado: tudo.length > MAX_ITENS, porId };
  if (listas.size > 300) listas.clear();
  listas.set(chave, res);
  return res;
}

/* ---------- o Google, direto: miniaturas, ver e baixar ----------
   A lista das pastas continua vindo do rclone. Já a miniatura e o arquivo em si este serviço pede direto
   ao Google (com a mesma autorização, só de leitura) e repassa: nada é gravado aqui. */
let acessoAtual = { t: '', ate: 0 }, acessoIndo = null;
async function acesso(forcar) {
  if (!forcar && acessoAtual.t && acessoAtual.ate > Date.now() + 60000) return acessoAtual.t;
  if (!acessoIndo) {
    acessoIndo = (async () => {
      const r = await fetch(G_TOKEN, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: APP_ID, client_secret: APP_SEGREDO, refresh_token: RENOVAR, grant_type: 'refresh_token' }),
        signal: AbortSignal.timeout(15000),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || typeof j.access_token !== 'string' || !j.access_token) {
        throw new Error(`o Google não renovou a autorização (${r.status}${j && typeof j.error === 'string' ? ': ' + j.error : ''})`);
      }
      acessoAtual = { t: j.access_token, ate: Date.now() + (Number(j.expires_in) > 0 ? Number(j.expires_in) : 3000) * 1000 };
      return acessoAtual.t;
    })().finally(() => { acessoIndo = null; });
  }
  return acessoIndo;
}
// um pedido ao Google com a autorização; se ela venceu no meio do caminho, renova e tenta mais uma vez
async function google(url, opt = {}) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), authorization: 'Bearer ' + await acesso(i > 0) } });
    if (r.status !== 401 || i > 0) return r;
    if (r.body) await r.body.cancel().catch(() => {});
  }
}
const comStatus = (status, msg) => Object.assign(new Error(msg || String(status)), { status });
// no máximo "max" de cada vez; o resto espera a vez (e, se a espera já está grande, nem entra)
function fila(max, maxEspera) {
  let ativos = 0;
  const espera = [];
  return async (fn) => {
    if (ativos >= max) {
      if (espera.length >= maxEspera) throw comStatus(503);
      await new Promise((ok) => espera.push(ok));
    }
    ativos++;
    try { return await fn(); } finally { ativos--; const prox = espera.shift(); if (prox) prox(); }
  };
}

/* bilhetes: um por pessoa e por pasta. É o que vai no endereço da miniatura, do vídeo e do download
   (uma imagem na página não tem como mandar a sessão junto). Ele não é a sessão: só serve para os
   arquivos daquela pasta, vence sozinho e, a cada uso, a sessão e a permissão são conferidas de novo. */
const bilhetes = new Map();  // bilhete -> { token, chave, d, p, ate, lista }
const porPasta = new Map();  // "marca da sessão|drive|caminho" -> bilhete
function apagarBilhete(b) {
  const t = bilhetes.get(b);
  if (!t) return;
  bilhetes.delete(b);
  if (porPasta.get(t.chave) === b) porPasta.delete(t.chave);
}
function bilheteDe(token, marca, d, p, lista) {
  const chave = marca + '|' + d + '|' + p, agora = Date.now();
  const antigo = porPasta.get(chave), t = antigo && bilhetes.get(antigo);
  // enquanto falta bastante para vencer, a pasta fica com o mesmo bilhete (o navegador reaproveita as miniaturas)
  if (t && t.ate - agora > 2 * 3600000) { t.lista = lista; return antigo; }
  if (bilhetes.size >= 3000) {
    for (const [b, x] of bilhetes) if (x.ate < agora) apagarBilhete(b);
    let sobra = bilhetes.size - 2000;
    for (const b of bilhetes.keys()) { if (sobra-- <= 0) break; apagarBilhete(b); } // ainda cheio: saem os mais antigos
  }
  const b = crypto.randomBytes(24).toString('hex');
  bilhetes.set(b, { token, chave, d, p, ate: agora + 12 * 3600000, lista });
  porPasta.set(chave, b);
  return b;
}

// o código da pasta no Google (o rclone trabalha com o caminho; as miniaturas, com o código)
async function codigoDaPasta(d, p) {
  if (!p) return d || PASTA_ID || 'root';
  const corte = p.lastIndexOf('/'), acima = corte < 0 ? '' : p.slice(0, corte), nome = p.slice(corte + 1);
  const f = (await listar(d, acima, false)).itens.find((x) => x.pasta && x.n === nome && x.id);
  if (!f) throw comStatus(404, 'pasta não encontrada');
  return f.id;
}
const minis = new Map(); // "drive|caminho" -> { em, pr: promessa do mapa (código do arquivo -> endereço da miniatura no Google) }
function miniaturas(d, p, novo) {
  const chave = d + '|' + p, g = minis.get(chave);
  if (!novo && g && Date.now() - g.em < 20 * 60000) return g.pr;
  const pr = (async () => {
    const pasta = await codigoDaPasta(d, p), mapa = new Map();
    let pagina = '';
    for (let i = 0; i < 4; i++) {
      const u = new URL(G_API + '/drive/v3/files');
      u.searchParams.set('q', `'${pasta}' in parents and trashed = false`);
      u.searchParams.set('fields', 'nextPageToken,files(id,thumbnailLink)');
      u.searchParams.set('pageSize', '1000');
      u.searchParams.set('supportsAllDrives', 'true');
      u.searchParams.set('includeItemsFromAllDrives', 'true');
      if (d) { u.searchParams.set('corpora', 'drive'); u.searchParams.set('driveId', d); }
      if (pagina) u.searchParams.set('pageToken', pagina);
      const r = await google(u, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) { if (r.body) await r.body.cancel().catch(() => {}); throw new Error(`miniaturas: o Google respondeu ${r.status}`); }
      const j = await r.json();
      for (const f of Array.isArray(j.files) ? j.files : []) if (f && typeof f.id === 'string' && typeof f.thumbnailLink === 'string') mapa.set(f.id, f.thumbnailLink);
      pagina = typeof j.nextPageToken === 'string' ? j.nextPageToken : '';
      if (!pagina) break;
    }
    return mapa;
  })();
  if (minis.size > 300) minis.clear();
  minis.set(chave, { em: Date.now(), pr });
  pr.catch(() => { const x = minis.get(chave); if (x && x.pr === pr) minis.delete(chave); });
  return pr;
}
// o endereço da miniatura vem do Google; aqui só muda o tamanho. A autorização só vai junto para endereços do Google.
function enderecoMini(link, lado) {
  let u;
  try { u = new URL(link); } catch { return null; }
  const doGoogle = u.protocol === 'https:' && (u.hostname.endsWith('.googleusercontent.com') || u.hostname.endsWith('.google.com'));
  if (!doGoogle && !(GOOGLE_TESTE && u.origin === new URL(GOOGLE_TESTE).origin)) return null;
  return /=s\d+$/.test(link) ? link.replace(/=s\d+$/, '=s' + lado) : link;
}
const vagaMini = fila(10, 400);

/* ---------- pasta pelo código e busca de pasta pelo nome ----------
   A lista vem do rclone, que trabalha com o caminho ("Pasta/Subpasta"). Já o endereço de uma pasta no
   Google Drive leva o código dela. Aqui um vira o outro: do código para o caminho, subindo de pasta em
   pasta até chegar ao início do Meu Drive ou de um drive compartilhado. Serve para duas coisas: achar uma
   pasta pelo nome (o cartão de um material aponta para a pasta da arte) e abrir, dentro do Criativo, uma
   pasta a partir do endereço dela. Vale a mesma regra de quem vê o quê. */
const PASTA_MIME = 'application/vnd.google-apps.folder';
const simples = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// as palavras de um texto, sem acento, sem maiúscula e sem pontuação
const palavras = (s) => simples(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// o nome como o rclone mostra: ele troca o que não pode aparecer num caminho ("/" vira "／", "." vira "．")
function nomeNoCaminho(n) {
  // eslint-disable-next-line no-control-regex
  if (!n || /[\u0000-\u001f\u007f␀-␡‛／．]/.test(n)) return ''; // nome raro demais para adivinhar: fica de fora
  if (n === '.') return '．';
  if (n === '..') return '．．';
  return n.replace(/\//g, '／');
}
const ficha = (f) => ({
  n: typeof f.name === 'string' ? f.name : '',
  pai: Array.isArray(f.parents) && ID_OK.test(f.parents[0] || '') ? f.parents[0] : '',
  pasta: f.mimeType === PASTA_MIME, lixo: f.trashed === true,
});
const nos = new Map(); // código da pasta -> { em, pr: promessa de { n, pai, pasta, lixo } ou de null (não existe) }
function porNo(id, pr) {
  if (nos.size > 5000) nos.clear();
  nos.set(id, { em: Date.now(), pr });
  pr.catch(() => { const x = nos.get(id); if (x && x.pr === pr) nos.delete(id); });
  return pr;
}
const vagaNo = fila(8, 3000);
function no(id) {
  const g = nos.get(id);
  if (g && Date.now() - g.em < 10 * 60000) return g.pr;
  return porNo(id, vagaNo(async () => {
    const r = await google(`${G_API}/drive/v3/files/${id}?fields=id,name,mimeType,parents,trashed&supportsAllDrives=true`, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) {
      if (r.body) await r.body.cancel().catch(() => {});
      if (r.status === 404) return null;
      throw new Error(`pasta: o Google respondeu ${r.status}`);
    }
    return ficha(await r.json());
  }));
}
let raizPr = null; // o código do início do Meu Drive (não muda)
function raizMeu() {
  if (!raizPr) {
    raizPr = (async () => {
      const r = await google(`${G_API}/drive/v3/files/root?fields=id`, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) { if (r.body) await r.body.cancel().catch(() => {}); throw new Error(`início do Meu Drive: o Google respondeu ${r.status}`); }
      const j = await r.json();
      if (!j || !ID_OK.test(j.id || '')) throw new Error('início do Meu Drive: sem código');
      return j.id;
    })();
    raizPr.catch(() => { raizPr = null; });
  }
  return raizPr;
}
// onde fica a pasta: { d: drive compartilhado ('' = Meu Drive), p: caminho }. null: não é pasta, foi para a
// lixeira ou está fora do que este serviço mostra (por exemplo, só "compartilhada comigo").
async function lugarDe(id) {
  const raiz = PASTA_ID || await raizMeu(), comp = await compartilhados();
  const nomes = [];
  let atual = id;
  for (let i = 0; i < 40; i++) {
    if (atual === raiz) return { d: '', p: nomes.reverse().join('/') };
    if (comp.some((x) => x.id === atual)) return { d: atual, p: nomes.reverse().join('/') };
    const x = await no(atual);
    if (!x || x.lixo || !x.pasta) return null;
    const n = nomeNoCaminho(x.n);
    if (!n || !x.pai) return null;
    nomes.push(n);
    atual = x.pai;
  }
  return null;
}
const buscas = new Map(); // texto procurado -> { em, pr: promessa da lista (ainda sem o filtro de quem vê o quê) }
function buscar(q) {
  const chave = q.toLowerCase(), g = buscas.get(chave);
  if (g && Date.now() - g.em < 60000) return g.pr;
  let inteira = true;
  const pr = (async () => {
    const u = new URL(G_API + '/drive/v3/files');
    // o texto vai entre aspas simples: a barra e a aspa são "escapadas", como o Google pede.
    // Duas buscas numa só, porque uma completa a outra: "name contains" acha pelo começo de cada palavra do nome,
    // mas só com o acento certo; "fullText contains" não liga para acento, mas quer a palavra inteira.
    const t = q.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    u.searchParams.set('q', `mimeType = '${PASTA_MIME}' and trashed = false and (name contains '${t}' or fullText contains '${t}')`);
    u.searchParams.set('fields', 'files(id,name,parents)');
    u.searchParams.set('pageSize', '100');
    u.searchParams.set('corpora', 'allDrives');
    u.searchParams.set('supportsAllDrives', 'true');
    u.searchParams.set('includeItemsFromAllDrives', 'true');
    const r = await google(u, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) { if (r.body) await r.body.cancel().catch(() => {}); throw new Error(`o Google respondeu ${r.status}`); }
    const j = await r.json(), vistos = new Set(), achadas = [];
    // a busca por texto olha também a descrição da pasta: aqui só vale o que está no nome
    const pedacos = palavras(q);
    for (const f of Array.isArray(j.files) ? j.files : []) {
      if (!f || !ID_OK.test(f.id || '') || typeof f.name !== 'string' || !f.name || vistos.has(f.id)) continue;
      const nome = palavras(f.name).join(' ');
      if (!pedacos.every((w) => nome.includes(w))) continue;
      vistos.add(f.id);
      porNo(f.id, Promise.resolve(ficha({ ...f, mimeType: PASTA_MIME })));
      achadas.push(f);
    }
    const fora = (await Promise.all(achadas.map(async (f) => {
      let l = null;
      try { l = await lugarDe(f.id); } catch (e) { inteira = false; console.error('buscar (onde fica a pasta):', e.message); }
      return l && l.p ? { n: f.name, id: f.id, d: l.d, p: l.p } : null;
    }))).filter(Boolean);
    // primeiro o nome igual ao procurado, depois os que começam com ele e, por fim, o resto, em ordem alfabética
    const alvo = simples(q), peso = (n) => { const s = simples(n); return s === alvo ? 0 : s.startsWith(alvo) ? 1 : 2; };
    fora.sort((a, b) => peso(a.n) - peso(b.n) || ordem.compare(a.n, b.n) || ordem.compare(a.p, b.p));
    if (!inteira) { const x = buscas.get(chave); if (x && x.pr === pr) buscas.delete(chave); } // faltou alguma: não fica guardada
    return fora;
  })();
  if (buscas.size > 200) buscas.clear();
  buscas.set(chave, { em: Date.now(), pr });
  pr.catch(() => { const x = buscas.get(chave); if (x && x.pr === pr) buscas.delete(chave); });
  return pr;
}

/* ---------- espaço: quanto já foi usado e quanto a conta tem ----------
   Quem responde é o Google, pelo rclone. Em conta de organização (Google Workspace), o Google informa o
   limite e o uso da organização inteira, não só os desta conta. */
let espacoEm = 0, espacoVal = null;
async function espaco() {
  if (espacoVal && Date.now() - espacoEm < 10 * 60000) return espacoVal;
  try {
    const r = await rc('operations/about', { fs: 'gdrive:' });
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
    const total = num(r.total), livre = num(r.free), noDrive = num(r.used), outros = num(r.other);
    // usado: tudo o que conta para o limite (o Drive e os outros serviços do Google), como o Google mostra
    const usado = total !== null && livre !== null ? Math.max(0, total - livre) : noDrive === null ? null : noDrive + (outros || 0);
    if (usado === null) throw new Error('o Google não informou o espaço');
    espacoVal = { usado, total: total || null }; // sem total: conta sem limite
    espacoEm = Date.now();
  } catch (e) {
    if (!espacoVal) throw e;
    // não deu para perguntar agora: fica com o último número e tenta de novo em 1 minuto
    console.error('espaço:', e.message);
    espacoEm = Date.now() - 9 * 60000;
  }
  return espacoVal;
}

const SEGURO = { 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'cross-origin', 'referrer-policy': 'no-referrer' };
// nome do arquivo no download: uma versão simples para navegador antigo e a completa (com acento) para os outros
function anexo(nome) {
  // eslint-disable-next-line no-control-regex
  // (um nome cortado no meio de um emoji deixaria meia letra, que não dá para escrever no endereço: vira "_")
  const limpo = String(nome).replace(/[\u0000-\u001f\u007f"\\/]/g, '_').slice(0, 200).replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '_') || 'arquivo';
  const simples = limpo.normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/%/g, '_').trim() || 'arquivo';
  const completo = encodeURIComponent(limpo).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${simples}"; filename*=UTF-8''${completo}`;
}
const cors = (req) => (req.headers.origin && ORIGENS.includes(req.headers.origin) ? { 'access-control-allow-origin': req.headers.origin, vary: 'Origin' } : {});

// confere um pedido feito com o bilhete: o bilhete, a sessão, a permissão e (se for o caso) o arquivo.
// Devolve { status } quando recusa; senão { t: o bilhete, a: o arquivo, tela: o tipo com que ele abre na página }.
// Com id null o pedido é pela pasta inteira do bilhete.
async function conferir(b, id, tipo) {
  if (faltando.length || !MIDIA) return { status: 503 };
  const t = bilhetes.get(b);
  if (!t || t.ate < Date.now()) { apagarBilhete(b); return { status: 403 }; }
  let eu;
  try { eu = await quem(t.token); } catch (e) { console.error('conferir a sessão:', e.message); return { status: 502 }; }
  if (!eu) { apagarBilhete(b); return { status: 401 }; }
  const al = alcance(eu);
  // no início do Meu Drive, quem tem pastas escolhidas não vê os arquivos soltos
  if (!podeAbrir(al, t.d, t.p) || (al !== 'tudo' && !t.d && !t.p)) return { status: 403 };
  if (id === null) return { t };
  let a = t.lista.porId.get(id);
  if (!a) {
    // arquivo que chegou depois da lista: confere de novo na pasta
    try { const l = await listar(t.d, t.p, false); if (l !== t.lista) { t.lista = l; a = l.porId.get(id); } } catch { /* fica sem */ }
  }
  if (!a) return { status: 404 };
  const tela = tipo === 'ver' ? a.tela : '';
  if (tipo !== 'mini' && (a.google || (tipo === 'ver' && !tela))) return { status: 415 };
  return { t, a, tela };
}

let fluxos = 0;
async function midia(req, res, tipo, b, id, grande) {
  const fim = (status, extra) => {
    if (res.headersSent || res.destroyed) return;
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...SEGURO, ...cors(req), ...(extra || {}) });
    res.end(req.method === 'HEAD' ? '' : status === 200 ? 'ok' : 'Não foi possível abrir este arquivo.');
  };
  if (demais(req, 'midia', 3000)) return fim(429);
  const c = await conferir(b, id, tipo);
  if (c.status) return fim(c.status);
  const { t, a, tela } = c;
  if (req.method === 'HEAD') return fim(200); // a página confere antes de baixar: aqui ainda não se fala com o Google

  if (tipo === 'mini') {
    let buf, tipoImg;
    try {
      [buf, tipoImg] = await vagaMini(async () => {
        if (res.destroyed) throw comStatus(499);
        for (let i = 0; i < 2; i++) {
          const link = (await miniaturas(t.d, t.p, i > 0)).get(id);
          const u = link && enderecoMini(link, grande ? 1600 : 400);
          if (!u) throw comStatus(404);
          const r = await google(u, { signal: AbortSignal.timeout(20000) });
          // o endereço da miniatura vence depois de algumas horas: pede a lista de novo e tenta mais uma vez
          if (r.status === 403 || r.status === 404) { if (r.body) await r.body.cancel().catch(() => {}); continue; }
          const ct = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
          if (!r.ok || !/^image\/(jpeg|png|gif|webp)$/.test(ct) || Number(r.headers.get('content-length')) > MAX_MINI) {
            if (r.body) await r.body.cancel().catch(() => {});
            throw comStatus(502, `miniatura: o Google respondeu ${r.status} (${ct || 'sem tipo'})`);
          }
          const ab = await r.arrayBuffer();
          if (ab.byteLength > MAX_MINI) throw comStatus(502, 'miniatura grande demais');
          return [Buffer.from(ab), ct];
        }
        throw comStatus(404);
      });
    } catch (e) {
      if (!e.status || e.status === 502) console.error('miniatura:', e.message);
      return fim(e.status && e.status !== 499 ? e.status : 502);
    }
    if (res.destroyed) return;
    res.writeHead(200, { 'content-type': tipoImg, 'content-length': buf.length, 'cache-control': 'private, max-age=43200', ...SEGURO });
    return res.end(buf);
  }

  // ver ou baixar: o arquivo passa do Google para o navegador, pedaço por pedaço, sem ficar aqui
  if (fluxos >= MAX_FLUXOS) return fim(503, { 'retry-after': '5' });
  fluxos++;
  let solto = false;
  const soltar = () => { if (!solto) { solto = true; fluxos--; } };
  const corta = new AbortController();
  res.on('close', () => { corta.abort(); soltar(); });
  const relogio = setTimeout(() => corta.abort(), 30000); // tempo para o Google começar a responder
  try {
    const cab = { 'accept-encoding': 'identity' };
    // o vídeo pede um pedaço de cada vez ("Range"): o pedido segue igual para o Google
    if (typeof req.headers.range === 'string' && /^bytes=(\d+-\d*|-\d+)$/.test(req.headers.range)) cab.range = req.headers.range;
    const up = await google(`${G_API}/drive/v3/files/${id}?alt=media&supportsAllDrives=true`, { headers: cab, signal: corta.signal });
    clearTimeout(relogio);
    if (up.status === 416) {
      if (up.body) await up.body.cancel().catch(() => {});
      soltar();
      return fim(416, up.headers.get('content-range') ? { 'content-range': up.headers.get('content-range') } : {});
    }
    if (up.status !== 200 && up.status !== 206) {
      if (up.body) await up.body.cancel().catch(() => {});
      soltar();
      if (up.status !== 404) console.error(`abrir arquivo: o Google respondeu ${up.status}`);
      return fim(up.status === 404 ? 404 : up.status === 403 ? 403 : 502);
    }
    const h = {
      'content-type': tela || (/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(a.mime) ? a.mime : 'application/octet-stream'),
      'content-disposition': tela ? 'inline' : anexo(a.nome),
      'accept-ranges': 'bytes',
      'cache-control': tela ? 'private, max-age=3600' : 'private, no-store',
      ...SEGURO,
    };
    if (tela) h['content-security-policy'] = "default-src 'none'; sandbox"; // aberto direto no navegador, o arquivo não roda nada
    for (const k of ['content-length', 'content-range']) { const v = up.headers.get(k); if (v) h[k] = v; }
    res.writeHead(up.status, h);
    if (!up.body) { res.end(); return soltar(); }
    res.setTimeout(120000, () => res.destroy()); // quem parou de receber não fica segurando a vaga
    pipeline(Readable.fromWeb(up.body), res, () => soltar());
  } catch (e) {
    clearTimeout(relogio); soltar();
    if (e.name !== 'AbortError' && !corta.signal.aborted) console.error('abrir arquivo:', e.message);
    if (res.headersSent) res.destroy(); else fim(502);
  }
}

/* ---------- baixar a pasta inteira ----------
   Um .zip montado na hora: cada arquivo vem do Google e segue para o navegador, um depois do outro, sem
   ficar aqui (nem em disco, nem inteiro na memória). Entram os arquivos da pasta e das pastas de dentro.
   Ficam de fora os vídeos (vídeo se baixa pelo Google Drive, que é mais rápido) e os documentos do Google
   (não são arquivos de verdade). Sem compressão: foto, PDF e arquivo de design já vêm comprimidos. */
const TAB_CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = typeof zlib.crc32 === 'function' ? (buf, crc) => zlib.crc32(buf, crc)
  : (buf, crc) => { let c = (crc ^ 0xffffffff) >>> 0; for (let i = 0; i < buf.length; i++) c = TAB_CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
// data e hora no formato do .zip (hora de Manaus; o formato não guarda fuso)
function dataZip(iso) {
  const ms = Date.parse(iso || ''), d = new Date((Number.isFinite(ms) ? ms : Date.now()) - 4 * 3600000);
  if (d.getUTCFullYear() < 1980 || d.getUTCFullYear() > 2107) return { hora: 0, dia: 0x21 };
  return { hora: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1), dia: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate() };
}
// um pedaço de caminho que não atrapalha na hora de abrir o .zip (Windows incluído)
// eslint-disable-next-line no-control-regex
const pedacoZip = (n) => { const x = String(n).replace(/[\u0000-\u001f\u007f\\:*?"<>|]/g, '_').replace(/[. ]+$/, '').slice(0, 180); return !x || x === '.' || x === '..' ? '_' : x; };
const planos = new Map(); // bilhete -> { em, pr: promessa do plano da pasta }
function planoDaPasta(b, t) {
  const g = planos.get(b);
  if (g && Date.now() - g.em < 5 * 60000) return g.pr;
  const pr = (async () => {
    const fs = t.d ? `gdrive,team_drive=${t.d}:` : PASTA_ID ? `gdrive,root_folder_id=${PASTA_ID}:` : 'gdrive:';
    let r;
    try { r = await rc('operations/list', { fs, remote: t.p, opt: { recurse: true, filesOnly: true } }, 60000); } catch (e) {
      // demorou demais para contar: é pasta para o Google Drive
      if (e.name === 'TimeoutError' || e.name === 'AbortError') return { grande: true, arqs: [], bytes: 0, videos: 0, docs: 0, porId: new Map() };
      throw e;
    }
    const nome = pedacoZip(t.p.slice(t.p.lastIndexOf('/') + 1));
    const arqs = [], usados = new Set();
    let bytes = 0, videos = 0, docs = 0, total = 22;
    for (const x of Array.isArray(r.list) ? r.list : []) {
      if (!x || x.IsDir) continue;
      const f = item(x, '', null);
      if (!f) continue;
      if (f.k === 'video') { videos++; continue; }
      if (f.google || !f.id || f.tam === null) { docs++; continue; }
      // o caminho dentro da pasta: o rclone devolve a partir do começo do drive
      let rel = typeof x.Path === 'string' && x.Path ? x.Path : f.n;
      if (rel.startsWith(t.p + '/')) rel = rel.slice(t.p.length + 1);
      let caminho = [nome].concat(rel.split('/').map(pedacoZip)).join('/');
      // dois arquivos com o mesmo nome na mesma pasta (o Drive deixa): o segundo ganha um número
      for (let n = 2; usados.has(caminho.toLowerCase()); n++) caminho = caminho.replace(/( \(\d+\))?(\.[^./]{1,8})?$/, (_, __, ext) => ` (${n})${ext || ''}`);
      usados.add(caminho.toLowerCase());
      const nomeBuf = Buffer.from(caminho, 'utf8');
      if (nomeBuf.length > 60000) { docs++; continue; }
      arqs.push({ id: f.id, nomeBuf, tam: f.tam, nome: f.n, mime: typeof x.MimeType === 'string' ? x.MimeType.split(';')[0].trim().toLowerCase() : '', ...dataZip(f.mod) });
      bytes += f.tam;
      total += 30 + nomeBuf.length + f.tam + 16 + 46 + nomeBuf.length;
    }
    arqs.sort((a, c) => Buffer.compare(a.nomeBuf, c.nomeBuf));
    return { nome, arqs, bytes, videos, docs, total, grande: arqs.length > MAX_ZIP_ARQS || bytes > MAX_ZIP_BYTES, porId: new Map(arqs.map((a) => [a.id, a])) };
  })();
  if (planos.size > 200) planos.clear();
  planos.set(b, { em: Date.now(), pr });
  pr.catch(() => { const x = planos.get(b); if (x && x.pr === pr) planos.delete(b); });
  return pr;
}

let zips = 0;
async function zipar(req, res, b) {
  const fim = (status, extra) => {
    if (res.headersSent || res.destroyed) return;
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...SEGURO, ...cors(req), ...(extra || {}) });
    res.end(req.method === 'HEAD' ? '' : status === 200 ? 'ok' : 'Não foi possível baixar esta pasta.');
  };
  if (demais(req, 'zip', 40)) return fim(429);
  const c = await conferir(b, null, 'zip');
  if (c.status) return fim(c.status);
  const t = c.t;
  if (!t.p) return fim(400); // o começo do Meu Drive ou um drive inteiro não se baixa de uma vez
  if (!vivo) return fim(502);
  let plano;
  try { plano = await planoDaPasta(b, t); } catch (e) { console.error('baixar pasta:', e.message); return fim(502); }
  if (plano.grande) return fim(413);
  if (!plano.arqs.length) return fim(404);
  if (req.method === 'HEAD') return fim(200);
  if (zips >= MAX_ZIPS || fluxos >= MAX_FLUXOS) return fim(503, { 'retry-after': '10' });
  zips++; fluxos++;
  let solto = false, corta = new AbortController();
  const soltar = () => { if (!solto) { solto = true; zips--; fluxos--; } };
  res.on('close', () => { corta.abort(); soltar(); });
  res.setTimeout(120000, () => res.destroy()); // quem parou de receber não fica segurando a vaga
  const mandar = (buf) => new Promise((ok, falhou) => {
    if (res.destroyed) return falhou(new Error('fechou'));
    if (res.write(buf)) return ok();
    const fechou = () => { res.off('drain', seguiu); falhou(new Error('fechou')); }, seguiu = () => { res.off('close', fechou); ok(); };
    res.once('drain', seguiu); res.once('close', fechou);
  });
  try {
    res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': anexo(plano.nome + '.zip'), 'content-length': plano.total, 'cache-control': 'private, no-store', ...SEGURO });
    const centro = [];
    let pos = 0;
    for (const a of plano.arqs) {
      // cabeçalho do arquivo: o tamanho e a conferência (CRC) vão depois dos dados, porque só se sabe ao terminar
      const cab = Buffer.alloc(30);
      cab.writeUInt32LE(0x04034b50, 0); cab.writeUInt16LE(20, 4); cab.writeUInt16LE(0x0808, 6); cab.writeUInt16LE(0, 8);
      cab.writeUInt16LE(a.hora, 10); cab.writeUInt16LE(a.dia, 12); cab.writeUInt16LE(a.nomeBuf.length, 26);
      const inicio = pos;
      await mandar(Buffer.concat([cab, a.nomeBuf]));
      pos += 30 + a.nomeBuf.length;
      let crc = 0, veio = 0;
      if (a.tam > 0) {
        corta = new AbortController();
        if (res.destroyed) throw new Error('fechou');
        let relogio = setTimeout(() => corta.abort(), 30000); // tempo para o Google começar a responder e, depois, entre um pedaço e outro
        try {
          const up = await google(`${G_API}/drive/v3/files/${a.id}?alt=media&supportsAllDrives=true`, { headers: { 'accept-encoding': 'identity' }, signal: corta.signal });
          if (up.status !== 200 || !up.body) { if (up.body) await up.body.cancel().catch(() => {}); throw new Error(`o Google respondeu ${up.status} num arquivo da pasta`); }
          for await (const pedaco of up.body) {
            clearTimeout(relogio); relogio = setTimeout(() => corta.abort(), 60000);
            const buf = Buffer.from(pedaco.buffer, pedaco.byteOffset, pedaco.byteLength);
            veio += buf.length;
            if (veio > a.tam) throw new Error('um arquivo da pasta mudou de tamanho no meio do caminho');
            crc = crc32(buf, crc);
            await mandar(buf);
          }
        } finally { clearTimeout(relogio); }
        if (veio !== a.tam) throw new Error('um arquivo da pasta mudou de tamanho no meio do caminho');
      }
      pos += a.tam;
      const dep = Buffer.alloc(16);
      dep.writeUInt32LE(0x08074b50, 0); dep.writeUInt32LE(crc >>> 0, 4); dep.writeUInt32LE(a.tam, 8); dep.writeUInt32LE(a.tam, 12);
      await mandar(dep);
      pos += 16;
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(0x0314, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0808, 8); c.writeUInt16LE(0, 10);
      c.writeUInt16LE(a.hora, 12); c.writeUInt16LE(a.dia, 14); c.writeUInt32LE(crc >>> 0, 16); c.writeUInt32LE(a.tam, 20); c.writeUInt32LE(a.tam, 24);
      c.writeUInt16LE(a.nomeBuf.length, 28); c.writeUInt32LE((0o100644 << 16) >>> 0, 38); c.writeUInt32LE(inicio, 42);
      centro.push(c, a.nomeBuf);
    }
    const dir = Buffer.concat(centro), fimZip = Buffer.alloc(22);
    fimZip.writeUInt32LE(0x06054b50, 0); fimZip.writeUInt16LE(plano.arqs.length, 8); fimZip.writeUInt16LE(plano.arqs.length, 10);
    fimZip.writeUInt32LE(dir.length, 12); fimZip.writeUInt32LE(pos, 16);
    await mandar(Buffer.concat([dir, fimZip]));
    res.end();
    soltar();
  } catch (e) {
    soltar();
    // a pasta mudou enquanto era baixada: o próximo pedido conta de novo
    planos.delete(b);
    if (e.message !== 'fechou' && !res.destroyed) console.error('baixar pasta:', corta.signal.aborted ? 'o Google parou de responder' : e.message);
    // o navegador mostra o download como falho (um .zip pela metade não serve)
    if (res.headersSent) res.destroy(); else fim(502);
  }
}

/* ---------- relé ----------
   O relé (Cloudflare Workers) pergunta aqui se pode entregar um arquivo (para ver ou para baixar). A pergunta vem com a chave do relé;
   este serviço confere o bilhete, a sessão e a permissão como em qualquer pedido e, se pode, devolve uma
   autorização do Google que vence sozinha (só de leitura). O relé guarda a resposta por 1 minuto. */
const chaveIgual = (dada) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(dada)).digest(), crypto.createHash('sha256').update(RELE_CHAVE).digest());
async function rele(req, res) {
  const json = (status, corpo) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(corpo)); };
  if (!RELE) return json(404, { ok: false, erro: 'nao_encontrado' });
  if (!chaveIgual(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''))) {
    if (demais(req, 'rele-errada', 30)) return json(429, { ok: false, erro: 'muitos_pedidos' });
    return json(401, { ok: false, erro: 'chave' });
  }
  const corpo = await lerCorpo(req);
  const b = corpo && typeof corpo.b === 'string' && /^[a-f0-9]{48}$/.test(corpo.b) ? corpo.b : '';
  const id = corpo && typeof corpo.id === 'string' && ID_OK.test(corpo.id) ? corpo.id : '';
  if (!b || !id) return json(400, { ok: false, erro: 'pedido' });
  const tipo = corpo.tipo === 'baixar' ? 'baixar' : 'ver';
  let fora;
  if (tipo === 'ver') {
    const c = await conferir(b, id, 'ver');
    if (c.status) return json(200, { ok: false, status: c.status });
    if (!/^(video|audio|image)\//.test(c.tela)) return json(200, { ok: false, status: 415 });
    fora = { tipo: c.tela };
  } else {
    // baixar: um arquivo da pasta do bilhete (vídeo inclusive) ou, para o "baixar pasta", um arquivo das pastas de dentro
    // (o plano da pasta, que não tem vídeo). Documento do Google não se baixa.
    let c = await conferir(b, id, 'baixar'), a = c.a;
    if (c.status === 404) {
      const base = await conferir(b, null, 'baixar');
      if (base.status) return json(200, { ok: false, status: base.status });
      const g = planos.get(b);
      const plano = g ? await g.pr.catch(() => null) : null;
      a = plano && !plano.grande ? plano.porId.get(id) : null;
      if (!a) return json(200, { ok: false, status: 404 });
      c = base;
    } else if (c.status) return json(200, { ok: false, status: c.status });
    fora = { tipo: /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(a.mime) ? a.mime : 'application/octet-stream', anexo: anexo(a.nome) };
    // a marca do arquivo (muda quando ele muda): com ela o navegador consegue continuar um download que caiu no meio,
    // em vez de começar de novo. Faz diferença em vídeo de vários GB.
    if (Number.isFinite(a.tam) && a.tam >= 0) fora.marca = crypto.createHash('sha256').update([id, a.tam, a.mod || '', a.hora ?? '', a.dia ?? ''].join('|')).digest('hex').slice(0, 24);
  }
  const recusada = typeof corpo.recusada === 'string' && !!acessoAtual.t && corpo.recusada === crypto.createHash('sha256').update(acessoAtual.t).digest('hex').slice(0, 16);
  let t;
  try { t = await acesso(recusada); } catch (e) { console.error('relé:', e.message); return json(200, { ok: false, status: 502 }); }
  return json(200, { ok: true, t, ate: acessoAtual.ate, ...fora });
}

/* ---------- pedidos ---------- */
const pedidos = new Map(); // "tipo|quem pediu (endereço)" -> quantos neste minuto
setInterval(() => pedidos.clear(), 60000).unref();
function demais(req, tipo = 'lista', max = 240) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?';
  const chave = tipo + '|' + ip, n = (pedidos.get(chave) || 0) + 1;
  pedidos.set(chave, n);
  return n > max;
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

const ROTAS = new Set(['/listar', '/buscar', '/onde', '/espaco', '/pasta']);
const srv = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x'), caminho = url.pathname.replace(/\/+$/, '') || '/';
    if (req.method === 'OPTIONS') return responder(req, res, 204);
    if (req.method === 'GET' && (caminho === '/' || caminho === '/saude')) {
      return responder(req, res, 200, { ok: true, servico: 'criativo-drive', rclone: vivo, configurado: !faltando.length, quem: QUEM, padrao: PADRAO, midia: MIDIA, app: APP_ID ? 'proprio' : 'rclone', rele: !!RELE, desde: DESDE });
    }
    // miniatura, ver e baixar: /mini/<bilhete>/<arquivo>, /ver/... e /baixar/...
    const mm = (req.method === 'GET' || req.method === 'HEAD') && /^\/(mini|ver|baixar)\/([a-f0-9]{48})\/([A-Za-z0-9_-]{5,200})$/.exec(caminho);
    if (mm) return await midia(req, res, mm[1], mm[2], mm[3], url.searchParams.get('g') === '1');
    // a pasta inteira num .zip: /zip/<bilhete>
    const mz = (req.method === 'GET' || req.method === 'HEAD') && /^\/zip\/([a-f0-9]{48})$/.exec(caminho);
    if (mz) return await zipar(req, res, mz[1]);
    // o relé de vídeo perguntando se pode entregar um arquivo
    if (req.method === 'POST' && caminho === '/rele') return await rele(req, res);
    // /listar (uma pasta), /buscar (pastas pelo nome), /onde (o caminho de uma pasta pelo código) e /espaco
    if (req.method !== 'POST' || !ROTAS.has(caminho)) return responder(req, res, 404, { ok: false, erro: 'nao_encontrado' });
    if (demais(req) || (caminho === '/buscar' && demais(req, 'busca', 90)) || (caminho === '/pasta' && demais(req, 'pasta', 40))) return responder(req, res, 429, { ok: false, erro: 'muitos_pedidos' });
    if (faltando.length) return responder(req, res, 503, { ok: false, erro: 'config' });

    const corpo = await lerCorpo(req);
    if (!corpo) return responder(req, res, 400, { ok: false, erro: 'pedido' });
    // o começo do Drive é a primeira coisa que a página pede. Para uma sessão que este serviço já conferiu e aceitou,
    // a lista e os drives compartilhados já vão sendo buscados enquanto a sessão é conferida de novo (ficam guardados
    // aqui e só saem depois da conferência). Sessão desconhecida ou sem permissão não faz o rclone trabalhar.
    if (caminho === '/listar' && vivo && !corpo.novo && (corpo.d === undefined || corpo.d === '') && (corpo.p === undefined || corpo.p === '') && conhecida(corpo.token)) {
      compartilhados().catch(() => {}); listar('', '', false).catch(() => {});
    }
    let eu;
    try { eu = await quem(corpo.token); } catch (e) { console.error('conferir a sessão:', e.message); return responder(req, res, 502, { ok: false, erro: 'banco' }); }
    if (!eu) return responder(req, res, 401, { ok: false, erro: 'sessao' });
    const al = alcance(eu);
    if (al === 'nada') return responder(req, res, 403, { ok: false, erro: 'permissao' });

    if (caminho === '/espaco') {
      if (!vivo) return responder(req, res, 502, { ok: false, erro: 'drive' });
      try { const e = await espaco(); return responder(req, res, 200, { ok: true, usado: e.usado, total: e.total }); } catch (e) {
        console.error('espaço:', e.message);
        return responder(req, res, 502, { ok: false, erro: 'drive' });
      }
    }
    if (caminho === '/buscar' || caminho === '/onde') {
      // precisam falar direto com o Google (com o aplicativo do Google próprio)
      if (!MIDIA) return responder(req, res, 503, { ok: false, erro: 'sem_busca' });
      if (caminho === '/buscar') {
        // eslint-disable-next-line no-control-regex
        const q = typeof corpo.q === 'string' && corpo.q.length <= 400 ? corpo.q.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
        if (q.length < 2 || q.length > 80) return responder(req, res, 400, { ok: false, erro: 'pedido' });
        if (!vivo) return responder(req, res, 502, { ok: false, erro: 'drive' });
        let achadas;
        try { achadas = await buscar(q); } catch (e) { console.error('buscar:', e.message); return responder(req, res, 502, { ok: false, erro: 'drive' }); }
        // só o que esta pessoa pode abrir
        const itens = achadas.filter((x) => podeAbrir(al, x.d, x.p));
        return responder(req, res, 200, { ok: true, itens: itens.slice(0, 40).map((x) => ({ n: x.n, d: x.d, p: x.p, link: `https://drive.google.com/drive/folders/${x.id}` })), ...(itens.length > 40 ? { cortado: true } : {}) });
      }
      const id = typeof corpo.id === 'string' ? corpo.id : '';
      if (!ID_OK.test(id)) return responder(req, res, 400, { ok: false, erro: 'pedido' });
      if (!vivo) return responder(req, res, 502, { ok: false, erro: 'drive' });
      let l;
      try { l = await lugarDe(id); } catch (e) { console.error('onde fica a pasta:', e.message); return responder(req, res, 502, { ok: false, erro: 'drive' }); }
      if (!l) return responder(req, res, 404, { ok: false, erro: 'nao_encontrado' });
      if (!podeAbrir(al, l.d, l.p)) return responder(req, res, 403, { ok: false, erro: 'permissao' });
      return responder(req, res, 200, { ok: true, d: l.d, p: l.p });
    }

    const p = caminhoOk(corpo.p === undefined ? '' : corpo.p);
    const d = corpo.d === undefined || corpo.d === '' ? '' : String(corpo.d);
    if (p === null || (d && !ID_OK.test(d))) return responder(req, res, 400, { ok: false, erro: 'pedido' });
    if (!podeAbrir(al, d, p)) return responder(req, res, 403, { ok: false, erro: 'permissao' });
    if (!vivo) return responder(req, res, 502, { ok: false, erro: 'drive' });
    const todos = await compartilhados();
    if (d && !todos.some((x) => x.id === d)) return responder(req, res, 404, { ok: false, erro: 'nao_encontrado' });

    let lista;
    try { lista = await listar(d, p, corpo.novo === true); } catch (e) {
      const sumiu = /not found|notFound|n[aã]o encontrad/i.test(e.message);
      if (!sumiu) console.error('listar:', e.message);
      return responder(req, res, sumiu ? 404 : 502, { ok: false, erro: sumiu ? 'nao_encontrado' : 'drive' });
    }
    if (caminho === '/pasta') {
      // antes de baixar a pasta: quantos arquivos e quanto pesa (a página mostra e a pessoa confirma)
      if (!MIDIA) return responder(req, res, 503, { ok: false, erro: 'sem_midia' });
      if (!p) return responder(req, res, 400, { ok: false, erro: 'pedido' });
      const b = bilheteDe(corpo.token, eu.marca, d, p, lista);
      let plano;
      try { plano = await planoDaPasta(b, bilhetes.get(b)); } catch (e) { console.error('baixar pasta:', e.message); return responder(req, res, 502, { ok: false, erro: 'drive' }); }
      const conta = { arquivos: plano.arqs.length, bytes: plano.bytes, videos: plano.videos, docs: plano.docs };
      if (plano.grande) return responder(req, res, 200, { ok: false, erro: 'grande', ...conta });
      if (!plano.arqs.length) return responder(req, res, 200, { ok: false, erro: 'vazia', ...conta });
      const fora = { ok: true, b, nome: plano.nome + '.zip', ...conta };
      // com o relé ligado, o navegador busca os arquivos por ele e monta o .zip ali mesmo (bem mais rápido):
      // vai a lista com o código, o caminho dentro do .zip, o tamanho e a data de cada arquivo
      if (RELE) { fora.v = RELE; fora.lista = plano.arqs.map((a) => ({ i: a.id, c: a.nomeBuf.toString('utf8'), t: a.tam, h: a.hora, d: a.dia })); }
      return responder(req, res, 200, fora);
    }
    const inicio = !d && !p, parte = al !== 'tudo';
    // quem tem pastas escolhidas: no início aparecem só elas (os arquivos soltos do Meu Drive, não)
    const fora = { ok: true, itens: parte && inicio ? lista.itens.filter((x) => x.pasta && al.m.has(x.n)) : lista.itens };
    if (lista.cortado) fora.cortado = true;
    if (inicio) fora.drives = parte ? todos.filter((x) => al.c.has(x.id)) : todos;
    if (parte) fora.parte = true;
    // para a tela em que o admin escolhe as pastas de cada pessoa (com DRIVE_QUEM=admin a escolha não vale: só admins veem)
    if (inicio && eu.papel === 'admin') { fora.padrao = PADRAO; if (QUEM === 'admin') fora.fechado = true; }
    if (inicio && MIDIA) fora.busca = true; // dá para procurar pasta pelo nome e abrir uma pasta pelo endereço dela
    if (MIDIA && !(parte && inicio)) fora.b = bilheteDe(corpo.token, eu.marca, d, p, lista);
    if (fora.b && RELE) fora.v = RELE; // por onde os arquivos chegam mais rápido (o relé); sem isto, vêm por aqui mesmo
    return responder(req, res, 200, fora);
  } catch (e) {
    console.error('erro:', e.message);
    if (res.headersSent) return res.destroy();
    return responder(req, res, 500, { ok: false, erro: 'erro' });
  }
});

srv.listen(PORTA, () => {
  console.log(`Serviço do Drive do Criativo na porta ${PORTA}. Quem vê: ${QUEM === 'time' ? `todo o time (sem pastas escolhidas: ${PADRAO})` : 'só admins'}.${PASTA_ID ? ' Preso a uma pasta.' : ''} Ver e baixar por aqui: ${MIDIA ? 'sim' : 'não (falta o aplicativo do Google próprio)'}.`);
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
