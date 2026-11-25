/* =========================================================
   Bíblia · alinhamento do texto com o áudio narrado
   Usado quando a API não informa o tempo de cada versículo
   (Antigo Testamento e algumas versões).

   Ideia: o narrador faz pausas entre frases. O site "ouve" o áudio,
   acha as pausas e encaixa o começo de cada versículo numa pausa
   perto do ponto esperado. O ponto esperado vem do tamanho do texto:
   quem lê X letras por segundo leva Y segundos em cada versículo.
   O começo e o fim ficam presos pelo tempo total do capítulo,
   então o erro não se acumula.
   ========================================================= */
(function (root) {
  'use strict';

  /* ---------- pausas ---------- */
  // amostras (Float32Array, mono) → lista de pausas [início, fim] em segundos
  function pausesFromSamples(data, sampleRate, minPause = 0.22) {
    const frame = 0.02;
    const n = Math.max(1, Math.round(sampleRate * frame));
    const count = Math.floor(data.length / n);
    const rms = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      let s = 0;
      const base = i * n;
      for (let k = 0; k < n; k++) { const x = data[base + k]; s += x * x; }
      rms[i] = Math.sqrt(s / n);
    }
    const sorted = Float32Array.from(rms).sort();
    const loud = sorted[Math.floor(count * 0.9)] || 0;
    const thr = loud * 0.07; // ~23 dB abaixo da fala forte
    const pauses = [];
    let start = -1;
    for (let i = 0; i <= count; i++) {
      const silent = i < count && rms[i] < thr;
      if (silent) { if (start < 0) start = i; }
      else if (start >= 0) {
        const a = start * frame;
        const e = i * frame;
        if (e - a >= minPause) pauses.push([a, e]);
        start = -1;
      }
    }
    return { pauses, duration: data.length / sampleRate };
  }

  // arquivo de áudio (ArrayBuffer) → pausas. Só no navegador.
  async function analyze(arrayBuffer) {
    const AC = root.OfflineAudioContext || root.webkitOfflineAudioContext;
    if (!AC) throw new Error('sem suporte a áudio');
    let ctx = null;
    for (const sr of [8000, 16000, 22050, 44100]) {
      try { ctx = new AC(1, 1, sr); break; } catch { /* tenta a próxima taxa */ }
    }
    if (!ctx) throw new Error('sem suporte a áudio');
    const buf = await new Promise((resolve, reject) => {
      const p = ctx.decodeAudioData(arrayBuffer, resolve, reject);
      if (p && typeof p.then === 'function') p.then(resolve, reject);
    });
    return pausesFromSamples(buf.getChannelData(0), buf.sampleRate);
  }

  /* ---------- alinhamento ---------- */
  // items: [{ v: número do versículo, chars: letras, head: letras de título lido antes dele }]
  // devolve { timings: [{ v, t }], rate, start, snapped } ou null
  function align(items, pauses, duration, chapter, opts = {}) {
    const N = items.length;
    if (N < 2 || !(duration > 5)) return null;
    const ratePrior = opts.ratePrior || 12.3;
    const W = opts.window || 6;           // segundos de folga em volta do ponto esperado

    // fim da fala: o áudio costuma terminar com ~2 s de silêncio
    let speechEnd = duration;
    const last = pauses[pauses.length - 1];
    if (last && last[1] >= duration - 0.2) speechEnd = last[0];

    // candidatos a começo de versículo: o fim de cada pausa
    const cand = pauses.filter((p) => p[1] < speechEnd - 0.2).map((p) => ({ t: p[1], d: p[1] - p[0] }));

    let best = null;
    // duas hipóteses: o narrador lê os títulos de seção em voz alta (1) ou não lê (0)
    // opts.headings: true/false quando já se sabe como é a gravação; sem isso, testa as duas
    for (const headMode of (opts.headings === true ? [1] : opts.headings === false ? [0] : [1, 0]))
    for (let r10 = 90; r10 <= 146; r10++) {
      const rate = r10 / 10;
      const exp = items.map((it) => Math.max(0.7, it.chars / rate) + (headMode && it.head ? 0.9 + (it.head / rate) * 0.55 : 0));
      let total = 0;
      for (const e of exp) total += e;
      const startEst = speechEnd - total;
      if (startEst < 2) continue;         // nesse ritmo o capítulo não caberia no áudio
      // capítulos comuns: a abertura ("Livro, capítulo N") é curta
      let penalty = 0.02 * (rate - ratePrior) ** 2;
      if (chapter > 1 && startEst > 9) penalty += 0.05 * (startEst - 9) ** 2;

      // ponto esperado de cada versículo
      const pos = new Array(N);
      let acc = startEst;
      for (let i = 0; i < N; i++) { pos[i] = acc; acc += exp[i]; }

      // candidatos por versículo: pausas a até W segundos do esperado + o próprio ponto esperado
      const lists = pos.map((p, i) => {
        const list = [{ t: p, d: 0, virtual: true }];
        for (const c of cand) {
          if (c.t < p - W) continue;
          if (c.t > p + W) break;
          if (i === 0 && c.t < 2) continue;
          list.push(c);
        }
        return list;
      });

      // programação dinâmica: escolhe uma pausa por versículo, sempre avançando no tempo
      const cost = lists.map((l) => new Float64Array(l.length).fill(Infinity));
      const back = lists.map((l) => new Int32Array(l.length).fill(-1));
      for (let j = 0; j < lists[0].length; j++) cost[0][j] = lists[0][j].virtual ? 0.6 : -0.35 * Math.min(lists[0][j].d, 1.2);
      for (let i = 1; i < N; i++) {
        const e = exp[i - 1];
        for (let j = 0; j < lists[i].length; j++) {
          const cj = lists[i][j];
          let bc = Infinity;
          let bk = -1;
          for (let k = 0; k < lists[i - 1].length; k++) {
            const seg = cj.t - lists[i - 1][k].t;
            if (seg < 0.25) continue;
            const d = seg - e;
            const c = cost[i - 1][k] + (d * d) / (e + 1.5);
            if (c < bc) { bc = c; bk = k; }
          }
          if (bk >= 0) {
            cost[i][j] = bc + (cj.virtual ? 0.6 : -0.35 * Math.min(cj.d, 1.2));
            back[i][j] = bk;
          }
        }
      }
      // o último versículo termina no fim da fala
      let bj = -1;
      let bc = Infinity;
      for (let j = 0; j < lists[N - 1].length; j++) {
        const d = speechEnd - lists[N - 1][j].t - exp[N - 1];
        const c = cost[N - 1][j] + (d * d) / (exp[N - 1] + 1.5);
        if (c < bc) { bc = c; bj = j; }
      }
      if (bj < 0) continue;
      const score = bc / N + penalty;
      if (!best || score < best.score) {
        const idx = new Array(N);
        idx[N - 1] = bj;
        for (let i = N - 1; i > 0; i--) idx[i - 1] = back[i][idx[i]];
        best = { score, rate, exp, headMode, starts: idx.map((j, i) => lists[i][j].t), snapped: idx.filter((j, i) => !lists[i][j].virtual).length };
      }
    }
    if (!best) return null;

    // ajuste do começo: se logo depois há outra pausa (fim do anúncio "capítulo N"), fica com a que encaixa melhor
    const s = best.starts;
    const e1 = best.exp[0];
    for (const c of cand) {
      if (c.t <= s[0] || c.t > s[0] + 2.8 || c.t >= s[1] - 0.6) continue;
      if (Math.abs(s[1] - c.t - e1) <= Math.abs(s[1] - s[0] - e1) + 0.15) s[0] = c.t;
    }

    return {
      timings: items.map((it, i) => ({ v: it.v, t: Math.round(s[i] * 100) / 100 })),
      rate: best.rate,
      headingsRead: !!best.headMode,
      score: best.score,
      start: s[0],
      snapped: best.snapped / N,
    };
  }

  root.CHAMA_ALINHAR = { pausesFromSamples, analyze, align };
})(typeof window !== 'undefined' ? window : globalThis);
