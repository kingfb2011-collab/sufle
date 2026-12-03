// Ses / video kaydı (MediaRecorder) ve dosya seçme bileşeni.
import { $, esc, toast, mediaHtml, fmtDuration } from './ui.js';

export const recordingSupported = !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

function pickMime(video) {
  const list = video
    ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
    : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];
  return list.find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
}

/**
 * Kaydı başlatır. Dönen nesnenin stop() metodu {blob, type} döndürür.
 * previewEl verilirse görüntülü kayıtta canlı önizleme gösterilir.
 */
export async function startRecording({ video = false, previewEl = null } = {}) {
  if (!recordingSupported) throw new Error('Bu tarayıcı kayıt yapmayı desteklemiyor.');
  const stream = await navigator.mediaDevices.getUserMedia(
    video
      ? { audio: { echoCancellation: true, noiseSuppression: true }, video: { facingMode: 'user', width: { ideal: 720 } } }
      : { audio: { echoCancellation: true, noiseSuppression: true } },
  );
  if (previewEl && video) {
    previewEl.srcObject = stream;
    previewEl.muted = true;
    previewEl.playsInline = true;
    previewEl.play().catch(() => {});
  }
  const mime = pickMime(video);
  const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks = [];
  mr.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  mr.start(1000);
  const startedAt = Date.now();
  const release = () => {
    stream.getTracks().forEach((t) => t.stop());
    if (previewEl) previewEl.srcObject = null;
  };
  return {
    startedAt,
    stop: () => new Promise((resolve) => {
      mr.onstop = () => {
        release();
        const type = mr.mimeType || mime || (video ? 'video/webm' : 'audio/webm');
        resolve({ blob: new Blob(chunks, { type }), type, name: video ? 'video-kaydi' : 'ses-kaydi' });
      };
      if (mr.state !== 'inactive') mr.stop(); else mr.onstop();
    }),
    cancel: () => { try { mr.stop(); } catch { /* yok say */ } release(); },
  };
}

export function fileToMedia(file) {
  return { blob: file, type: file.type || 'audio/webm', name: file.name };
}

/**
 * Doğru okunuş (örnek) kaydı için seçici: kaydet / dosya yükle / kaldır.
 * onChange(media|null) her değişiklikte çağrılır.
 */
export function mountMediaPicker(el, { initial = null, onChange } = {}) {
  let current = initial;
  let rec = null;
  let tick = null;

  function render() {
    el.innerHTML = `
      ${current ? `<div class="media">${mediaHtml(current)}</div>
        <p class="muted small">${esc(current.name || '')}</p>
        <button type="button" class="btn danger sm" data-act="remove">🗑 Kaldır</button>`
        : '<p class="muted">Henüz eklenmedi. İstersen kendin kaydet ya da dosya seç.</p>'}
      <div class="btns">
        ${recordingSupported ? `
          <button type="button" class="btn" data-act="audio">🎙 Ses kaydet</button>
          <button type="button" class="btn" data-act="video">🎥 Video kaydet</button>` : ''}
        <label class="btn">📁 Dosya seç<input type="file" accept="audio/*,video/*" hidden></label>
      </div>`;
  }

  function renderRecording(video) {
    el.innerHTML = `
      <div class="rec-live">
        <span class="rec-dot"></span> Kaydediliyor <b class="rec-time">0:00</b>
      </div>
      ${video ? '<video class="player preview" playsinline muted></video>' : ''}
      <div class="btns"><button type="button" class="btn primary" data-act="stop">⏹ Kaydı bitir</button></div>`;
  }

  el.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'remove') { current = null; onChange?.(null); render(); }
    if (act === 'audio' || act === 'video') {
      const video = act === 'video';
      renderRecording(video);
      try {
        rec = await startRecording({ video, previewEl: $('video.preview', el) });
        tick = setInterval(() => {
          const t = $('.rec-time', el);
          if (t) t.textContent = fmtDuration(Date.now() - rec.startedAt);
        }, 500);
      } catch (err) {
        toast(`Kayıt başlatılamadı: ${err.message || err}`);
        rec = null;
        render();
      }
    }
    if (act === 'stop' && rec) {
      clearInterval(tick);
      current = await rec.stop();
      rec = null;
      onChange?.(current);
      render();
    }
  });

  el.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    current = fileToMedia(file);
    onChange?.(current);
    render();
  });

  render();
  return {
    destroy() { clearInterval(tick); rec?.cancel(); },
    get value() { return current; },
  };
}
