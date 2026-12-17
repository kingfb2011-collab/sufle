// Standart mod: kendi okumanı kaydet/yükle, ezber ve telaffuz kontrolü yap.
import { db, uid } from './db.js';
import { $, esc, toast, fmtDate, fmtDuration, mediaHtml, scoreClass, isVideo } from './ui.js';
import { dessertById } from './modes.js';
import { Listener, speechSupported, ttsSupported, speak, stopSpeaking } from './speech.js';
import { startRecording, recordingSupported, fileToMedia } from './recorder.js';
import { compareTexts, renderComparison, issueList, tokenize } from './compare.js';

export function renderStandard(root, text, settings) {
  const lang = text.lang || settings.lang;
  let media = null;          // kullanıcının kaydı {blob,type,name}
  let attemptId = null;      // aktif deneme kimliği (aynı denemeyi güncellemek için)
  let attemptKind = null;    // audio | video | live | file
  let rec = null;            // aktif MediaRecorder
  let listener = null;       // aktif konuşma tanıyıcı
  let tick = null;
  let startedAt = 0;

  const plainText = tokenize(text.body, lang)
    .map((t) => (t.ws ? (t.raw.includes('\n') ? '<br>' : ' ') : esc(t.raw))).join('');

  root.innerHTML = `
    <section class="card">
      <div class="row between">
        <h3>Metin</h3>
        <label class="mini-switch"><input type="checkbox" id="hideTxt"> Gizle</label>
      </div>
      <div class="textbox" id="txt" dir="auto">${plainText}</div>
    </section>

    <section class="card">
      <h3>Doğru okunuş</h3>
      ${text.refMedia ? `<div class="media">${mediaHtml(text.refMedia)}</div>`
        : `<p class="muted">Örnek kayıt eklenmemiş. <a href="#/duzenle/${encodeURIComponent(text.id)}">Ekle</a></p>`}
      ${ttsSupported ? '<div class="btns"><button class="btn sm" id="ttsRead">🔊 Metni bilgisayar sesiyle dinle</button></div>' : ''}
    </section>

    <section class="card">
      <h3>Senin okuman</h3>
      <p class="muted small">Metni ezberden oku. Okurken konuşman yazıya çevrilir, bitince ezber ve telaffuz puanın hesaplanır.</p>
      <div class="btns" id="recBtns">
        ${recordingSupported ? `
          <button class="btn primary" data-rec="audio">🎙 Sesli kayıt</button>
          <button class="btn" data-rec="video">🎥 Görüntülü kayıt</button>` : ''}
        <button class="btn" data-rec="live">⚡ Kayıtsız hızlı kontrol</button>
        <label class="btn">📁 Kayıt yükle<input type="file" id="fileIn" accept="audio/*,video/*" hidden></label>
      </div>
      ${speechSupported ? '' : '<p class="warn-text small">Bu tarayıcı konuşmayı yazıya çeviremiyor. Kaydını yine de yükleyip, söylediğini aşağıya elle yazarak kontrol edebilirsin.</p>'}
      <div id="recArea"></div>
      <div id="trArea" hidden>
        <label>Algılanan konuşma <small class="muted">(gerekirse düzeltebilirsin)</small>
          <textarea id="transcript" rows="4" dir="auto"></textarea>
        </label>
        <div class="btns">
          <button class="btn primary" id="checkBtn">✅ Kontrol et</button>
          <button class="btn" id="fileTr" hidden>🔁 Kaydı dinleterek yazıya çevir (deneysel)</button>
        </div>
      </div>
    </section>

    <section class="card" id="resultCard" hidden></section>

    <section class="card">
      <h3>Geçmiş denemeler</h3>
      <div id="history"><p class="muted">Yükleniyor…</p></div>
    </section>`;

  const recArea = $('#recArea', root);
  const trArea = $('#trArea', root);
  const trInput = $('#transcript', root);
  const resultCard = $('#resultCard', root);
  const recBtns = $('#recBtns', root);

  $('#hideTxt', root).addEventListener('change', (e) => $('#txt', root).classList.toggle('blurred', e.target.checked));
  $('#ttsRead', root)?.addEventListener('click', () => speak(text.body, lang, settings.ttsRate));

  // ----- Kayıt akışı -----
  recBtns.addEventListener('click', async (e) => {
    const kind = e.target.closest('[data-rec]')?.dataset.rec;
    if (!kind || rec || listener) return;
    if (kind === 'live' && !speechSupported) { toast('Bu tarayıcıda konuşma tanıma yok'); return; }
    await beginAttempt(kind);
  });

  async function beginAttempt(kind) {
    stopSpeaking();
    media = null;
    attemptId = uid();
    attemptKind = kind;
    resultCard.hidden = true;
    trArea.hidden = true;
    trInput.value = '';
    recBtns.classList.add('disabled');
    recArea.innerHTML = `
      <div class="rec-live"><span class="rec-dot"></span>
        ${kind === 'live' ? 'Dinleniyor' : 'Kaydediliyor'} <b class="rec-time">0:00</b></div>
      ${kind === 'video' ? '<video class="player preview" playsinline muted></video>' : ''}
      <div class="live-tr" dir="auto"><span class="muted">Konuşmaya başla…</span></div>
      <div class="btns"><button class="btn primary" id="stopBtn">⏹ Bitir ve kontrol et</button>
        <button class="btn" id="cancelBtn">✖ Vazgeç</button></div>`;

    try {
      if (kind === 'audio' || kind === 'video') {
        rec = await startRecording({ video: kind === 'video', previewEl: $('video.preview', recArea) });
      }
    } catch (err) {
      toast(`Kayıt başlatılamadı: ${err.message || err}`);
      resetRecUi();
      return;
    }

    startedAt = Date.now();
    tick = setInterval(() => {
      const t = $('.rec-time', recArea);
      if (t) t.textContent = fmtDuration(Date.now() - startedAt);
    }, 500);

    if (speechSupported) {
      listener = new Listener({
        lang,
        onUpdate: (fin, interim) => {
          const box = $('.live-tr', recArea);
          if (box) box.innerHTML = `${esc(fin)} <span class="interim">${esc(interim)}</span>`;
        },
        onError: (code, msg) => {
          if (rec && code === 'audio-capture') {
            toast('Bu cihaz kayıt sırasında aynı anda yazıya çeviremiyor. Kayıt devam ediyor; bitince “dinleterek çevir” veya elle yaz.', 6000);
          } else toast(msg, 5000);
        },
      });
      try { listener.start(); } catch { listener = null; }
    }

    $('#stopBtn', recArea).addEventListener('click', finishAttempt);
    $('#cancelBtn', recArea).addEventListener('click', () => { abortAll(); resetRecUi(); });
  }

  async function finishAttempt() {
    clearInterval(tick);
    const stopBtn = $('#stopBtn', recArea);
    if (stopBtn) { stopBtn.disabled = true; stopBtn.textContent = '⏳ İşleniyor…'; }
    const [m] = await Promise.all([
      rec ? rec.stop() : Promise.resolve(null),
      listener ? listener.stop() : Promise.resolve(),
    ]);
    media = m;
    const transcript = listener ? listener.fullText : '';
    rec = null;
    listener = null;
    showReview(transcript);
    if (transcript.trim()) runCheck();
    else toast('Konuşma algılanamadı. Söylediğini elle yazıp “Kontrol et”e basabilirsin.', 5000);
  }

  function showReview(transcript) {
    recBtns.classList.remove('disabled');
    recArea.innerHTML = media ? `<div class="media">${mediaHtml(media)}</div>` : '';
    trArea.hidden = false;
    trInput.value = transcript;
    $('#fileTr', root).hidden = !(media && speechSupported);
  }

  function resetRecUi() {
    clearInterval(tick);
    recBtns.classList.remove('disabled');
    recArea.innerHTML = '';
  }

  function abortAll() {
    clearInterval(tick);
    rec?.cancel(); rec = null;
    listener?.abort(); listener = null;
    stopSpeaking();
  }

  // ----- Dosya yükleme -----
  $('#fileIn', root).addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    abortAll();
    media = fileToMedia(file);
    attemptId = uid();
    attemptKind = 'file';
    resultCard.hidden = true;
    showReview('');
    toast(speechSupported
      ? 'Kayıt yüklendi. “Dinleterek yazıya çevir” ile otomatik çevir ya da söyleneni elle yaz.'
      : 'Kayıt yüklendi. Söyleneni elle yazıp kontrol et.', 5000);
  });

  // Yüklenen kaydı hoparlörden çalıp mikrofonla dinleyerek yazıya çevirir (deneysel).
  $('#fileTr', root).addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const player = $('.player', recArea);
    if (!player || listener) return;
    btn.disabled = true;
    btn.textContent = '🎧 Dinleniyor… (sesi açık tut)';
    const l = new Listener({
      lang,
      onUpdate: () => { trInput.value = l.fullText; },
      onError: (_, msg) => toast(msg, 5000),
    });
    listener = l;
    try { l.start(); } catch { listener = null; btn.disabled = false; return; }
    player.currentTime = 0;
    player.muted = false;
    player.volume = 1;
    await new Promise((r) => setTimeout(r, 500));
    player.play().catch(() => {});
    player.addEventListener('ended', async () => {
      await new Promise((r) => setTimeout(r, 1500));
      await l.stop();
      trInput.value = l.fullText;
      listener = null;
      btn.disabled = false;
      btn.textContent = '🔁 Kaydı dinleterek yazıya çevir (deneysel)';
      if (trInput.value.trim()) runCheck();
      else toast('Kayıttan konuşma algılanamadı. Elle yazabilirsin.', 5000);
    }, { once: true });
  });

  // ----- Kontrol -----
  $('#checkBtn', root).addEventListener('click', runCheck);

  async function runCheck() {
    const spoken = trInput.value.trim();
    if (!spoken) { toast('Önce konuşma metni gerekli'); return; }
    const result = compareTexts(text.body, spoken, lang, settings.strictness);
    showResult(result);
    const attempt = {
      id: attemptId || uid(),
      textId: text.id,
      mode: 'standart',
      kind: attemptKind || 'manual',
      createdAt: Date.now(),
      transcript: spoken,
      scores: result.scores,
      counts: result.counts,
      media: media || null,
    };
    attemptId = attempt.id;
    try { await db.put('attempts', attempt); } catch (err) { console.warn(err); }
    loadHistory();
  }

  function showResult(result) {
    const { scores, counts } = result;
    const issues = issueList(text.body, lang, result);
    const sayBtn = (w) => (ttsSupported ? `<button class="say" data-say="${esc(w)}" title="Doğrusunu dinle">🔊</button>` : '');
    resultCard.hidden = false;
    resultCard.innerHTML = `
      <h3>Sonuç</h3>
      <div class="scores">
        <div class="score-box ${scoreClass(scores.overall)}"><b>%${scores.overall}</b><span>Genel</span></div>
        <div class="score-box ${scoreClass(scores.memory)}"><b>%${scores.memory}</b><span>Ezber</span></div>
        <div class="score-box ${scoreClass(scores.pron)}"><b>%${scores.pron}</b><span>Telaffuz</span></div>
      </div>
      <p class="muted small">${counts.total} kelimeden ${counts.ok} doğru, ${counts.near} telaffuz hatası,
        ${counts.wrong} yanlış, ${counts.missing} eksik, ${counts.extra} fazladan.</p>
      <div class="legend">
        <span class="w ok">doğru</span><span class="w near">telaffuz</span>
        <span class="w wrong">yanlış</span><span class="w missing">eksik</span><span class="w extra">+fazla</span>
      </div>
      <div class="textbox compared" dir="auto">${renderComparison(text.body, lang, result)}</div>
      ${issues.near.length ? `<h4>Telaffuzu düzelt</h4><ul class="issues">${issues.near.map((i) =>
        `<li><b>${esc(i.expected)}</b> ${sayBtn(i.expected)} <span class="muted">– sen “${esc(i.heard)}” dedin</span></li>`).join('')}</ul>` : ''}
      ${issues.wrong.length ? `<h4>Yanlış söylenen kelimeler</h4><ul class="issues">${issues.wrong.map((i) =>
        `<li><b>${esc(i.expected)}</b> ${sayBtn(i.expected)} <span class="muted">yerine “${esc(i.heard)}”</span></li>`).join('')}</ul>` : ''}
      ${issues.missing.length ? `<h4>Atlanan kelimeler</h4><p>${issues.missing.map((i) => `<span class="chip">${esc(i.expected)}</span>`).join(' ')}</p>` : ''}
      ${scores.overall >= 95 ? '<p class="praise">🎉 Harika! Neredeyse kusursuz.</p>' : ''}
      <div class="btns">
        <button class="btn" id="againBtn">🔁 Tekrar dene</button>
        <a class="btn primary" href="#/metin/${encodeURIComponent(text.id)}/sufle">🎙 Sufle ile çalış</a>
      </div>`;
    $('#againBtn', resultCard).addEventListener('click', () => recBtns.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    resultCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  resultCard.addEventListener('click', (e) => {
    const w = e.target.closest('[data-say]')?.dataset.say;
    if (w) speak(w, lang, Math.min(settings.ttsRate, 0.85));
  });

  // ----- Geçmiş -----
  const historyEl = $('#history', root);
  async function loadHistory() {
    const list = (await db.byIndex('attempts', 'textId', text.id)).sort((a, b) => b.createdAt - a.createdAt);
    if (!list.length) { historyEl.innerHTML = '<p class="muted">Henüz deneme yok.</p>'; return; }
    const kindLabel = { audio: '🎙 Ses', video: '🎥 Video', live: '⚡ Canlı', file: '📁 Dosya', manual: '⌨️ Elle', sufle: '🎙 Sufle' };
    historyEl.innerHTML = list.map((a) => `
      <div class="hist" data-id="${esc(a.id)}">
        <div class="row between">
          <span class="small">${fmtDate(a.createdAt)} · ${a.mode === 'sufle' ? `${dessertById(a.dessert).emoji} ${dessertById(a.dessert).name}${a.completed === false ? ' (yarım)' : ''}` : (kindLabel[a.kind] || '')}</span>
          <span class="chip score ${scoreClass(a.scores?.overall ?? 0)}">%${a.scores?.overall ?? 0}</span>
        </div>
        ${a.mode === 'sufle' && a.stats ? `<p class="muted small">${a.stats.hints} ipucu, ${a.stats.corrections} düzeltme, ${a.stats.skipped} atlanan · ${fmtDuration(a.stats.duration)}</p>` : ''}
        <div class="btns">
          ${a.transcript ? '<button class="btn sm" data-act="show">📋 Sonucu göster</button>' : ''}
          ${a.media ? `<button class="btn sm" data-act="play">${isVideo(a.media) ? '🎥' : '▶'} Kaydı oynat</button>` : ''}
          <button class="btn sm danger" data-act="del">🗑</button>
        </div>
        <div class="hist-media"></div>
      </div>`).join('');
    historyEl.onclick = async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      const item = e.target.closest('.hist');
      if (!act || !item) return;
      const a = list.find((x) => x.id === item.dataset.id);
      if (!a) return;
      if (act === 'del') {
        await db.del('attempts', a.id);
        loadHistory();
      } else if (act === 'play') {
        $('.hist-media', item).innerHTML = mediaHtml(a.media);
        $('.hist-media .player', item)?.play().catch(() => {});
      } else if (act === 'show') {
        showResult(compareTexts(text.body, a.transcript, lang, settings.strictness));
      }
    };
  }
  loadHistory();

  return () => abortAll();
}
