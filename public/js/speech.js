// Konuşma tanıma (Web Speech API) ve sesli okuma (Speech Synthesis) sarmalayıcıları.
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const IS_ANDROID = /Android/i.test(navigator.userAgent);

export const speechSupported = !!SR;
export const ttsSupported = 'speechSynthesis' in window;

export const ERROR_TEXT = {
  'not-allowed': 'Mikrofon izni verilmedi. Tarayıcı ayarlarından mikrofona izin ver.',
  'service-not-allowed': 'Konuşma tanıma bu tarayıcıda kullanılamıyor. Chrome veya Safari dene.',
  'audio-capture': 'Mikrofona erişilemedi. Mikrofon başka bir uygulama tarafından kullanılıyor olabilir.',
  network: 'Konuşma tanıma için internet bağlantısı gerekiyor.',
  'language-not-supported': 'Seçilen dil bu cihazda desteklenmiyor.',
};

/**
 * Sürekli dinleme yapan, kendiliğinden yeniden başlayan dinleyici.
 * onUpdate(finalText, interimText) her yeni sonuçta çağrılır. finalText sadece büyür.
 */
export class Listener {
  constructor(opts = {}) {
    this.lang = opts.lang || 'tr-TR';
    this.onUpdate = opts.onUpdate || null;
    this.onError = opts.onError || null;
    this.onState = opts.onState || null;
    this.finals = [];   // önceki oturumlardan kesinleşen parçalar
    this._sess = [];    // aktif oturumda kesinleşen parçalar
    this.interim = '';
    this.active = false;
    this.paused = false;
    this.rec = null;
    this._endWaiters = [];
  }

  get finalText() {
    return [...this.finals, ...this._sess].join(' ').replace(/\s+/g, ' ').trim();
  }

  get fullText() {
    return `${this.finalText} ${this.interim}`.trim();
  }

  start() {
    if (!SR) throw new Error('unsupported');
    this.active = true;
    this.paused = false;
    this._spawn();
  }

  _spawn() {
    if (this.rec || !this.active || this.paused) return;
    const r = new SR();
    this.rec = r;
    r.lang = this.lang;
    // Android Chrome'da continuous modda sonuçlar tekrar ediyor; her ifadeden sonra yeniden başlatıyoruz.
    r.continuous = !IS_ANDROID;
    r.interimResults = true;
    r.maxAlternatives = 1;
    this._sess = [];

    r.onstart = () => this.onState?.('listening');
    r.onresult = (e) => {
      const fin = [];
      let interim = '';
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) fin.push(res[0].transcript);
        else interim += `${res[0].transcript} `;
      }
      this._sess = fin;
      this.interim = interim.trim();
      this.onUpdate?.(this.finalText, this.interim);
    };
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(e.error)) {
        this.active = false;
      }
      this.onError?.(e.error, ERROR_TEXT[e.error] || `Konuşma tanıma hatası: ${e.error}`);
    };
    r.onend = () => {
      if (this._sess.length) this.finals.push(...this._sess);
      this._sess = [];
      if (this.interim) { this.finals.push(this.interim); this.interim = ''; }
      this.rec = null;
      if (this.active && !this.paused) {
        setTimeout(() => this._spawn(), 120);
      } else {
        this.onState?.(this.paused ? 'paused' : 'stopped');
        this._endWaiters.splice(0).forEach((f) => f());
      }
    };
    try {
      r.start();
    } catch (err) {
      this.rec = null;
      setTimeout(() => this._spawn(), 300);
    }
  }

  /** Geçici durdurma (ör. uygulama sesli konuşurken kendini duymasın). */
  pause() {
    if (!this.active || this.paused) return;
    this.paused = true;
    if (this.interim) {
      this._sess.push(this.interim);
      this.interim = '';
      this.onUpdate?.(this.finalText, '');
    }
    try { this.rec?.abort(); } catch { /* yok say */ }
  }

  resume() {
    if (!this.active) return;
    this.paused = false;
    this._spawn();
  }

  /** Tamamen durdurur; son sonuçlar gelince çözülür. */
  stop() {
    this.active = false;
    this.paused = false;
    return new Promise((resolve) => {
      if (!this.rec) { resolve(); return; }
      this._endWaiters.push(resolve);
      try { this.rec.stop(); } catch { resolve(); }
      setTimeout(resolve, 2500);
    });
  }

  abort() {
    this.active = false;
    try { this.rec?.abort(); } catch { /* yok say */ }
    this.rec = null;
  }
}

let voicesCache = [];
function loadVoices() { voicesCache = ttsSupported ? speechSynthesis.getVoices() : []; }
if (ttsSupported) {
  loadVoices();
  speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
}

export function pickVoice(lang) {
  if (!voicesCache.length) loadVoices();
  const l = lang.toLowerCase();
  const short = l.split('-')[0];
  return voicesCache.find((v) => v.lang.toLowerCase() === l)
    || voicesCache.find((v) => v.lang.toLowerCase().replace('_', '-').startsWith(short));
}

/** Metni sesli okur; bitince çözülür. */
export function speak(text, lang = 'tr-TR', rate = 0.9) {
  return new Promise((resolve) => {
    if (!ttsSupported || !text) { resolve(); return; }
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = rate;
    const v = pickVoice(lang);
    if (v) u.voice = v;
    u.onend = finish;
    u.onerror = finish;
    speechSynthesis.speak(u);
    setTimeout(finish, 4000 + text.length * 180);
  });
}

/** Mobil tarayıcılar ilk konuşmayı bir dokunuş olmadan engeller; dokunuş anında sessiz bir cümleyle kilidi aç. */
let ttsUnlocked = false;
export function unlockTts() {
  if (!ttsSupported || ttsUnlocked) return;
  ttsUnlocked = true;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  } catch { /* yok say */ }
}

export function stopSpeaking() {
  if (ttsSupported) speechSynthesis.cancel();
}

/** Ekranın kapanmasını engelle (destekleniyorsa). */
export async function keepAwake() {
  try {
    if ('wakeLock' in navigator) return await navigator.wakeLock.request('screen');
  } catch { /* yok say */ }
  return null;
}
