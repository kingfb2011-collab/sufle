// Sufle – ana uygulama: yönlendirme, metin listesi, metin düzenleme, ayarlar.
import { db, uid } from './db.js';
import { getSettings, saveSettings, resetSettings, LANGS, STRICTNESS, langName } from './settings.js';
import { $, $$, esc, toast, fmtDate, revokeAll, scoreClass, wordCount } from './ui.js';
import { speechSupported, ttsSupported, speak } from './speech.js';
import { mountMediaPicker } from './recorder.js';
import { renderStandard } from './standard.js';
import { renderPrompter } from './prompter.js';
import { DESSERTS, bestByDessert, streakDays } from './modes.js';

const view = $('#view');
const titleEl = $('#pageTitle');
const backBtn = $('#backBtn');
let cleanup = null;
let routeToken = 0;

backBtn.addEventListener('click', () => {
  if (history.length > 1) history.back(); else location.hash = '#/';
});

function setHeader(title, { back = false } = {}) {
  titleEl.textContent = title;
  backBtn.hidden = !back;
  document.title = title === 'Sufle' ? 'Sufle – Ezber Asistanı' : `${title} · Sufle`;
}

function setNav(name) {
  $$('.bottomnav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === name));
}

const routes = [
  [/^#?\/?$/, home],
  [/^#\/yeni$/, () => editText(null)],
  [/^#\/duzenle\/([^/]+)$/, (id) => editText(id)],
  [/^#\/metin\/([^/]+)(?:\/(standart|sufle))?$/, (id, tab) => detail(id, tab || 'standart')],
  [/^#\/ayarlar$/, settingsView],
];

async function router() {
  const token = ++routeToken;
  if (cleanup) { try { cleanup(); } catch (e) { console.warn(e); } cleanup = null; }
  revokeAll();
  const hash = location.hash || '#/';
  for (const [re, fn] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    const c = await fn(...m.slice(1).map((x) => (x ? decodeURIComponent(x) : x)));
    if (token !== routeToken) { if (typeof c === 'function') c(); return; }
    if (typeof c === 'function') cleanup = c;
    window.scrollTo(0, 0);
    return;
  }
  location.hash = '#/';
}

window.addEventListener('hashchange', router);

// ---------------------------------------------------------------------------
// Ana sayfa: metin listesi
async function home() {
  setHeader('Sufle');
  setNav('home');
  const [texts, attempts] = await Promise.all([db.getAll('texts'), db.getAll('attempts')]);
  const best = {};
  const count = {};
  for (const a of attempts) {
    best[a.textId] = Math.max(best[a.textId] ?? 0, a.scores?.overall ?? 0);
    count[a.textId] = (count[a.textId] || 0) + 1;
  }
  texts.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const streak = streakDays(attempts);
  const dessertBest = {};
  for (const t of texts) dessertBest[t.id] = bestByDessert(attempts.filter((a) => a.textId === t.id));

  view.innerHTML = `
    ${speechSupported ? '' : `<div class="card warn">
      <b>Konuşma tanıma desteklenmiyor.</b> Bu tarayıcıda ezber kontrolü ve sufle modu çalışmaz.
      Android'de <b>Chrome</b>, iPhone'da <b>Safari</b> kullan.</div>`}
    <section class="hero">
      <h2>Ezberle, dinlet, takılma.</h2>
      <p>Metnini ekle, doğru okunuşunu yükle, sonra kendini kaydet. Sufle ezberini ve telaffuzunu kontrol eder; canlı modda takıldığın yerde fısıldar.</p>
      <p class="new-badge">🆕 v1.1: Sufle modunda <b>Tatlı menüsü</b> 🍮🍨🍫🌋 (Pro zorluk modları)</p>
      ${streak ? `<p class="streak">🔥 <b>${streak} gün</b> üst üste çalıştın</p>` : ''}
    </section>
    ${texts.length ? `<div class="list">${texts.map((t) => `
      <article class="card text-card">
        <a class="text-link" href="#/metin/${encodeURIComponent(t.id)}">
          <h3>${esc(t.title || 'Başlıksız')}</h3>
          <p class="preview" dir="auto">${esc(t.body.slice(0, 140))}${t.body.length > 140 ? '…' : ''}</p>
        </a>
        <div class="meta">
          <span class="chip">${wordCount(t.body)} kelime</span>
          <span class="chip">${esc(langName(t.lang))}</span>
          ${t.refMedia ? '<span class="chip">🔊 örnek okuma</span>' : ''}
          ${count[t.id] ? `<span class="chip score ${scoreClass(best[t.id])}">En iyi: %${best[t.id]}</span>` : ''}
          ${DESSERTS.filter((d) => dessertBest[t.id][d.id] != null).map((d) => `<span class="chip" title="${esc(d.name)}">${d.emoji} %${dessertBest[t.id][d.id]}</span>`).join('')}
        </div>
        <div class="btns">
          <a class="btn" href="#/metin/${encodeURIComponent(t.id)}/standart">✅ Standart mod</a>
          <a class="btn primary" href="#/metin/${encodeURIComponent(t.id)}/sufle">🎙 Sufle modu</a>
        </div>
      </article>`).join('')}</div>`
    : `<div class="card center empty">
        <p class="big-ico">📝</p>
        <p>Henüz metin yok.</p>
        <a class="btn primary" href="#/yeni">➕ İlk metnini ekle</a>
      </div>`}
  `;
}

// ---------------------------------------------------------------------------
// Metin ekleme / düzenleme
async function editText(id) {
  const settings = getSettings();
  const existing = id ? await db.get('texts', id) : null;
  if (id && !existing) { toast('Metin bulunamadı'); location.hash = '#/'; return; }
  setHeader(existing ? 'Metni düzenle' : 'Yeni metin', { back: true });
  setNav(existing ? '' : 'new');
  const t = existing || { id: uid(), title: '', body: '', lang: settings.lang, refMedia: null, createdAt: Date.now() };
  let refMedia = t.refMedia || null;

  view.innerHTML = `
    <form id="textForm" class="card form" autocomplete="off">
      <label>Başlık
        <input name="title" required maxlength="120" placeholder="Örn. İstiklal Marşı – 1. kıta" value="${esc(t.title)}">
      </label>
      <label>Ezberlenecek metin
        <textarea name="body" required rows="9" dir="auto" placeholder="Metni buraya yaz veya yapıştır…">${esc(t.body)}</textarea>
      </label>
      <p class="muted small" id="wc"></p>
      <label>Dil (konuşma tanıma için)
        <select name="lang">${LANGS.map(([c, n]) => `<option value="${c}" ${c === t.lang ? 'selected' : ''}>${n}</option>`).join('')}</select>
      </label>
      <fieldset>
        <legend>Doğru okunuş (isteğe bağlı)</legend>
        <p class="muted small">Metnin doğru okunduğu bir ses veya video kaydı. Standart modda kendi okumanla karşılaştırırken dinleyebilirsin.</p>
        <div id="refPicker"></div>
      </fieldset>
      <div class="btns">
        <button class="btn primary" type="submit">💾 Kaydet</button>
        ${existing ? '<button class="btn danger" type="button" id="delBtn">🗑 Metni sil</button>' : ''}
      </div>
    </form>`;

  const form = $('#textForm');
  const wc = $('#wc');
  const updateWc = () => { wc.textContent = `${wordCount(form.body.value)} kelime`; };
  form.body.addEventListener('input', updateWc);
  updateWc();

  const picker = mountMediaPicker($('#refPicker'), { initial: refMedia, onChange: (m) => { refMedia = m; } });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = form.body.value.trim();
    if (!wordCount(body)) { toast('Metin boş olamaz'); return; }
    const saved = {
      ...t,
      title: form.title.value.trim() || 'Başlıksız',
      body,
      lang: form.lang.value,
      refMedia,
      updatedAt: Date.now(),
    };
    try {
      await db.put('texts', saved);
      toast('Kaydedildi');
      location.hash = `#/metin/${encodeURIComponent(saved.id)}`;
    } catch (err) {
      toast(`Kaydedilemedi: ${err.message || err}`);
    }
  });

  $('#delBtn')?.addEventListener('click', async () => {
    if (!confirm('Bu metin ve tüm denemeleri silinsin mi?')) return;
    const atts = await db.byIndex('attempts', 'textId', t.id);
    await Promise.all(atts.map((a) => db.del('attempts', a.id)));
    await db.del('texts', t.id);
    toast('Silindi');
    location.hash = '#/';
  });

  return () => picker.destroy();
}

// ---------------------------------------------------------------------------
// Metin detay: Standart / Sufle sekmeleri
async function detail(id, tab) {
  const text = await db.get('texts', id);
  if (!text) { toast('Metin bulunamadı'); location.hash = '#/'; return; }
  setHeader(text.title, { back: true });
  setNav('');
  const settings = getSettings();
  view.innerHTML = `
    <div class="tabs" role="tablist">
      <a role="tab" class="${tab === 'standart' ? 'active' : ''}" href="#/metin/${encodeURIComponent(id)}/standart">✅ Standart</a>
      <a role="tab" class="${tab === 'sufle' ? 'active' : ''}" href="#/metin/${encodeURIComponent(id)}/sufle">🎙 Sufle</a>
      <a class="edit-link" href="#/duzenle/${encodeURIComponent(id)}" title="Düzenle">✏️</a>
    </div>
    <div id="tabBody"></div>`;
  const body = $('#tabBody');
  return tab === 'sufle'
    ? renderPrompter(body, text, settings)
    : renderStandard(body, text, settings);
}

// ---------------------------------------------------------------------------
// Ayarlar
function settingsView() {
  setHeader('Ayarlar');
  setNav('settings');
  const s = getSettings();
  const opt = (list, val) => list.map(([v, n]) => `<option value="${v}" ${v === val ? 'selected' : ''}>${n}</option>`).join('');
  const check = (name, label, hint = '') => `
    <label class="switch-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="checkbox" name="${name}" ${s[name] ? 'checked' : ''}></label>`;

  view.innerHTML = `
    <form id="setForm" class="form">
      <section class="card">
        <h3>Genel</h3>
        <label>Varsayılan dil<select name="lang">${opt(LANGS, s.lang)}</select></label>
        <label>Kontrol hassasiyeti<select name="strictness">${opt(STRICTNESS, s.strictness)}</select></label>
        <label>Sesli okuma hızı: <b id="rateVal">${s.ttsRate}</b>
          <input type="range" name="ttsRate" min="0.5" max="1.4" step="0.05" value="${s.ttsRate}"></label>
        ${ttsSupported ? '<button type="button" class="btn sm" id="ttsTest">🔊 Sesi dene</button>' : '<p class="muted small">Bu tarayıcı sesli okumayı desteklemiyor.</p>'}
      </section>
      <section class="card">
        <h3>Sufle modu</h3>
        <label>Takılma süresi: <b id="silVal">${s.silenceSec} sn</b>
          <small class="muted">Bu süre ilerleme olmazsa ipucu verilir.</small>
          <input type="range" name="silenceSec" min="1" max="10" step="0.5" value="${s.silenceSec}"></label>
        <label>İpucu kelime sayısı: <b id="hwVal">${s.hintWords}</b>
          <input type="range" name="hintWords" min="1" max="8" step="1" value="${s.hintWords}"></label>
        <label>İpucu biçimi<select name="hintStyle">${opt([['kademeli', 'Kademeli (önce baş harfler, sonra kelimeler)'], ['tam', 'Doğrudan kelimeleri göster']], s.hintStyle)}</select></label>
        ${check('hintVoice', 'İpucunu sesli fısılda')}
        ${check('correctPron', 'Telaffuz hatalarını anında düzelt', 'Yanlış söylenen kelimenin doğrusunu gösterir.')}
        ${check('correctVoice', 'Doğru telaffuzu sesli söyle')}
        ${check('warnSkipped', 'Atlanan kelimeleri uyar')}
        ${check('hideText', 'Metni varsayılan olarak gizle', 'Sadece söylediğin kelimeler görünür.')}
        ${check('unlockAll', 'Tüm tatlı modlarını aç', 'Dondurmalı, Çikolatalı (Pro) ve Lav (Uzman) sufleyi kilitsiz kullan.')}
        <p class="muted small">Bu ayarlar 🍮 Klasik Sufle için geçerli; diğer tatlılar kendi kurallarını kullanır.</p>
      </section>
    </form>
    <section class="card">
      <h3>Veriler</h3>
      <p class="muted small">Tüm veriler sadece bu cihazda (tarayıcıda) saklanır.</p>
      <div class="btns">
        <button class="btn" id="exportBtn">⬇️ Metinleri dışa aktar</button>
        <label class="btn">⬆️ İçe aktar<input type="file" id="importFile" accept="application/json,.json" hidden></label>
        <button class="btn" id="resetSet">↺ Ayarları sıfırla</button>
        <button class="btn danger" id="wipeBtn">🗑 Tüm verileri sil</button>
      </div>
    </section>
    <p class="muted small center">Sufle prototip · v1.1</p>`;

  const form = $('#setForm');
  form.addEventListener('input', (e) => {
    const el = e.target;
    const val = el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value;
    saveSettings({ [el.name]: val });
    if (el.name === 'silenceSec') $('#silVal').textContent = `${val} sn`;
    if (el.name === 'hintWords') $('#hwVal').textContent = val;
    if (el.name === 'ttsRate') $('#rateVal').textContent = val;
  });

  $('#ttsTest')?.addEventListener('click', () => {
    const cur = getSettings();
    const sample = cur.lang.startsWith('tr') ? 'Merhaba, ben Sufle. Takıldığında sana fısıldayacağım.'
      : cur.lang.startsWith('ar') ? 'بسم الله الرحمن الرحيم' : 'Hello, I am Sufle.';
    speak(sample, cur.lang, cur.ttsRate);
  });

  $('#exportBtn').addEventListener('click', async () => {
    const [texts, attempts] = await Promise.all([db.getAll('texts'), db.getAll('attempts')]);
    const data = { app: 'sufle', version: 2, exportedAt: new Date().toISOString(), settings: getSettings(),
      texts: texts.map(({ refMedia, ...rest }) => rest),
      attempts: attempts.map(({ media, ...rest }) => ({ ...rest, media: null })) };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sufle-yedek-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Metinler ve denemeler dışa aktarıldı (ses/video kayıtları hariç)');
  });

  $('#importFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.app !== 'sufle' || !Array.isArray(data.texts)) throw new Error('Geçersiz dosya');
      for (const t of data.texts) {
        if (!t.id || !t.body) continue;
        const old = await db.get('texts', t.id);
        await db.put('texts', { ...t, refMedia: old?.refMedia || null });
      }
      let na = 0;
      for (const a of Array.isArray(data.attempts) ? data.attempts : []) {
        if (!a.id || !a.textId || (await db.get('attempts', a.id))) continue;
        await db.put('attempts', { ...a, media: null });
        na++;
      }
      toast(`${data.texts.length} metin${na ? `, ${na} deneme` : ''} içe aktarıldı`);
    } catch (err) {
      toast(`İçe aktarılamadı: ${err.message}`);
    }
  });

  $('#resetSet').addEventListener('click', () => { resetSettings(); toast('Ayarlar sıfırlandı'); router(); });

  $('#wipeBtn').addEventListener('click', async () => {
    if (!confirm('Tüm metinler, kayıtlar ve denemeler silinsin mi? Bu işlem geri alınamaz.')) return;
    await db.clear('attempts');
    await db.clear('texts');
    toast('Tüm veriler silindi');
    location.hash = '#/';
  });
}

// ---------------------------------------------------------------------------
// İlk açılışta örnek metin
async function seed() {
  if (localStorage.getItem('sufle.seeded')) return;
  localStorage.setItem('sufle.seeded', '1');
  const existing = await db.getAll('texts');
  if (existing.length) return;
  await db.put('texts', {
    id: uid(),
    title: 'Örnek: İstiklal Marşı – 1. kıta',
    body: 'Korkma, sönmez bu şafaklarda yüzen al sancak;\nSönmeden yurdumun üstünde tüten en son ocak.\nO benim milletimin yıldızıdır, parlayacak;\nO benimdir, o benim milletimindir ancak.',
    lang: 'tr-TR',
    refMedia: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
}

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => r.update()).catch(() => {});
  // Yeni sürüm devreye girince sayfayı bir kez yenile
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded || !navigator.serviceWorker.controller) return;
    reloaded = true;
    location.reload();
  });
}

seed().catch(console.warn).finally(router);
