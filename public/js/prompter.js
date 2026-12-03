// Sufle modu: canlı dinler, metinde nerede olduğunu takip eder,
// takılınca ipucu verir, ayarlıysa telaffuzu anında düzeltir.
import { db, uid } from './db.js';
import { $, esc, toast, fmtDuration, scoreClass } from './ui.js';
import { saveSettings } from './settings.js';
import { Listener, speechSupported, ttsSupported, speak, stopSpeaking, keepAwake } from './speech.js';
import { tokenize, words, wordScore, thresholds } from './compare.js';

const LOOKAHEAD = 5;

export function renderPrompter(root, text, initialSettings) {
  let s = { ...initialSettings };
  const lang = text.lang || s.lang;
  const tokens = tokenize(text.body, lang);
  const ref = tokens.filter((t) => t.wi >= 0);   // karşılaştırılabilir kelimeler
  const n = ref.length;

  // Oturum durumu
  let status = new Array(n).fill(null);   // null | ok | near | missed
  let revealed = new Set();                // ipucuyla gösterilen kelimeler
  let pos = 0;                             // sıradaki beklenen kelime
  let committedHyp = 0;                    // işlenmiş kesin kelime sayısı
  let tentPos = 0;                         // ara sonuçlara göre geçici konum
  let lastProgress = Date.now();
  let hintLevel = 0;
  let hintedPositions = new Set();
  let stats = { hints: 0, corrections: 0, skipped: 0 };
  let corrections = [];                    // {expected, heard}
  let startedAt = 0;
  let running = false;
  let speaking = false;
  let listener = null;
  let timer = null;
  let wakeLock = null;

  root.innerHTML = `
    ${speechSupported ? '' : `<div class="card warn"><b>Bu tarayıcı canlı konuşma tanımayı desteklemiyor.</b>
      Sufle modu için Android'de Chrome, iPhone'da Safari kullan.</div>`}
    <section class="card prompter-card">
      <div class="row between">
        <div class="status" id="status"><span class="dot"></span><span class="label">Hazır</span></div>
        <label class="mini-switch"><input type="checkbox" id="hideTxt" ${s.hideText ? 'checked' : ''}> Metni gizle</label>
      </div>
      <div class="progress"><div class="bar" id="bar"></div></div>
      <div class="prompter ${s.hideText ? 'hide-upcoming' : ''}" id="pText" dir="auto"></div>
      <div class="hint" id="hint" hidden></div>
      <div class="correction" id="corr" hidden></div>
      <div class="heard" id="heard" dir="auto"></div>
      <div class="btns center">
        <button class="btn primary big" id="startBtn" ${speechSupported ? '' : 'disabled'}>🎙 Başla</button>
        <button class="btn" id="hintBtn">💡 İpucu</button>
        <button class="btn" id="resetBtn">↺ Baştan</button>
      </div>
      <p class="muted small center">Ezberden okumaya başla. ${s.silenceSec} sn takılırsan Sufle sıradaki kelimeleri ${s.hintVoice ? 'fısıldar' : 'gösterir'}.
        Bir kelimeye dokunarak oradan başlayabilirsin.</p>
    </section>

    <section class="card" id="summary" hidden></section>

    <details class="card">
      <summary>⚙️ Sufle ayarları</summary>
      <div class="form" id="quickSet">
        <label>Takılma süresi: <b data-v="silenceSec">${s.silenceSec} sn</b>
          <input type="range" name="silenceSec" min="1" max="10" step="0.5" value="${s.silenceSec}"></label>
        <label>İpucu kelime sayısı: <b data-v="hintWords">${s.hintWords}</b>
          <input type="range" name="hintWords" min="1" max="8" step="1" value="${s.hintWords}"></label>
        <label class="switch-row"><span>İpucunu sesli fısılda</span><input type="checkbox" name="hintVoice" ${s.hintVoice ? 'checked' : ''}></label>
        <label class="switch-row"><span>Telaffuzu anında düzelt</span><input type="checkbox" name="correctPron" ${s.correctPron ? 'checked' : ''}></label>
        <label class="switch-row"><span>Doğrusunu sesli söyle</span><input type="checkbox" name="correctVoice" ${s.correctVoice ? 'checked' : ''}></label>
        <label class="switch-row"><span>Atlanan kelimeleri uyar</span><input type="checkbox" name="warnSkipped" ${s.warnSkipped ? 'checked' : ''}></label>
      </div>
    </details>`;

  const pText = $('#pText', root);
  const hintEl = $('#hint', root);
  const corrEl = $('#corr', root);
  const heardEl = $('#heard', root);
  const startBtn = $('#startBtn', root);
  const statusEl = $('#status', root);

  // Metni kelime kelime çiz
  pText.innerHTML = tokens.map((t) => {
    if (t.ws) return t.raw.includes('\n') ? '<br>' : ' ';
    if (t.wi < 0) return `<span class="p">${esc(t.raw)}</span>`;
    return `<span class="w" data-i="${t.wi}">${esc(t.raw)}</span>`;
  }).join('');
  const wordEls = [...pText.querySelectorAll('.w')];

  function paint() {
    const th = Math.max(pos, tentPos);
    for (let i = 0; i < n; i++) {
      const el = wordEls[i];
      const st = status[i];
      el.className = 'w'
        + (st ? ` s-${st}` : '')
        + (!st && i < th ? ' s-tent' : '')
        + (i === th ? ' current' : '')
        + (revealed.has(i) ? ' revealed' : '');
    }
    $('#bar', root).style.width = `${n ? (100 * pos) / n : 0}%`;
    const cur = wordEls[th];
    if (cur && running) {
      const r = cur.getBoundingClientRect();
      if (r.top < 80 || r.bottom > window.innerHeight - 140) cur.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function setStatus(kind, label) {
    statusEl.className = `status ${kind}`;
    $('.label', statusEl).textContent = label;
  }

  // ---- Eşleştirme ----
  function matchStep(from, heard) {
    const th = thresholds(s.strictness);
    let nearJ = -1, nearS = 0;
    for (let j = from; j < Math.min(n, from + LOOKAHEAD); j++) {
      const sim = wordScore(ref[j].norm, heard, th);
      // Kısa kelimelerin (ve, bu, o…) yanlışlıkla atlamaya yol açmasını engelle
      const jumpOk = j === from || (ref[j].norm.length >= 3 && j - from <= LOOKAHEAD - 1);
      if (sim >= th.ok && jumpOk) return { j, kind: 'ok', sim };
      if (j === from && sim >= th.near && (sim >= 0.7 || ref[j].norm.length <= 3)) return { j, kind: 'near', sim };
      if (j <= from + 1 && sim >= th.near && sim > nearS) { nearJ = j; nearS = sim; }
    }
    if (nearJ >= 0) return { j: nearJ, kind: 'near', sim: nearS };
    return null;
  }

  function simulate(from, heardWords) {
    let p = from;
    for (const h of heardWords) {
      const m = matchStep(p, h);
      if (m) p = m.j + 1;
      if (p >= n) break;
    }
    return p;
  }

  function commitWord(heard) {
    if (pos >= n) return;
    const m = matchStep(pos, heard);
    if (!m) return;
    const skipped = [];
    for (let k = pos; k < m.j; k++) { status[k] = 'missed'; skipped.push(ref[k].raw); }
    status[m.j] = m.kind;
    pos = m.j + 1;
    progress();
    if (skipped.length) {
      stats.skipped += skipped.length;
      if (s.warnSkipped) showCorrection(`⚠️ Atladın: <b>${skipped.map(esc).join(' ')}</b>`);
    }
    if (m.kind === 'near') {
      stats.corrections++;
      const expected = cleanWord(ref[m.j].raw);
      corrections.push({ expected, heard });
      if (s.correctPron) {
        showCorrection(`🗣 Telaffuz: “${esc(heard)}” değil, <b>${esc(expected)}</b>`);
        if (s.correctVoice) say(expected);
      }
    }
    if (pos >= n) finish(true);
  }

  function progress() {
    lastProgress = Date.now();
    hintLevel = 0;
    hintEl.hidden = true;
  }

  const cleanWord = (w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

  function onUpdate(finalText, interim) {
    const fw = words(finalText, lang);
    for (let k = committedHyp; k < fw.length; k++) commitWord(fw[k]);
    committedHyp = fw.length;
    const iw = words(interim, lang);
    const newTent = iw.length ? simulate(pos, iw) : pos;
    if (newTent > tentPos || newTent > pos) progress();
    tentPos = newTent;
    heardEl.textContent = interim || '';
    paint();
  }

  // ---- İpuçları ----
  function showHint(level) {
    if (pos >= n) return;
    const count = s.hintWords;
    const from = pos;
    let html, spoken;
    const slice = (c) => ref.slice(from, Math.min(n, from + c));
    if (s.hintStyle === 'kademeli' && level === 1) {
      html = slice(count).map((t) => `${esc(cleanWord(t.raw).slice(0, 1))}<span class="dots">…</span>`).join(' ');
      spoken = cleanWord(ref[from].raw);
      revealed.add(from);
    } else {
      const c = (s.hintStyle === 'kademeli' ? level - 1 : level) >= 2 ? count * 2 : count;
      const ws = slice(c);
      ws.forEach((_, k) => revealed.add(from + k));
      html = ws.map((t) => esc(t.raw)).join(' ');
      spoken = ws.map((t) => cleanWord(t.raw)).join(' ');
    }
    if (!hintedPositions.has(from)) { hintedPositions.add(from); stats.hints++; }
    hintEl.innerHTML = `💡 <span dir="auto">${html}</span>`;
    hintEl.hidden = false;
    paint();
    if (s.hintVoice && running) say(spoken);
  }

  function nextHint() {
    hintLevel = Math.min(hintLevel + 1, 3);
    showHint(hintLevel);
    lastProgress = Date.now();
  }

  let corrTimer;
  function showCorrection(html) {
    corrEl.innerHTML = html;
    corrEl.hidden = false;
    clearTimeout(corrTimer);
    corrTimer = setTimeout(() => { corrEl.hidden = true; }, 4500);
  }

  async function say(phrase) {
    if (!ttsSupported || !phrase) return;
    speaking = true;
    setStatus('speaking', 'Sufle fısıldıyor…');
    listener?.pause();
    await speak(phrase, lang, s.ttsRate);
    speaking = false;
    lastProgress = Date.now();
    if (running) {
      listener?.resume();
      setStatus('listening', 'Dinleniyor…');
    }
  }

  function tickFn() {
    if (!running || speaking || pos >= n) return;
    if (Date.now() - lastProgress > s.silenceSec * 1000 && hintLevel < 3) nextHint();
  }

  // ---- Başlat / durdur ----
  async function start() {
    if (!speechSupported) return;
    if (pos >= n) resetSession();
    running = true;
    startedAt = startedAt || Date.now();
    committedHyp = 0;
    tentPos = pos;
    lastProgress = Date.now();
    $('#summary', root).hidden = true;
    startBtn.textContent = '⏹ Durdur';
    startBtn.classList.add('danger');
    setStatus('listening', 'Dinleniyor…');
    listener = new Listener({
      lang,
      onUpdate,
      onError: (code, msg) => {
        toast(msg, 5000);
        if (['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(code)) stop(false);
      },
    });
    listener.start();
    timer = setInterval(tickFn, 300);
    wakeLock = await keepAwake();
    paint();
  }

  async function stop(showSummary = true) {
    running = false;
    clearInterval(timer);
    stopSpeaking();
    const l = listener;
    listener = null;
    l?.abort();
    try { await wakeLock?.release(); } catch { /* yok say */ }
    wakeLock = null;
    startBtn.textContent = '🎙 Devam et';
    startBtn.classList.remove('danger');
    setStatus('', 'Durduruldu');
    heardEl.textContent = '';
    tentPos = pos;
    paint();
    if (showSummary && pos > 0) summary(false, l);
  }

  async function finish() {
    const l = listener;
    await stop(false);
    startBtn.textContent = '🎙 Yeniden başla';
    setStatus('done', 'Tamamlandı');
    toast('🎉 Metnin sonuna geldin!');
    summary(true, l);
  }

  function computeScore() {
    const ok = status.filter((x) => x === 'ok').length;
    const near = status.filter((x) => x === 'near').length;
    const hintPenalty = stats.hints * 0.5;
    return Math.max(0, Math.round((100 * (ok + 0.6 * near - hintPenalty)) / Math.max(1, n)));
  }

  async function summary(completed, l) {
    const duration = Date.now() - startedAt;
    const score = computeScore();
    const el = $('#summary', root);
    el.hidden = false;
    el.innerHTML = `
      <h3>${completed ? '🎉 Oturum tamamlandı' : 'Oturum özeti'}</h3>
      <div class="scores">
        <div class="score-box ${scoreClass(score)}"><b>%${score}</b><span>Puan</span></div>
        <div class="score-box"><b>${stats.hints}</b><span>İpucu</span></div>
        <div class="score-box"><b>${stats.corrections}</b><span>Telaffuz</span></div>
        <div class="score-box"><b>${stats.skipped}</b><span>Atlanan</span></div>
      </div>
      <p class="muted small">Süre: ${fmtDuration(duration)} · İlerleme: ${pos}/${n} kelime</p>
      ${corrections.length ? `<h4>Telaffuzuna dikkat</h4><p>${corrections.map((c) =>
        `<span class="chip">${esc(c.expected)}</span>`).join(' ')}</p>` : ''}
      <p class="muted small">Kırmızı çizgili kelimeleri atladın, sarılar telaffuz hatası, ipucu alınanlar mavi.</p>`;
    if (completed || pos > 0) {
      try {
        await db.put('attempts', {
          id: uid(),
          textId: text.id,
          mode: 'sufle',
          kind: 'sufle',
          createdAt: Date.now(),
          transcript: l?.fullText || '',
          scores: { overall: score, memory: Math.round((100 * status.filter((x) => x === 'ok' || x === 'near').length) / Math.max(1, n)), pron: 0 },
          stats: { ...stats, duration },
          media: null,
        });
      } catch (err) { console.warn(err); }
    }
  }

  function resetSession() {
    status = new Array(n).fill(null);
    revealed = new Set();
    hintedPositions = new Set();
    stats = { hints: 0, corrections: 0, skipped: 0 };
    corrections = [];
    pos = 0; tentPos = 0; hintLevel = 0;
    startedAt = running ? Date.now() : 0;
    hintEl.hidden = true;
    corrEl.hidden = true;
    $('#summary', root).hidden = true;
    lastProgress = Date.now();
    if (!running) { startBtn.textContent = '🎙 Başla'; setStatus('', 'Hazır'); }
    paint();
  }

  // ---- Olaylar ----
  startBtn.addEventListener('click', () => (running ? stop(true) : start()));
  $('#hintBtn', root).addEventListener('click', nextHint);
  $('#resetBtn', root).addEventListener('click', resetSession);
  $('#hideTxt', root).addEventListener('change', (e) => pText.classList.toggle('hide-upcoming', e.target.checked));

  pText.addEventListener('click', (e) => {
    const w = e.target.closest('.w');
    if (!w) return;
    const i = Number(w.dataset.i);
    for (let k = i; k < n; k++) { status[k] = null; revealed.delete(k); }
    pos = i; tentPos = i;
    progress();
    paint();
    toast(`“${cleanWord(ref[i].raw)}” kelimesinden devam`);
  });

  $('#quickSet', root).addEventListener('input', (e) => {
    const el = e.target;
    const val = el.type === 'checkbox' ? el.checked : Number(el.value);
    s = saveSettings({ [el.name]: val });
    const label = $(`[data-v="${el.name}"]`, root);
    if (label) label.textContent = el.name === 'silenceSec' ? `${val} sn` : val;
  });

  const onVisibility = () => { if (document.hidden && running) stop(true); };
  document.addEventListener('visibilitychange', onVisibility);

  paint();

  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    running = false;
    clearInterval(timer);
    clearTimeout(corrTimer);
    listener?.abort();
    stopSpeaking();
    wakeLock?.release?.().catch(() => {});
  };
}
