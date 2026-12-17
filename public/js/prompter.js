// Sufle modu: canlı dinler, metinde nerede olduğunu takip eder,
// takılınca ipucu verir, ayarlıysa telaffuzu anında düzeltir.
import { db, uid } from './db.js';
import { $, esc, toast, fmtDuration, scoreClass } from './ui.js';
import { saveSettings } from './settings.js';
import { DESSERTS, dessertById, applyDessert, bestByDessert, isUnlocked, UNLOCK_SCORE } from './modes.js';
import { Listener, speechSupported, ttsSupported, speak, stopSpeaking, keepAwake, unlockTts } from './speech.js';
import { tokenize, words, wordScore, thresholds } from './compare.js';

const LOOKAHEAD = 5;

export async function renderPrompter(root, text, initialSettings) {
  let userS = { ...initialSettings };
  const attemptsAll = await db.byIndex('attempts', 'textId', text.id).catch(() => []);
  const best = bestByDessert(attemptsAll);
  let dessert = dessertById(userS.dessert);
  if (!isUnlocked(dessert.id, best, userS.unlockAll)) dessert = DESSERTS[0];
  const isGame = !!dessert.rules;            // klasik dışındaki modlar kurallıdır
  let s = applyDessert(userS, dessert);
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
  let pendingWrong = null;                 // {pos, heard}
  let startedAt = 0;
  let running = false;
  let speaking = false;
  let listener = null;
  let timer = null;
  let wakeLock = null;
  let lives = dessert.lives;
  let over = false;                        // can/süre bitti
  let runMs = 0;                           // çalışan süre (süre sınırı için)
  let runStart = 0;
  const timeLimitMs = dessert.timeLimit ? dessert.timeLimit(n) * 1000 : 0;

  root.innerHTML = `
    ${speechSupported ? '' : `<div class="card warn"><b>Bu tarayıcı canlı konuşma tanımayı desteklemiyor.</b>
      Sufle modu için Android'de Chrome, iPhone'da Safari kullan.</div>`}
    <section class="card dessert-card">
      <div class="row between"><h3>🍽 Tatlı menüsü</h3><span class="muted small">Zorluk seç</span></div>
      <div class="desserts" id="desserts">${DESSERTS.map((d) => {
        const open = isUnlocked(d.id, best, userS.unlockAll);
        const b = best[d.id];
        return `<button type="button" class="dessert ${d.id === dessert.id ? 'active' : ''} ${open ? '' : 'locked'}" data-d="${d.id}"
          title="${esc(open ? d.desc : `Açmak için önceki tatlıyı en az %${UNLOCK_SCORE} ile bitir`)}">
          <span class="d-emoji">${open ? d.emoji : '🔒'}</span>
          <span class="d-name">${esc(d.name)}</span>
          <span class="d-level">${esc(d.level)}${b != null ? ` · %${b}` : ''}</span>
        </button>`;
      }).join('')}</div>
      <p class="muted small d-desc">${dessert.emoji} ${esc(dessert.desc)}</p>
    </section>

    <section class="card prompter-card">
      <div class="row between">
        <div class="status" id="status"><span class="dot"></span><span class="label">Hazır</span></div>
        ${isGame ? '<div class="hud" id="hud"></div>'
          : `<label class="mini-switch"><input type="checkbox" id="hideTxt" ${s.hideText ? 'checked' : ''}> Metni gizle</label>`}
      </div>
      ${isGame ? '' : `<div class="toggles" id="mainToggles">
        <label class="mini-switch"><input type="checkbox" name="hintVoice" ${s.hintVoice ? 'checked' : ''}> 🔊 Sesli ipucu</label>
        <label class="mini-switch"><input type="checkbox" name="correctPron" ${s.correctPron ? 'checked' : ''}> 🗣 Telaffuz düzelt</label>
        <label class="mini-switch"><input type="checkbox" name="correctVoice" ${s.correctVoice ? 'checked' : ''}> 🔈 Doğrusunu sesli söyle</label>
      </div>`}
      <div class="progress"><div class="bar" id="bar"></div></div>
      <div class="prompter ${s.hideText ? 'hide-upcoming' : ''}" id="pText" dir="auto"></div>
      <div class="hint" id="hint" hidden></div>
      <div class="correction" id="corr" hidden></div>
      <div class="heard" id="heard" dir="auto"></div>
      <div class="btns center">
        <button class="btn primary big" id="startBtn" ${speechSupported ? '' : 'disabled'}>🎙 Başla</button>
        ${dessert.maxHintLevel > 0 ? `<button class="btn" id="hintBtn">💡 ${isGame && !dessert.autoHint ? 'Joker' : 'İpucu'}</button>` : ''}
        <button class="btn" id="resetBtn">↺ Baştan</button>
      </div>
      <p class="muted small center">${isGame ? `${dessert.emoji} <b>${esc(dessert.name)}</b>: ${esc(dessert.desc)}`
        : `Ezberden okumaya başla. ${s.silenceSec} sn takılırsan Sufle sıradaki kelimeleri ${s.hintVoice ? 'fısıldar' : 'gösterir'}.
        Bir kelimeye dokunarak oradan başlayabilirsin.`}</p>
    </section>

    <section class="card" id="summary" hidden></section>

    ${isGame ? '' : `<details class="card">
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
    </details>`}`;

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

  function elapsedMs() { return runMs + (running && runStart ? Date.now() - runStart : 0); }

  function renderHud() {
    const hud = $('#hud', root);
    if (!hud) return;
    const parts = [];
    if (dessert.lives) parts.push(`<span title="Can">${'❤️'.repeat(Math.max(0, lives))}${'🖤'.repeat(dessert.lives - Math.max(0, lives))}</span>`);
    if (Number.isFinite(dessert.hintLimit) && dessert.hintLimit > 0) parts.push(`<span title="Kalan ipucu">💡 ${Math.max(0, dessert.hintLimit - stats.hints)}</span>`);
    if (timeLimitMs) {
      const left = Math.max(0, timeLimitMs - elapsedMs());
      parts.push(`<span class="${left < 10000 ? 'hot' : ''}" title="Kalan süre">⏱ ${fmtDuration(left)}</span>`);
    }
    hud.innerHTML = parts.join('');
  }

  function loseLife(why) {
    if (!dessert.lives || over) return;
    lives--;
    renderHud();
    if (navigator.vibrate) navigator.vibrate(150);
    if (lives <= 0) gameOver('lives');
    else toast(`💔 ${why} · ${lives} can kaldı`);
  }

  function gameOver(reason) {
    if (over) return;
    over = true;
    finish(reason);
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
    if (!m) {
      // Beklenen kelime yerine başka bir şey duyuldu; sonraki kelimeye göre karar verilecek
      if (heard.length >= 2) pendingWrong = { pos, heard };
      return;
    }
    const wrongPrev = pendingWrong && pendingWrong.pos === pos && m.j === pos + 1 ? pendingWrong.heard : null;
    pendingWrong = null;
    if (wrongPrev) {
      // "X yerine Y" dendi: X'i atlanmış değil, yanlış telaffuz edilmiş say
      status[pos] = 'near';
      stats.corrections++;
      const exp = cleanWord(ref[pos].raw);
      corrections.push({ expected: exp, heard: wrongPrev });
      status[m.j] = m.kind;
      pos = m.j + 1;
      progress();
      if (s.correctPron) {
        showCorrection(`🗣 Telaffuz: “${esc(wrongPrev)}” değil, <b>${esc(exp)}</b>`);
        if (s.correctVoice) say(exp);
      }
      if (dessert.livesOnPron) loseLife('Telaffuz hatası');
      if (over) return;
      if (m.kind !== 'near') { if (pos >= n) finish('done'); return; }
    }
    const skipped = [];
    for (let k = pos; k < m.j; k++) { status[k] = 'missed'; skipped.push(ref[k].raw); }
    status[m.j] = m.kind;
    pos = m.j + 1;
    progress();
    if (skipped.length) {
      stats.skipped += skipped.length;
      if (s.warnSkipped) showCorrection(`⚠️ Atladın: <b>${skipped.map(esc).join(' ')}</b>`);
      loseLife('Kelime atladın');
      if (over) return;
    }
    if (m.kind === 'near') {
      stats.corrections++;
      const expected = cleanWord(ref[m.j].raw);
      corrections.push({ expected, heard });
      if (s.correctPron) {
        showCorrection(`🗣 Telaffuz: “${esc(heard)}” değil, <b>${esc(expected)}</b>`);
        if (s.correctVoice) say(expected);
      }
      if (dessert.livesOnPron) loseLife('Telaffuz hatası');
      if (over) return;
    }
    if (pos >= n) finish('done');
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
    if (pos >= n || over) return;
    if (dessert.maxHintLevel <= 0) { toast('Bu modda ipucu yok'); return; }
    if (!hintedPositions.has(pos) && stats.hints >= dessert.hintLimit) {
      toast('İpucu hakkın bitti'); lastProgress = Date.now(); return;
    }
    if (hintLevel >= dessert.maxHintLevel) { lastProgress = Date.now(); return; }
    hintLevel++;
    showHint(hintLevel);
    renderHud();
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
    if (!running || pos >= n || over) return;
    if (timeLimitMs) {
      renderHud();
      if (elapsedMs() >= timeLimitMs) { gameOver('time'); return; }
    }
    if (speaking || !dessert.autoHint) return;
    if (Date.now() - lastProgress > s.silenceSec * 1000 && hintLevel < dessert.maxHintLevel) nextHint();
  }

  // ---- Başlat / durdur ----
  async function start() {
    if (!speechSupported) return;
    unlockTts();
    if (pos >= n || over) resetSession();
    running = true;
    runStart = Date.now();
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
    if (running && runStart) runMs += Date.now() - runStart;
    runStart = 0;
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

  async function finish(reason = 'done') {
    const l = listener;
    await stop(false);
    startBtn.textContent = '🎙 Yeniden başla';
    if (reason === 'done') {
      setStatus('done', 'Tamamlandı');
      toast('🎉 Metnin sonuna geldin!');
    } else {
      over = true;
      setStatus('over', reason === 'time' ? 'Süre doldu' : 'Can bitti');
      toast(reason === 'time' ? '⏰ Süre doldu, lav soğudu!' : '💥 Sufle söndü! Canın bitti.', 4000);
    }
    renderHud();
    summary(reason === 'done', l, reason);
  }

  function computeScore() {
    const ok = status.filter((x) => x === 'ok').length;
    const near = status.filter((x) => x === 'near').length;
    const hintPenalty = stats.hints * dessert.hintPenalty;
    return Math.max(0, Math.round((100 * (ok + 0.6 * near - hintPenalty)) / Math.max(1, n)));
  }

  async function summary(completed, l, reason = '') {
    const duration = Date.now() - startedAt;
    const score = computeScore();
    const el = $('#summary', root);
    const idx = DESSERTS.indexOf(dessert);
    const next = DESSERTS[idx + 1];
    const unlocksNext = completed && next && score >= UNLOCK_SCORE && !isUnlocked(next.id, best, userS.unlockAll);
    const title = completed ? `🎉 ${dessert.emoji} ${dessert.name} tamamlandı`
      : reason === 'lives' ? `💥 ${dessert.name}: can bitti`
      : reason === 'time' ? `⏰ ${dessert.name}: süre doldu` : 'Oturum özeti';
    el.hidden = false;
    el.innerHTML = `
      <h3>${esc(title)}</h3>
      ${unlocksNext ? `<p class="unlock">🔓 Yeni tatlı açıldı: <b>${next.emoji} ${esc(next.name)}</b> (${esc(next.level)})</p>` : ''}
      ${completed && next && !unlocksNext && !isUnlocked(next.id, best, userS.unlockAll)
        ? `<p class="muted small">${next.emoji} ${esc(next.name)} için en az %${UNLOCK_SCORE} gerekli.</p>` : ''}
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
          dessert: dessert.id,
          completed,
          createdAt: Date.now(),
          transcript: l?.fullText || '',
          scores: { overall: score, memory: Math.round((100 * status.filter((x) => x === 'ok' || x === 'near').length) / Math.max(1, n)), pron: 0 },
          stats: { ...stats, duration, livesLeft: dessert.lives ? lives : null },
          media: null,
        });
        if (completed) best[dessert.id] = Math.max(best[dessert.id] ?? 0, score);
      } catch (err) { console.warn(err); }
    }
  }

  function resetSession() {
    status = new Array(n).fill(null);
    revealed = new Set();
    hintedPositions = new Set();
    stats = { hints: 0, corrections: 0, skipped: 0 };
    corrections = [];
    pendingWrong = null;
    lives = dessert.lives; over = false; runMs = 0; runStart = running ? Date.now() : 0;
    pos = 0; tentPos = 0; hintLevel = 0;
    startedAt = running ? Date.now() : 0;
    hintEl.hidden = true;
    corrEl.hidden = true;
    $('#summary', root).hidden = true;
    lastProgress = Date.now();
    if (!running) { startBtn.textContent = '🎙 Başla'; setStatus('', 'Hazır'); }
    renderHud();
    paint();
  }

  // ---- Olaylar ----
  startBtn.addEventListener('click', () => (running ? stop(true) : start()));
  $('#hintBtn', root)?.addEventListener('click', nextHint);
  $('#resetBtn', root).addEventListener('click', resetSession);
  $('#hideTxt', root)?.addEventListener('change', (e) => pText.classList.toggle('hide-upcoming', e.target.checked));

  pText.addEventListener('click', (e) => {
    const w = e.target.closest('.w');
    if (!w) return;
    if (isGame) { toast(`${dessert.emoji} Bu modda kelimeye atlama yok`); return; }
    const i = Number(w.dataset.i);
    for (let k = i; k < n; k++) { status[k] = null; revealed.delete(k); }
    pos = i; tentPos = i;
    progress();
    paint();
    toast(`“${cleanWord(ref[i].raw)}” kelimesinden devam`);
  });

  const onSettingInput = (e) => {
    const el = e.target;
    if (!el.name) return;
    const val = el.type === 'checkbox' ? el.checked : Number(el.value);
    userS = saveSettings({ [el.name]: val });
    s = applyDessert(userS, dessert);
    root.querySelectorAll(`input[name="${el.name}"]`).forEach((o) => { if (o !== el && o.type === 'checkbox') o.checked = val; });
    if (el.name === 'correctVoice' && val) unlockTts();
    const label = $(`[data-v="${el.name}"]`, root);
    if (label) label.textContent = el.name === 'silenceSec' ? `${val} sn` : val;
  };
  $('#quickSet', root)?.addEventListener('input', onSettingInput);
  $('#mainToggles', root)?.addEventListener('input', onSettingInput);

  $('#desserts', root).addEventListener('click', (e) => {
    const b = e.target.closest('[data-d]');
    if (!b) return;
    const d = dessertById(b.dataset.d);
    if (b.classList.contains('locked')) { toast(`🔒 Önce bir önceki tatlıyı en az %${UNLOCK_SCORE} ile bitir`); return; }
    if (d.id === dessert.id) return;
    if (running) { toast('Önce oturumu durdur'); return; }
    saveSettings({ dessert: d.id });
    window.dispatchEvent(new HashChangeEvent('hashchange'));   // sayfayı yeni modla yeniden çiz
  });

  const onVisibility = () => { if (document.hidden && running) stop(true); };
  document.addEventListener('visibilitychange', onVisibility);

  renderHud();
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
