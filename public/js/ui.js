// Ortak arayüz yardımcıları
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

let toastTimer;
export function toast(msg, ms = 2800) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

export const fmtDate = (ts) => new Date(ts).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });

export function fmtDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Object URL'leri sayfa değişince serbest bırakmak için takip edilir
const urls = new Set();
export function objectUrl(blob) {
  const u = URL.createObjectURL(blob);
  urls.add(u);
  return u;
}
export function revokeAll() {
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls.clear();
}

export function isVideo(media) {
  const type = media?.type || media?.blob?.type || '';
  return type.startsWith('video');
}

/** {blob, type} nesnesi için oynatıcı HTML'i */
export function mediaHtml(media) {
  if (!media?.blob) return '';
  const src = objectUrl(media.blob);
  return isVideo(media)
    ? `<video class="player" controls playsinline preload="metadata" src="${src}"></video>`
    : `<audio class="player" controls preload="metadata" src="${src}"></audio>`;
}

export function scoreClass(v) {
  return v >= 85 ? 'good' : v >= 60 ? 'mid' : 'bad';
}

export function wordCount(text) {
  return String(text || '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}
