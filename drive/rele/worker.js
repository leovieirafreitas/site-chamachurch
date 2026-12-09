// Relé do Drive do Criativo (Cloudflare Workers).
//
// Para que serve: o arquivo do Google Drive chega a quem pediu por um ponto da rede do Cloudflare perto da
// pessoa, direto do Google, sem dar a volta pelo servidor do Criativo (que tem um caminho lento até algumas
// operadoras). Dois endereços:
//   /ver/<bilhete>/<arquivo>     assistir vídeo, ouvir áudio e ver a foto original dentro do Criativo
//   /baixar/<bilhete>/<arquivo>  baixar um arquivo (foto, vídeo, PDF, áudio, design). É também por aqui que a
//                                página busca os arquivos do "baixar pasta" e monta o .zip no navegador.
//                                Download que cai no meio continua de onde parou (o arquivo vai com uma marca,
//                                "ETag", e o navegador pede só o que falta).
//
// Como funciona:
//   1. A página pede o arquivo aqui, com o mesmo bilhete que usaria no serviço do Drive.
//   2. Este relé pergunta ao serviço do Drive (PORTEIRO) se aquele bilhete pode ver ou baixar aquele arquivo. A
//      pergunta vai com a chave do relé (RELE_CHAVE). O serviço confere o bilhete, a sessão e a permissão, como
//      sempre, e devolve uma autorização do Google que vence sozinha (só de leitura).
//   3. O relé busca o arquivo no Google e repassa, pedaço por pedaço. Nada é guardado aqui.
//   A resposta do serviço vale 1 minuto na memória; depois disso a pergunta é feita de novo.
//
// O que precisa estar configurado (wrangler.toml e um segredo):
//   PORTEIRO    endereço do serviço do Drive do Criativo
//   ORIGENS     endereços do site que podem ler os arquivos por aqui (separados por vírgula): o "baixar pasta"
//               e a conferência antes de baixar são feitos pela página, de outro endereço
//   RELE_CHAVE  segredo; o mesmo valor fica na variável RELE_CHAVE do serviço do Drive
//   GOOGLE_API  só nos testes (um Google de mentira)

const CAMINHO = /^\/(ver|baixar)\/([a-f0-9]{48})\/([A-Za-z0-9_-]{5,200})$/;
const FAIXA = /^bytes=(\d+-\d*|-\d+)$/;
const TIPO = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/;
// o nome do arquivo no download, do jeito que o serviço monta (sem quebra de linha nem nada fora do esperado)
const ANEXO = /^attachment; filename="[\x20\x21\x23-\x5b\x5d-\x7e]{1,255}"; filename\*=UTF-8''[A-Za-z0-9%._~!$&+^`|-]{1,2500}$/;
const SEGURO = { 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'cross-origin', 'referrer-policy': 'no-referrer' };
const MARCA = /^[a-f0-9]{16,64}$/;
const guardados = new Map(); // "tipo|bilhete|arquivo" -> { ate, t: autorização do Google, tipo, anexo, marca }

// a página do Criativo (e só ela) pode ler a resposta daqui
function leitura(req, env) {
  const origem = req.headers.get('origin');
  const lista = String(env.ORIGENS || '').split(',').map((x) => x.trim()).filter(Boolean);
  return origem && lista.includes(origem) ? { 'access-control-allow-origin': origem, vary: 'Origin' } : {};
}

const texto = (status, extra) => new Response(status === 200 ? 'ok' : 'Não foi possível abrir este arquivo.', {
  status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...SEGURO, ...(extra || {}) },
});

// a marca de uma autorização (não dá para voltar dela para a autorização)
async function marca(t) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
  return [...h.subarray(0, 8)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// pergunta ao serviço do Drive se este bilhete pode ver (ou baixar) este arquivo
async function perguntar(env, pedido, b, id, recusada) {
  let r;
  try {
    r = await fetch(String(env.PORTEIRO).replace(/\/+$/, '') + '/rele', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.RELE_CHAVE },
      body: JSON.stringify(recusada ? { b, id, tipo: pedido, recusada } : { b, id, tipo: pedido }),
    });
  } catch { return { status: 502 }; }
  const j = r.ok ? await r.json().catch(() => null) : null;
  if (!j) return { status: 502 };
  if (!j.ok) return { status: [401, 403, 404, 415, 503].includes(j.status) ? j.status : 502 };
  if (typeof j.t !== 'string' || !j.t || typeof j.tipo !== 'string' || !TIPO.test(j.tipo)) return { status: 502 };
  if (pedido === 'ver' && !/^(video|audio|image)\//.test(j.tipo)) return { status: 502 };
  const agora = Date.now(), vence = Number(j.ate) > agora ? Number(j.ate) : agora + 60000;
  return { t: j.t, tipo: j.tipo, anexo: typeof j.anexo === 'string' && ANEXO.test(j.anexo) ? j.anexo : 'attachment', marca: pedido === 'baixar' && typeof j.marca === 'string' && MARCA.test(j.marca) ? `"${j.marca}"` : '', ate: Math.min(agora + 60000, vence - 30000) };
}

export default {
  async fetch(req, env) {
    const m = CAMINHO.exec(new URL(req.url).pathname);
    if (!m) return texto(404);
    const ler = leitura(req, env);
    if (req.method === 'OPTIONS') {
      // a página pergunta antes se pode pedir um pedaço do arquivo ("Range") de outro endereço
      if (!ler['access-control-allow-origin']) return texto(403);
      return new Response(null, { status: 204, headers: { ...ler, 'access-control-allow-methods': 'GET, HEAD', 'access-control-allow-headers': 'range', 'access-control-max-age': '86400' } });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return texto(404);
    if (!env.PORTEIRO || !env.RELE_CHAVE) return texto(503, ler);
    const [, pedido, b, id] = m, chave = pedido + '|' + b + '|' + id, api = String(env.GOOGLE_API || 'https://www.googleapis.com').replace(/\/+$/, '');
    let recusada = '';
    for (let i = 0; i < 2; i++) {
      let g = guardados.get(chave);
      if (!g || g.ate < Date.now()) {
        g = await perguntar(env, pedido, b, id, recusada);
        if (g.status) { guardados.delete(chave); return texto(g.status, ler); }
        if (guardados.size > 500) guardados.clear();
        guardados.set(chave, g);
      }
      if (req.method === 'HEAD') return texto(200, ler);
      const cab = { authorization: 'Bearer ' + g.t, 'accept-encoding': 'identity' };
      // o vídeo pede um pedaço de cada vez ("Range"): o pedido segue igual para o Google. Download retomado vem com
      // a marca do arquivo ("If-Range"): se o arquivo mudou desde então, vai o arquivo inteiro de novo.
      const faixa = req.headers.get('range'), seFor = req.headers.get('if-range');
      if (faixa && FAIXA.test(faixa) && (!seFor || (g.marca && seFor === g.marca))) cab.range = faixa;
      let up;
      try { up = await fetch(`${api}/drive/v3/files/${id}?alt=media&supportsAllDrives=true`, { headers: cab }); } catch { return texto(502, ler); }
      if (up.status === 401 && i === 0) {
        // o Google recusou a autorização: avisa o serviço (só com a marca dela), pega outra e tenta mais uma vez
        if (up.body) await up.body.cancel().catch(() => {});
        guardados.delete(chave);
        recusada = await marca(g.t);
        continue;
      }
      if (up.status === 416) {
        if (up.body) await up.body.cancel().catch(() => {});
        return texto(416, { ...ler, ...(up.headers.get('content-range') ? { 'content-range': up.headers.get('content-range') } : {}) });
      }
      if (up.status !== 200 && up.status !== 206) {
        if (up.body) await up.body.cancel().catch(() => {});
        return texto(up.status === 404 ? 404 : up.status === 403 ? 403 : 502, ler);
      }
      const h = new Headers(pedido === 'ver'
        ? { 'content-type': g.tipo, 'content-disposition': 'inline', 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=3600', 'content-security-policy': "default-src 'none'; sandbox", ...SEGURO, ...ler }
        : { 'content-type': g.tipo, 'content-disposition': g.anexo, 'accept-ranges': 'bytes', 'cache-control': 'private, no-store', ...(g.marca ? { etag: g.marca } : {}), ...SEGURO, ...ler });
      for (const k of ['content-length', 'content-range']) { const v = up.headers.get(k); if (v) h.set(k, v); }
      return new Response(up.body, { status: up.status, headers: h });
    }
    return texto(502, ler);
  },
};
