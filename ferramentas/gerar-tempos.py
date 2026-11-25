#!/usr/bin/env python3
"""
Bíblia · Chama Church: mede em que segundo do áudio começa cada versículo.

Por quê: o áudio narrado (Bible Brain) traz a introdução do livro e o anúncio
"Livro, capítulo N" antes do versículo 1, e os tempos que a API informa nem
sempre estão certos. Este programa OUVE cada capítulo (transcrição automática
com o Whisper, no próprio computador), compara o que foi falado com o texto da
Bíblia e grava o segundo exato em que cada versículo começa.

Resultado: biblia/tempos/<versao>/<LIVRO>.json, que o leitor do site usa para
começar direto no versículo 1 e acompanhar a narração.

Precisa de: whisper-cli (whisper.cpp), um modelo ggml (ex.: large-v3-turbo) e ffmpeg.
O áudio é baixado só para a medição e apagado em seguida.

Uso:
  python3 ferramentas/gerar-tempos.py --versao ntlh --livros NT --modelo /caminho/ggml-large-v3-turbo.bin
  python3 ferramentas/gerar-tempos.py --versao naa --livros PSA,JHN --capitulos 1-3 --modelo ...
  (--livros aceita TODOS, AT, NT ou códigos separados por vírgula)
"""
import argparse
import concurrent.futures as cf
import difflib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import unicodedata
import urllib.request

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

VERSOES = {
    'ntlh': {'texto': {'AT': 'PORNLHO_ET-json', 'NT': 'PORNLHN_ET-json'}, 'audio': {'AT': 'PO1NLHO1DA', 'NT': 'PO1NLHN1DA'}},
    'naa': {'texto': {'AT': 'PORBBSO_ET-json', 'NT': 'PORBBSN_ET-json'}, 'audio': {'AT': 'PORBBSO1DA', 'NT': 'PORBBSN1DA'}},
    'nvt': {'texto': {'AT': 'PORTHFO_ET-json', 'NT': 'PORTHFN_ET-json'}, 'audio': {'AT': 'PORTHFO1DA', 'NT': 'PORTHFN1DA'}},
}

# parágrafos que não são versículo
TITULOS = {'usfm:s', 'usfm:s1', 'usfm:s2', 'usfm:s3', 'usfm:ms', 'usfm:ms1', 'usfm:mr', 'usfm:d', 'usfm:sp', 'usfm:qa'}
IGNORAR = {'usfm:r', 'usfm:cl', 'usfm:b'}


def ler_config():
    s = open(os.path.join(RAIZ, 'js', 'config.js'), encoding='utf-8').read()
    url = re.search(r"supabaseUrl:\s*'([^']+)'", s).group(1).rstrip('/')
    key = re.search(r"supabaseKey:\s*'([^']+)'", s).group(1)
    return url, key


def ler_livros():
    s = open(os.path.join(RAIZ, 'js', 'biblia-livros.js'), encoding='utf-8').read()
    lista = re.findall(r"\['([A-Z0-9]{3})',\s*'([^']+)',\s*'([^']+)',\s*(\d+)\]", s)
    return [{'id': i, 'nome': n, 'capitulos': int(c), 'testamento': 'AT' if k < 39 else 'NT'} for k, (i, n, _a, c) in enumerate(lista)]


SUPA_URL, SUPA_KEY = ler_config()


def http(url, data=None, headers=None, tries=5, timeout=60):
    err = None
    for k in range(tries):
        try:
            req = urllib.request.Request(url, data=data, headers=headers or {})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # rede instável: espera e tenta de novo
            err = e
            time.sleep(2 + 4 * k)
    raise err


def rpc(kind, fileset, book, chapter):
    body = json.dumps({'p_kind': kind, 'p_fileset': fileset, 'p_book': book, 'p_chapter': chapter}).encode()
    for k in range(5):
        r = json.loads(http(f'{SUPA_URL}/rest/v1/rpc/bible_brain', body, {'apikey': SUPA_KEY, 'Content-Type': 'application/json'}))
        if r.get('ok'):
            return r
        if r.get('error') == 'nao_encontrado':
            return r
        time.sleep(3 + 5 * k)
    return r


def norm(s):
    s = unicodedata.normalize('NFD', s.lower())
    s = ''.join(c for c in s if unicodedata.category(c) != 'Mn')
    return re.findall(r'[a-z0-9]+', s)


def texto_do_capitulo(doc):
    """Texto na ordem de leitura: lista de (palavra, versículo ou None para título)."""
    out = []
    estado = {'v': None}

    def emit(txt, titulo):
        if titulo:
            out.extend((w, None) for w in norm(txt))
        elif estado['v'] is not None:
            out.extend((w, estado['v']) for w in norm(txt))

    def walk(content, titulo):
        for item in content or []:
            if isinstance(item, str):
                emit(item, titulo)
            elif isinstance(item, dict):
                t, st = item.get('type'), item.get('subtype')
                if t == 'wrapper':
                    if st == 'verses':
                        rotulado = any(isinstance(c, dict) and c.get('type') == 'mark' and c.get('subtype') == 'verses_label' for c in item.get('content') or [])
                        m = re.match(r'\d+', str((item.get('atts') or {}).get('number', '')))
                        if rotulado and m:
                            estado['v'] = int(m.group(0))
                    walk(item.get('content'), titulo)
                # marcas (números) e notas de rodapé não são lidas

    for block in (doc.get('sequence') or {}).get('blocks') or []:
        if block.get('type') == 'graft':
            seq = block.get('sequence') or {}
            if seq.get('type') == 'heading':
                for b in seq.get('blocks') or []:
                    if b.get('subtype') not in IGNORAR:
                        walk(b.get('content'), True)
            continue
        if block.get('type') != 'paragraph' or block.get('subtype') in IGNORAR:
            continue
        walk(block.get('content'), block.get('subtype') in TITULOS)
    return out


def silencios(ffmpeg, mp3):
    p = subprocess.run([ffmpeg, '-hide_banner', '-nostats', '-i', mp3, '-vn', '-af', 'silencedetect=noise=-35dB:d=0.12', '-f', 'null', '-'],
                       capture_output=True, text=True)
    ini = [float(x) for x in re.findall(r'silence_start: (-?[\d.]+)', p.stderr)]
    fim = [float(x) for x in re.findall(r'silence_end: (-?[\d.]+)', p.stderr)]
    m = re.search(r'Duration: (\d+):(\d+):([\d.]+)', p.stderr)
    dur = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)) if m else 0.0
    if len(ini) > len(fim):
        fim.append(dur)
    return list(zip(ini, fim)), dur


def palavras_do_whisper(path):
    d = json.load(open(path, encoding='utf-8'))
    out = []
    for s in d.get('transcription') or []:
        a = s['offsets']['from'] / 1000.0
        b = s['offsets']['to'] / 1000.0
        for w in norm(s.get('text') or ''):
            out.append((w, a, b))
    return out


def ancoras(ref, hyp):
    """Liga as palavras do texto às palavras ouvidas (só trechos de 2 ou mais palavras iguais em sequência)."""
    H = [h[0] for h in hyp]
    T = [r[0] for r in ref]
    sm = difflib.SequenceMatcher(None, H, T, autojunk=False)
    blocos = [(y, x, n) for x, y, n in sm.get_matching_blocks() if n >= 2]   # (posição no texto, posição na fala, tamanho)
    # Começo: um trecho curto do versículo 1 pode "casar" com uma frase parecida da introdução do livro,
    # minutos antes. Só vale o que fica colado no corpo do capítulo (primeiro trecho de 5+ palavras).
    k0 = next((k for k, b in enumerate(blocos) if b[2] >= 5), None)
    if k0:
        validos = blocos[k0:]
        prox = blocos[k0]
        for b in reversed(blocos[:k0]):
            folga_texto = prox[0] - (b[0] + b[2])
            folga_fala = prox[1] - (b[1] + b[2])
            if folga_fala <= 1.5 * folga_texto + 8:
                validos.insert(0, b)
                prox = b
        blocos = validos
    anc = {}
    for y, x, n in blocos:
        for k in range(n):
            anc[y + k] = x + k
    # as primeiras palavras do texto que ficaram sem par: procura de novo, só na fala logo antes do primeiro trecho casado
    if blocos and blocos[0][0] > 0:
        y0, x0, _n = blocos[0]
        jan = max(0, x0 - (2 * y0 + 8))
        sm2 = difflib.SequenceMatcher(None, H[jan:x0], T[:y0], autojunk=False)
        for x, y, n in sm2.get_matching_blocks():
            if n >= 2:
                for k in range(n):
                    anc[y + k] = jan + x + k
    return anc


def buracos(ref, hyp, dur):
    """Trechos em que a transcrição pulou a fala: muitas palavras seguidas do texto sem nada ouvido no lugar."""
    ref_v = [r for r in ref if r[1] is not None]
    if not hyp or not ref_v:
        return []
    anc = ancoras(ref_v, hyp)
    idx = sorted(anc)
    if not idx:
        return []
    out = []
    # começo do capítulo: as primeiras palavras do versículo 1 não foram ouvidas
    if idx[0] >= 4:
        tb = hyp[anc[idx[0]]][1]
        out.append((max(0.0, tb - idx[0] * 0.45 - 8.0), min(dur, tb + 1.0)))
    for k in range(1, len(idx) + 1):
        r_ant = idx[k - 1]
        r = idx[k] if k < len(idx) else len(ref_v)
        faltam = r - r_ant - 1
        if faltam < 8:
            continue
        jp = anc[r_ant]
        jn = anc[r] if k < len(idx) else len(hyp)
        if jn - jp - 1 >= 0.6 * faltam:
            continue
        x = jp
        while x > 0 and hyp[x][1] - hyp[x - 1][1] > 1.5:   # palavras "esticadas" já fazem parte do buraco
            x -= 1
        ta = hyp[x][1]
        if jn < len(hyp):
            y = jn
            while y < len(hyp) - 1 and hyp[y + 1][1] - hyp[y][1] > 1.5:
                y += 1
            tb = hyp[y][2]
        else:
            tb = dur
        if tb - ta < 3:
            continue
        out.append((max(0.0, ta - 1.0), min(dur, tb + 1.0)))
    out.sort()
    junto = []
    for t in out:
        if junto and t[0] <= junto[-1][1] + 2:
            junto[-1] = (junto[-1][0], max(junto[-1][1], t[1]))
        else:
            junto.append(t)
    return junto


def estranhos(ref, r):
    """Versículos cuja duração medida destoa muito do tamanho do texto (sinal de frase pulada ou "esticada")."""
    if not r:
        return []
    cheio, tit, pend = {}, {}, 0
    for w, v in ref:
        if v is None:
            pend += len(w) + 1
        else:
            if v not in cheio:
                tit[v] = pend
                pend = 0
            cheio[v] = cheio.get(v, 0) + len(w) + 1
    t = r['t']
    durs = [(t[i + 1][1] if i + 1 < len(t) else r['fim'] - 1.0) - t[i][1] for i in range(len(t))]
    taxas = sorted(cheio.get(t[i][0], 0) / durs[i] for i in range(len(t)) if durs[i] > 1 and cheio.get(t[i][0], 0) > 30)
    if not taxas:
        return []
    med = taxas[len(taxas) // 2]
    out = []
    for i in range(len(t)):
        extra = tit.get(t[i + 1][0], 0) / med if r['titulos_lidos'] and i + 1 < len(t) else 0   # título lido antes do próximo versículo
        esperado = cheio.get(t[i][0], 0) / med + extra
        if abs(durs[i] - esperado) > max(2.5, 0.5 * esperado):
            out.append((t[i][1], t[i][1] + durs[i]))
    return out


def suspeitas(d):
    """Janelas do áudio que vale ouvir de novo: trechos pulados + versículos com duração estranha."""
    r = alinhar(d['ref'], d['hyp'], d['pausas'], d['dur'])
    jan = list(buracos(d['ref'], d['hyp'], d['dur'])) + [(max(0.0, x - 5.0), min(d['dur'], y + 5.0)) for x, y in estranhos(d['ref'], r)]
    jan.sort()
    junto = []
    for t in jan:
        if junto and t[0] <= junto[-1][1] + 2:
            junto[-1] = (junto[-1][0], max(junto[-1][1], t[1]))
        else:
            junto.append(t)
    return junto, (len(junto), -len(ancoras(d['ref'], d['hyp'])))


def reparar(itens, a, pasta, rodada=0):
    """itens: [dict com ref, hyp, pausas, dur, mp3]. Ouve de novo, em separado, cada trecho suspeito e fica com o resultado se melhorar."""
    cortes = []
    for d in itens:
        for n, (ta, tb) in enumerate(suspeitas(d)[0]):
            if rodada:
                # O Whisper às vezes "desiste" do trecho inteiro depois de uma frase curta seguida de pausa longa
                # (o anúncio do capítulo, um título). Começar o recorte na pausa seguinte resolve.
                fins = [(0 if e - x >= 0.9 else 1, e) for x, e in d['pausas'] if e - x >= 0.3 and ta + 0.5 < e < tb - 3]
                fins.sort()   # primeiro as pausas longas (em ordem), depois as curtas
                if len(fins) < rodada:
                    continue
                ta = max(0.0, fins[rodada - 1][1] - 0.25)
            wav = os.path.join(pasta, f"reparo-{os.path.basename(d['mp3'])}-{rodada}-{n}.wav")
            subprocess.run([a.ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-ss', f'{ta:.2f}', '-t', f'{tb - ta:.2f}', '-i', d['mp3'], '-vn', '-ac', '1', '-ar', '16000', wav])
            if os.path.exists(wav):
                cortes.append((d, ta, tb, wav))
    if not cortes:
        return 0
    # 1ª tentativa: cada trecho ouvido sem contexto; 2ª: com contexto (os dois jeitos erram em lugares diferentes)
    extra = [] if rodada == 3 else ['-mc', '0']
    subprocess.run([a.whisper, '-m', a.modelo, '-l', 'pt', '-np', '-ml', '1', '-sow', *extra, '-oj', *[c[3] for c in cortes]],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for d, ta, tb, wav in cortes:
        try:
            novos = [(w, x + ta, y + ta) for w, x, y in palavras_do_whisper(wav + '.json')]
        except Exception:
            continue
        antes = suspeitas(d)[1]
        velho = d['hyp']
        d['hyp'] = sorted([h for h in velho if not (ta + 0.3 <= h[1] < tb - 0.3)] + [h for h in novos if ta + 0.3 <= h[1] < tb - 0.3], key=lambda h: h[1])
        if suspeitas(d)[1] >= antes:   # não melhorou: fica como estava
            d['hyp'] = velho
    return len(cortes)


def parecidas(x, y):
    """A transcrição troca plural, acento ou uma letra (algum/alguns, Isaque/Isaac). Palavra curta tem de ser igual."""
    if x == y:
        return True
    if min(len(x), len(y)) < 4:
        return False
    return x[:4] == y[:4] or difflib.SequenceMatcher(None, x, y).ratio() >= 0.8


def nota_inicio(R, fala):
    """R: primeiras palavras do versículo 1; fala: o que se ouve a partir do ponto testado.
    0 = não é o começo do versículo; quanto maior, mais certo (6 = as 4 palavras em ordem, desde a primeira)."""
    if not R or not fala:
        return 0
    m, pos = 0, 0
    for w in R:
        k = next((i for i in range(pos, min(len(fala), pos + 4)) if parecidas(w, fala[i])), None)
        if k is not None:
            pos = k + 1
            m += 1
    cedo = any(parecidas(R[0], f) for f in fala[:2]) or (len(R) > 1 and any(parecidas(R[1], f) for f in fala[:3]))
    if m < min(2, len(R)) or not cedo:
        return 0
    return m + (2 if parecidas(R[0], fala[0]) else 0)


def conferir_inicio(itens, a, pasta):
    """Prova dos nove do começo de cada capítulo: corta 6 s do áudio a partir do começo medido, ouve de novo e vê se
    é o versículo 1. Se não for, testa as pausas vizinhas e fica com a que começa no versículo 1."""
    def ouvir(lista, marca):
        cortes = []
        for n, (d, t) in enumerate(lista):
            wav = os.path.join(pasta, f"inicio-{marca}-{n}-{os.path.basename(d['mp3'])}.wav")
            subprocess.run([a.ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-ss', f'{t:.2f}', '-t', '6', '-i', d['mp3'], '-vn', '-ac', '1', '-ar', '16000', wav])
            if os.path.exists(wav):
                cortes.append((d, t, wav))
        if not cortes:
            return {}
        subprocess.run([a.whisper, '-m', a.modelo, '-l', 'pt', '-np', '-ml', '1', '-sow', '-mc', '0', '-oj', *[c[2] for c in cortes]],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        out = {}
        for d, t, wav in cortes:
            try:
                out[(id(d), t)] = [w for w, _x, _y in palavras_do_whisper(wav + '.json')]
            except Exception:
                pass
        return out

    def nota(d, fala):
        return nota_inicio(d['_v1_palavras'], fala)

    base = []
    for d in itens:
        r = alinhar(d['ref'], d['hyp'], d['pausas'], d['dur'])
        if not r:
            continue
        v1, d['_t0'] = r['t'][0]
        d['_t1'] = r['t'][1][1] if len(r['t']) > 1 else d['dur']
        d['_v1_palavras'] = [w for w, v in d['ref'] if v == v1][:4]
        base.append((d, d['_t0']))
    falas = ouvir(base, 'a')
    rever = []
    for d, t0 in base:
        fala = falas.get((id(d), t0))
        if fala is None:
            continue
        ok = nota(d, fala) > 0
        d['inicio'] = {'t': round(t0, 2), 'ok': ok, 'fala': ' '.join(fala[:8]), 'texto': ' '.join(d['_v1_palavras'])}
        if not ok:
            rever.append(d)
    # correção: o começo certo é o fim de alguma pausa vizinha (até 15 s antes ou depois)
    cand = []
    for d in rever:
        for x, e in d['pausas']:
            t = round(max(x + 0.02, e - 0.25), 2)
            if e - x >= 0.3 and abs(e - d['_t0']) <= 15 and abs(t - d['_t0']) > 0.3 and t < max(d['_t1'], d['_t0'] + 1) - 0.5:
                cand.append((d, t))
    falas = ouvir(cand, 'b') if cand else {}
    for d in rever:
        opcoes = sorted(((nota(d, falas.get((id(d), t), [])), -abs(t - d['_t0']), t) for dd, t in cand if dd is d), reverse=True)
        if opcoes and opcoes[0][0] >= min(5, len(d['_v1_palavras']) + 2):
            t = opcoes[0][2]
            d['inicio'] = {'t': t, 'ok': True, 'corrigido': True, 'antes': round(d['_t0'], 2),
                           'fala': ' '.join(falas[(id(d), t)][:8]), 'texto': ' '.join(d['_v1_palavras'])}
    for d in itens:
        d.pop('_t0', None)
        d.pop('_t1', None)
        d.pop('_v1_palavras', None)


def alinhar(ref, hyp, pausas, dur):
    """ref: [(palavra, versículo|None)], hyp: [(palavra, início, fim)] → tempos por versículo."""
    def casar(ref_):
        return ancoras(ref_, hyp)

    anc = casar(ref)
    tit = [i for i, r in enumerate(ref) if r[1] is None]
    titulos_lidos = bool(tit) and sum(1 for i in tit if i in anc) / len(tit) >= 0.4
    if tit and not titulos_lidos:
        ref = [r for r in ref if r[1] is not None]
        anc = casar(ref)

    idx_v = [i for i, r in enumerate(ref) if r[1] is not None]
    if not idx_v or not hyp:
        return None
    cobertura = sum(1 for i in idx_v if i in anc) / len(idx_v)
    ancorados = sorted(anc)

    primeiros = {}
    for i, r in enumerate(ref):
        if r[1] is not None and r[1] not in primeiros:
            primeiros[r[1]] = i

    import bisect
    tempos = []
    diretos = 0
    j_min = 0
    for v, r0 in sorted(primeiros.items(), key=lambda x: x[1]):
        if r0 in anc:
            j = anc[r0]
            diretos += 1
        else:
            k = bisect.bisect_right(ancorados, r0)
            if k < len(ancorados):
                ra = ancorados[k]
                j = anc[ra] - (ra - r0)      # conta as palavras para trás a partir da próxima palavra reconhecida
            elif ancorados:
                rp = ancorados[-1]
                j = anc[rp] + (r0 - rp)
            else:
                return None
            kp = bisect.bisect_left(ancorados, r0) - 1
            if kp >= 0:
                j = max(j, anc[ancorados[kp]] + 1)
        j = max(j_min, min(len(hyp) - 1, j))
        j_min = j
        tempos.append([v, hyp[j][1]])

    # encosta cada começo na pausa do narrador: um quarto de segundo antes de a voz voltar
    fins = [p[1] for p in pausas]
    for item in tempos:
        T = item[1]
        k = bisect.bisect_left(fins, T - 0.45)
        melhor, dist = None, 9.0
        while k < len(pausas) and pausas[k][0] <= T + 0.3:
            s, e = pausas[k]
            d = 0.0 if s - 0.1 <= T <= e + 0.15 else min(abs(T - s), abs(T - e))
            if d < dist:
                melhor, dist = (s, e), d
            k += 1
        if melhor:
            s, e = melhor
            item[1] = max(s + 0.02, e - 0.25)
        else:
            item[1] = max(0.0, T - 0.05)
    for i in range(1, len(tempos)):
        if tempos[i][1] < tempos[i - 1][1] + 0.2:
            tempos[i][1] = tempos[i - 1][1] + 0.2

    ult = max((anc[i] for i in idx_v if i in anc), default=len(hyp) - 1)
    fim = min(dur or hyp[ult][2] + 1.0, hyp[ult][2] + 1.0)
    return {
        't': [[v, round(t, 2)] for v, t in tempos],
        'fim': round(fim, 2),
        'cobertura': round(cobertura, 3),
        'diretos': round(diretos / len(tempos), 3),
        'titulos_lidos': titulos_lidos,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--versao', required=True, choices=sorted(VERSOES))
    ap.add_argument('--livros', default='TODOS')
    ap.add_argument('--capitulos', default='')
    ap.add_argument('--modelo', default=os.environ.get('WHISPER_MODELO', ''))
    ap.add_argument('--trabalho', default=os.path.join(RAIZ, '.tempos-trabalho'))
    ap.add_argument('--whisper', default=shutil.which('whisper-cli') or 'whisper-cli')
    ap.add_argument('--ffmpeg', default=os.environ.get('FFMPEG') or shutil.which('ffmpeg') or 'ffmpeg')
    ap.add_argument('--forcar', action='store_true', help='mede de novo o que já foi medido')
    ap.add_argument('--realinhar', action='store_true', help='refaz só a conta dos tempos, com o que já foi ouvido')
    ap.add_argument('--reparar', action='store_true', help='procura trechos que a transcrição pulou no que já foi ouvido, ouve de novo só esses trechos e realinha')
    ap.add_argument('--saida', default='', help='pasta de saída (padrão: biblia/tempos/<versao>)')
    a = ap.parse_args()
    if a.reparar:
        a.realinhar = True
    if (a.reparar or not a.realinhar) and (not a.modelo or not os.path.exists(a.modelo)):
        sys.exit('Informe o modelo do Whisper com --modelo /caminho/ggml-....bin')

    livros = ler_livros()
    alvo = a.livros.upper()
    if alvo in ('AT', 'NT'):
        livros = [b for b in livros if b['testamento'] == alvo]
    elif alvo != 'TODOS':
        ids = alvo.split(',')
        livros = [b for b in livros if b['id'] in ids]
    faixa = None
    if a.capitulos:
        x, _, y = a.capitulos.partition('-')
        faixa = (int(x), int(y or x))

    ver = VERSOES[a.versao]
    saida = a.saida or os.path.join(RAIZ, 'biblia', 'tempos', a.versao)
    os.makedirs(saida, exist_ok=True)
    os.makedirs(a.trabalho, exist_ok=True)
    rel = open(os.path.join(a.trabalho, f'relatorio-{a.versao}{"-realinhado" if a.realinhar else ""}.jsonl'), 'a', encoding='utf-8')

    for b in livros:
        arq = os.path.join(saida, f"{b['id']}.json")
        feito = json.load(open(arq, encoding='utf-8')) if os.path.exists(arq) else {}
        caps = [c for c in range(1, b['capitulos'] + 1) if (not faixa or faixa[0] <= c <= faixa[1]) and (a.forcar or a.realinhar or str(c) not in feito)]
        if not caps:
            continue
        t0 = time.time()
        pasta = os.path.join(a.trabalho, f"{'reparo-' if a.realinhar else ''}{a.versao}-{b['id']}")
        dados_dir = os.path.join(a.trabalho, 'dados', a.versao, b['id'])
        os.makedirs(pasta, exist_ok=True)
        os.makedirs(dados_dir, exist_ok=True)
        guardado = lambda c: os.path.join(dados_dir, f'{c}.json')

        def preparar(c):
            try:
                rt = rpc('text', ver['texto'][b['testamento']], b['id'], c)
                ra = rpc('audio', ver['audio'][b['testamento']], b['id'], c)
                if not rt.get('ok') or not ra.get('ok'):
                    return c, None, f"sem texto ou áudio ({rt.get('error')}/{ra.get('error')})"
                ref = texto_do_capitulo(json.loads(http(rt['url'])))
                mp3 = os.path.join(pasta, f'{c:03d}.mp3')
                open(mp3, 'wb').write(http(ra['url'], timeout=180))
                pausas, dur = silencios(a.ffmpeg, mp3)
                return c, {'ref': ref, 'mp3': mp3, 'pausas': pausas, 'dur': dur}, None
            except Exception as e:
                return c, None, f'erro ao baixar: {e}'

        # o que já foi ouvido fica guardado (só as palavras e os tempos, nunca o áudio): dá para realinhar sem ouvir de novo
        ouvir = [c for c in caps if a.forcar or not os.path.exists(guardado(c))]
        prontos = {}
        if ouvir and not a.realinhar:
            with cf.ThreadPoolExecutor(4) as ex:
                for c, dados, erro in ex.map(preparar, ouvir):
                    if erro:
                        print(f"  ! {b['id']} {c}: {erro}", flush=True)
                        rel.write(json.dumps({'livro': b['id'], 'cap': c, 'erro': erro}, ensure_ascii=False) + '\n')
                    else:
                        prontos[c] = dados
            if prontos:
                # -ml 1 -sow: uma palavra por linha, com o tempo de cada uma; -mc 0: cada trecho é ouvido sem "vício" do anterior
                cmd = [a.whisper, '-m', a.modelo, '-l', 'pt', '-np', '-ml', '1', '-sow', '-mc', '0', '-oj']
                subprocess.run(cmd + [prontos[c]['mp3'] for c in sorted(prontos)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                ouvidos = []
                for c in sorted(prontos):
                    d = prontos[c]
                    if not os.path.exists(d['mp3'] + '.json'):   # tenta de novo, sozinho
                        subprocess.run(cmd + [d['mp3']], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    try:
                        d['hyp'] = palavras_do_whisper(d['mp3'] + '.json')
                    except Exception as e:
                        print(f"  ! {b['id']} {c}: não consegui ouvir: {e}", flush=True)
                        rel.write(json.dumps({'livro': b['id'], 'cap': c, 'erro': 'sem transcrição'}, ensure_ascii=False) + '\n')
                        continue
                    d['cap'] = c
                    ouvidos.append(d)
                # a transcrição às vezes pula um trecho: esses pedaços são ouvidos de novo, em separado (até 2 vezes)
                for rodada in (0, 1, 2, 3):
                    if not reparar(ouvidos, a, pasta, rodada):
                        break
                conferir_inicio(ouvidos, a, pasta)
                for d in ouvidos:
                    json.dump({'ref': d['ref'], 'hyp': d['hyp'], 'pausas': d['pausas'], 'dur': d['dur'], 'inicio': d.get('inicio')}, open(guardado(d['cap']), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
        if a.reparar:
            pend = []
            for c in caps:
                if os.path.exists(guardado(c)):
                    d = json.load(open(guardado(c), encoding='utf-8'))
                    d['ref'] = [tuple(x) for x in d['ref']]
                    d['hyp'] = [tuple(x) for x in d['hyp']]
                    d['pausas'] = [tuple(x) for x in d['pausas']]
                    ini = d.get('inicio') or {}
                    firme = ini.get('ok') and not ini.get('corrigido') and nota_inicio(str(ini.get('texto', '')).split(), str(ini.get('fala', '')).split()) > 0
                    if suspeitas(d)[0] or not firme:
                        d.pop('inicio', None)
                        d['cap'] = c
                        pend.append(d)
            def baixar(d):
                try:
                    ra = rpc('audio', ver['audio'][b['testamento']], b['id'], d['cap'])
                    d['mp3'] = os.path.join(pasta, f"{d['cap']:03d}.mp3")
                    open(d['mp3'], 'wb').write(http(ra['url'], timeout=180))
                    return d
                except Exception as e:
                    print(f"  ! {b['id']} {d['cap']}: erro ao baixar para o reparo: {e}", flush=True)
                    return None
            with cf.ThreadPoolExecutor(4) as ex:
                ok = [d for d in ex.map(baixar, pend) if d]
            for rodada in (0, 1, 2, 3):
                if not reparar(ok, a, pasta, rodada):
                    break
            conferir_inicio(ok, a, pasta)
            for d in ok:
                resta = len(suspeitas(d)[0])
                if resta or not (d.get('inicio') or {}).get('ok'):
                    print(f"  {b['id']} {d['cap']}: {f'{resta} trecho(s) a rever' if resta else ''} {'' if (d.get('inicio') or {}).get('ok') else 'COMEÇO A REVER: ' + json.dumps(d.get('inicio'), ensure_ascii=False)}", flush=True)
                json.dump({'ref': d['ref'], 'hyp': d['hyp'], 'pausas': d['pausas'], 'dur': d['dur'], 'inicio': d.get('inicio')}, open(guardado(d['cap']), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
        shutil.rmtree(pasta, ignore_errors=True)   # o áudio não fica guardado

        audio_seg = 0.0
        n = 0
        for c in caps:
            if not os.path.exists(guardado(c)):
                continue
            d = json.load(open(guardado(c), encoding='utf-8'))
            audio_seg += d['dur']
            try:
                r = alinhar([tuple(x) for x in d['ref']], [tuple(x) for x in d['hyp']], [tuple(x) for x in d['pausas']], d['dur'])
            except Exception as e:
                r = None
                print(f"  ! {b['id']} {c}: erro ao alinhar: {e}", flush=True)
            if not r:
                rel.write(json.dumps({'livro': b['id'], 'cap': c, 'erro': 'sem alinhamento'}, ensure_ascii=False) + '\n')
                continue
            ini = d.get('inicio') or {}
            if ini.get('corrigido') and abs(ini.get('antes', -99) - r['t'][0][1]) < 0.3:
                r['t'][0][1] = ini['t']
                for i in range(1, len(r['t'])):
                    if r['t'][i][1] < r['t'][i - 1][1] + 0.2:
                        r['t'][i][1] = round(r['t'][i - 1][1] + 0.2, 2)
            n += 1
            feito[str(c)] = {'t': r['t'], 'fim': r['fim']}
            r['buracos'] = len(buracos([tuple(x) for x in d['ref']], [tuple(x) for x in d['hyp']], d['dur'])) + len(estranhos([tuple(x) for x in d['ref']], r))
            rel.write(json.dumps({'livro': b['id'], 'cap': c, 'inicio': r['t'][0][1], 'dur': round(d['dur'], 1), 'cobertura': r['cobertura'],
                                  'diretos': r['diretos'], 'titulos_lidos': r['titulos_lidos'], 'versiculos': len(r['t']), 'buracos': r['buracos'], 'inicio_ok': (d.get('inicio') or {}).get('ok') if abs(((d.get('inicio') or {}).get('t') or -9) - r['t'][0][1]) < 0.3 else None}, ensure_ascii=False) + '\n')
        rel.flush()
        if n:
            ordenado = {k: feito[k] for k in sorted(feito, key=int)}
            json.dump(ordenado, open(arq, 'w', encoding='utf-8'), separators=(',', ':'))
        dt = time.time() - t0
        print(f"{a.versao} {b['id']}: {n} capítulos, {audio_seg / 60:.0f} min de áudio em {dt:.0f} s", flush=True)
    rel.close()


if __name__ == '__main__':
    main()
