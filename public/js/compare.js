// Ezber ve telaffuz karşılaştırma motoru.
// Hedef metin ile konuşmadan elde edilen metni kelime kelime hizalar.
// Mobil uygulamaya (Flutter/Dart) taşınırken bu dosya birebir çevrilebilir.

import { esc } from './ui.js';

const LEVELS = {
  kolay: { ok: 0.75, near: 0.45 },
  orta: { ok: 0.85, near: 0.55 },
  siki: { ok: 0.999, near: 0.6 },
};

export function thresholds(strictness) {
  return LEVELS[strictness] || LEVELS.orta;
}

/** Bir kelimeyi karşılaştırma için sadeleştirir (küçük harf, noktalama, Arapça hareke vb.). */
export function normalizeWord(word, lang = 'tr-TR') {
  let s = String(word).normalize('NFKC');
  try { s = s.toLocaleLowerCase(lang); } catch { s = s.toLowerCase(); }
  s = s
    // Arapça: hareke, tatvil ve Kur'an işaretlerini kaldır, elif/ye/te-marbuta birleştir
    .replace(/[ؐ-ًؚ-ٰٟـۖ-ۭ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    // Türkçe şapkalı harfler
    .replace(/â/g, 'a').replace(/î/g, 'i').replace(/û/g, 'u')
    // kesme işaretleri ve noktalama
    .replace(/[’'`´]/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
  return s;
}

/** Metni gösterim için parçalara ayırır; karşılaştırılabilir kelimelere sıra numarası (wi) verir. */
export function tokenize(text, lang) {
  const parts = String(text || '').split(/(\s+)/);
  const tokens = [];
  let wi = 0;
  for (const part of parts) {
    if (!part) continue;
    if (/^\s+$/.test(part)) { tokens.push({ ws: true, raw: part }); continue; }
    const norm = normalizeWord(part, lang);
    tokens.push({ raw: part, norm, wi: norm ? wi++ : -1 });
  }
  return tokens;
}

/** Karşılaştırılabilir (sadeleştirilmiş) kelime listesi. */
export function words(text, lang) {
  return String(text || '')
    .split(/\s+/)
    .map((w) => normalizeWord(w, lang))
    .filter(Boolean);
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Uint16Array(n + 1);
  let cur = new Uint16Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

/** 0..1 arası benzerlik. */
export function similarity(a, b) {
  if (a === b) return 1;
  const m = Math.max(a.length, b.length);
  return m ? 1 - levenshtein(a, b) / m : 0;
}

/** Eşik değerlerine göre ayarlanmış benzerlik: kısa kelimelerde tek harf farkını telaffuz hatası say. */
export function wordScore(a, b, th) {
  const s = similarity(a, b);
  if (s < th.near && Math.min(a.length, b.length) >= 2 && levenshtein(a, b) === 1) return th.near;
  return s;
}

/**
 * Hedef kelimeler (ref) ile söylenen kelimeleri (hyp) hizalar.
 * Her hedef kelime için durum: ok | near (telaffuz) | wrong (yanlış kelime) | missing (söylenmedi)
 */
export function align(ref, hyp, th) {
  const n = ref.length, m = hyp.length, W = m + 1;
  const D = new Float32Array((n + 1) * W);
  const B = new Uint8Array((n + 1) * W); // 0 çapraz, 1 yukarı (eksik), 2 sol (fazla)
  const S = new Float32Array((n + 1) * W);
  for (let i = 1; i <= n; i++) { D[i * W] = i; B[i * W] = 1; }
  for (let j = 1; j <= m; j++) { D[j] = j; B[j] = 2; }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const s = wordScore(ref[i - 1], hyp[j - 1], th);
      S[i * W + j] = s;
      const sub = s >= th.ok ? 0 : s >= th.near ? 0.1 + 0.5 * (1 - s) : 1;
      const diag = D[(i - 1) * W + j - 1] + sub;
      const up = D[(i - 1) * W + j] + 1;
      const left = D[i * W + j - 1] + 1;
      let best = diag, b = 0;
      if (up < best) { best = up; b = 1; }
      if (left < best) { best = left; b = 2; }
      D[i * W + j] = best;
      B[i * W + j] = b;
    }
  }
  const refRes = new Array(n);
  const extras = []; // {before: refIndex, word}
  let i = n, j = m;
  while (i > 0 || j > 0) {
    const b = B[i * W + j];
    if (i > 0 && j > 0 && b === 0) {
      const s = S[i * W + j];
      const status = s >= th.ok ? 'ok' : s >= th.near ? 'near' : 'wrong';
      refRes[i - 1] = { status, heard: hyp[j - 1], sim: s };
      i--; j--;
    } else if (i > 0 && (j === 0 || b === 1)) {
      refRes[i - 1] = { status: 'missing', heard: null, sim: 0 };
      i--;
    } else {
      extras.push({ before: i, word: hyp[j - 1] });
      j--;
    }
  }
  extras.reverse();
  return { ref: refRes, extras };
}

/** Hedef metin ile konuşma metnini karşılaştırır ve puanlar. */
export function compareTexts(targetText, spokenText, lang, strictness) {
  const th = thresholds(strictness);
  const ref = words(targetText, lang);
  const hyp = words(spokenText, lang);
  const { ref: refRes, extras } = align(ref, hyp, th);
  const counts = { ok: 0, near: 0, wrong: 0, missing: 0, extra: extras.length, total: ref.length };
  refRes.forEach((r) => counts[r.status]++);
  const n = Math.max(1, ref.length);
  const memory = Math.round((100 * (counts.ok + counts.near)) / n);
  const pron = counts.ok + counts.near ? Math.round((100 * counts.ok) / (counts.ok + counts.near)) : 0;
  const overall = Math.max(0, Math.round((100 * (counts.ok + 0.6 * counts.near - 0.25 * counts.extra)) / n));
  return { ref: refRes, extras, counts, scores: { memory, pron, overall } };
}

/** Karşılaştırma sonucunu renkli metin olarak HTML'e çevirir. */
export function renderComparison(targetText, lang, result) {
  const tokens = tokenize(targetText, lang);
  const extrasBefore = new Map();
  for (const e of result.extras) {
    if (!extrasBefore.has(e.before)) extrasBefore.set(e.before, []);
    extrasBefore.get(e.before).push(e.word);
  }
  const extraHtml = (idx) => (extrasBefore.get(idx) || [])
    .map((w) => `<span class="w extra" title="Metinde yok, fazladan söylendi">+${esc(w)}</span> `).join('');
  let html = '';
  for (const t of tokens) {
    if (t.ws) { html += t.raw.includes('\n') ? '<br>'.repeat(Math.min(2, (t.raw.match(/\n/g) || []).length)) : ' '; continue; }
    if (t.wi < 0) { html += `<span class="w punct">${esc(t.raw)}</span>`; continue; }
    html += extraHtml(t.wi);
    const r = result.ref[t.wi] || { status: 'missing' };
    const title = {
      ok: 'Doğru',
      near: `Telaffuz hatası – duyulan: “${r.heard}”`,
      wrong: `Yanlış kelime – duyulan: “${r.heard}”`,
      missing: 'Söylenmedi / atlandı',
    }[r.status];
    html += `<span class="w ${r.status}" title="${esc(title)}">${esc(t.raw)}</span>`;
  }
  html += extraHtml(result.ref.length);
  return html;
}

/** Hata listesi (eksik, telaffuz, yanlış) */
export function issueList(targetText, lang, result) {
  const tokens = tokenize(targetText, lang).filter((t) => t.wi >= 0);
  const out = { near: [], wrong: [], missing: [] };
  tokens.forEach((t) => {
    const r = result.ref[t.wi];
    if (!r || r.status === 'ok') return;
    out[r.status].push({ expected: t.raw.replace(/[^\p{L}\p{N}'’؀-ۿ]/gu, ''), heard: r.heard });
  });
  return out;
}
