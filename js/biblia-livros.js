/* =========================================================
   Livros da Bíblia (códigos USFM usados pela API da YouVersion)
   Usado pelo leitor (biblia/) e pela Área do Membro (membro/).
   ========================================================= */
window.CHAMA_BIBLIA = (() => {
  'use strict';

  const LIST = [
    ['GEN', 'Gênesis', 'Gn', 50], ['EXO', 'Êxodo', 'Êx', 40], ['LEV', 'Levítico', 'Lv', 27], ['NUM', 'Números', 'Nm', 36],
    ['DEU', 'Deuteronômio', 'Dt', 34], ['JOS', 'Josué', 'Js', 24], ['JDG', 'Juízes', 'Jz', 21], ['RUT', 'Rute', 'Rt', 4],
    ['1SA', '1 Samuel', '1Sm', 31], ['2SA', '2 Samuel', '2Sm', 24], ['1KI', '1 Reis', '1Rs', 22], ['2KI', '2 Reis', '2Rs', 25],
    ['1CH', '1 Crônicas', '1Cr', 29], ['2CH', '2 Crônicas', '2Cr', 36], ['EZR', 'Esdras', 'Ed', 10], ['NEH', 'Neemias', 'Ne', 13],
    ['EST', 'Ester', 'Et', 10], ['JOB', 'Jó', 'Jó', 42], ['PSA', 'Salmos', 'Sl', 150], ['PRO', 'Provérbios', 'Pv', 31],
    ['ECC', 'Eclesiastes', 'Ec', 12], ['SNG', 'Cânticos', 'Ct', 8], ['ISA', 'Isaías', 'Is', 66], ['JER', 'Jeremias', 'Jr', 52],
    ['LAM', 'Lamentações', 'Lm', 5], ['EZK', 'Ezequiel', 'Ez', 48], ['DAN', 'Daniel', 'Dn', 12], ['HOS', 'Oseias', 'Os', 14],
    ['JOL', 'Joel', 'Jl', 3], ['AMO', 'Amós', 'Am', 9], ['OBA', 'Obadias', 'Ob', 1], ['JON', 'Jonas', 'Jn', 4],
    ['MIC', 'Miqueias', 'Mq', 7], ['NAM', 'Naum', 'Na', 3], ['HAB', 'Habacuque', 'Hc', 3], ['ZEP', 'Sofonias', 'Sf', 3],
    ['HAG', 'Ageu', 'Ag', 2], ['ZEC', 'Zacarias', 'Zc', 14], ['MAL', 'Malaquias', 'Ml', 4],
    ['MAT', 'Mateus', 'Mt', 28], ['MRK', 'Marcos', 'Mc', 16], ['LUK', 'Lucas', 'Lc', 24], ['JHN', 'João', 'Jo', 21],
    ['ACT', 'Atos', 'At', 28], ['ROM', 'Romanos', 'Rm', 16], ['1CO', '1 Coríntios', '1Co', 16], ['2CO', '2 Coríntios', '2Co', 13],
    ['GAL', 'Gálatas', 'Gl', 6], ['EPH', 'Efésios', 'Ef', 6], ['PHP', 'Filipenses', 'Fp', 4], ['COL', 'Colossenses', 'Cl', 4],
    ['1TH', '1 Tessalonicenses', '1Ts', 5], ['2TH', '2 Tessalonicenses', '2Ts', 3], ['1TI', '1 Timóteo', '1Tm', 6],
    ['2TI', '2 Timóteo', '2Tm', 4], ['TIT', 'Tito', 'Tt', 3], ['PHM', 'Filemom', 'Fm', 1], ['HEB', 'Hebreus', 'Hb', 13],
    ['JAS', 'Tiago', 'Tg', 5], ['1PE', '1 Pedro', '1Pe', 5], ['2PE', '2 Pedro', '2Pe', 3], ['1JN', '1 João', '1Jo', 5],
    ['2JN', '2 João', '2Jo', 1], ['3JN', '3 João', '3Jo', 1], ['JUD', 'Judas', 'Jd', 1], ['REV', 'Apocalipse', 'Ap', 22],
  ];
  const BOOKS = LIST.map(([id, name, abbr, chapters], i) => ({ id, name, abbr, chapters, testament: i < 39 ? 'AT' : 'NT', index: i }));
  const byId = (id) => BOOKS.find((b) => b.id === String(id || '').toUpperCase());

  const lower = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');
  const norm = (s) => lower(s).normalize('NFD').replace(/[̀-ͯ]/g, '');
  const ALIASES = { cantares: 'SNG', canticodoscanticos: 'SNG', canticos: 'SNG', salmo: 'PSA', atosdosapostolos: 'ACT', apocalipsedejoao: 'REV' };

  function findBook(text) {
    const l = lower(text);
    const n = norm(text);
    if (!n) return null;
    // 1º com acento (diferencia "Jó" de "Jo"), depois sem acento, depois começo do nome
    return BOOKS.find((b) => lower(b.name) === l || lower(b.abbr) === l)
      || byId(ALIASES[n])
      || BOOKS.find((b) => norm(b.name) === n || norm(b.abbr) === n)
      || BOOKS.find((b) => norm(b.name).startsWith(n))
      || byId(text);
  }

  // "João 3", "jo 3:16", "1 Coríntios 13", "Sl 23", "JHN.3.16" → { book, chapter, verse }
  function parseRef(text) {
    const t = String(text || '').trim();
    let m = t.match(/^([1-4A-Za-z]{3})\.(\d+)(?:\.(\d+))?$/);
    if (m && byId(m[1])) return clamp(byId(m[1]), +m[2], m[3] ? +m[3] : null);
    m = t.match(/^(.*?[^\d\s])\s*(\d+)?(?:\s*[:.,]\s*(\d+)(?:\s*[-–]\s*\d+)?)?\s*$/);
    if (!m) return null;
    const book = findBook(m[1]);
    if (!book) return null;
    return clamp(book, m[2] ? +m[2] : 1, m[3] ? +m[3] : null);
  }
  const clamp = (book, chapter, verse) => ({ book, chapter: Math.min(Math.max(1, chapter || 1), book.chapters), verse: verse || null });

  // leitura de um plano: "João 3", "Jo 3:16", "Mateus 6:16-18", "Gênesis 1-3", "Gênesis 1 a 3", "Mateus 5:1-7:29"
  // → { book, chapter, chapterTo, verse, verseTo, label } (verse = null quando é o capítulo inteiro)
  function parsePassage(text) {
    const t = String(text || '').trim().replace(/\s+/g, ' ');
    const m = t.match(/^(.*?[^\d\s])\s*(\d+)(.*)$/);
    if (!m) return null;
    const book = findBook(m[1]);
    if (!book) return null;
    const ch = Math.min(Math.max(1, +m[2]), book.chapters);
    const rest = m[3].trim();
    const ATE = '(?:-|–|—|a|até|ate)';
    let chapterTo = ch;
    let verse = null;
    let verseTo = null;
    let r;
    if ((r = rest.match(new RegExp(`^[:.,]\\s*(\\d+)\\s*${ATE}\\s*(\\d+)\\s*[:.,]\\s*(\\d+)$`, 'i')))) {
      chapterTo = +r[2];                       // 5:1-7:29: vários capítulos inteiros
    } else if ((r = rest.match(new RegExp(`^[:.,]\\s*(\\d+)(?:\\s*(?:${ATE}|e)\\s*(\\d+))?$`, 'i')))) {
      verse = +r[1];
      verseTo = Math.max(verse, r[2] ? +r[2] : verse);
    } else if ((r = rest.match(new RegExp(`^(?:${ATE}|e)\\s*(\\d+)$`, 'i')))) {
      chapterTo = +r[1];
    } else if (rest) {
      return null;
    }
    chapterTo = Math.min(Math.max(ch, chapterTo), book.chapters);
    const label = `${book.name} ${ch}${verse ? `:${verse}${verseTo > verse ? `-${verseTo}` : ''}` : ''}${chapterTo > ch ? `–${chapterTo}` : ''}`;
    return { book, chapter: ch, chapterTo, verse, verseTo, label };
  }

  // "JHN.1.5" → "João 1:5"
  function label(usfm) {
    const [id, ch, v] = String(usfm || '').split('.');
    const b = byId(id);
    if (!b) return usfm;
    return `${b.name} ${ch}${v ? `:${v}` : ''}`;
  }

  return { BOOKS, byId, findBook, parseRef, parsePassage, label };
})();
