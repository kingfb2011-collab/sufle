// Tatlı menüsü: Sufle modunun zorluk seviyeleri.
// Klasik → Dondurmalı → Çikolatalı (Pro) → Lav (Uzman). Her biri bir öncekinde başarıyla açılır.

export const UNLOCK_SCORE = 80;

export const DESSERTS = [
  {
    id: 'klasik', emoji: '🍮', name: 'Klasik Sufle', level: 'Başlangıç',
    desc: 'Kendi ayarların geçerli. Takılınca Sufle fısıldar.',
    rules: null, // kullanıcı ayarları aynen kullanılır
    autoHint: true, maxHintLevel: 3, hintLimit: Infinity, hintPenalty: 0.5,
    lives: 0, timeLimit: null,
  },
  {
    id: 'dondurmali', emoji: '🍨', name: 'Dondurmalı Sufle', level: 'Orta',
    desc: 'Metin gizli, sesli ipucu yok. Takılınca önce baş harfler, sonra kelime gelir; en fazla 5 ipucu, her biri puanı eritir.',
    rules: { hideText: true, hintStyle: 'kademeli', silenceSec: 5, hintVoice: false },
    autoHint: true, maxHintLevel: 2, hintLimit: 5, hintPenalty: 1,
    lives: 0, timeLimit: null,
  },
  {
    id: 'cikolatali', emoji: '🍫', name: 'Çikolatalı Sufle', level: 'Pro',
    desc: 'Otomatik ipucu yok, 3 joker (önce baş harf, sonra kelime). Sıkı kontrol. 3 can: her atlama bir can götürür.',
    rules: { hideText: true, hintStyle: 'kademeli', strictness: 'siki', hintVoice: false, warnSkipped: true },
    autoHint: false, maxHintLevel: 2, hintLimit: 3, hintPenalty: 1.5,
    lives: 3, livesOnPron: false, timeLimit: null,
  },
  {
    id: 'lav', emoji: '🌋', name: 'Lav Sufle', level: 'Uzman',
    desc: 'İpucu yok, tek can, süre sınırlı. Atlama da telaffuz hatası da canı yakar.',
    rules: { hideText: true, strictness: 'siki', hintVoice: false, correctVoice: false, warnSkipped: true },
    autoHint: false, maxHintLevel: 0, hintLimit: 0, hintPenalty: 0,
    lives: 1, livesOnPron: true,
    // kelime başına ~0,9 sn + 8 sn tolerans
    timeLimit: (n) => Math.max(15, Math.round(n * 0.9 + 8)),
  },
];

export const dessertById = (id) => DESSERTS.find((d) => d.id === id) || DESSERTS[0];

/** Kullanıcı ayarlarına modun kurallarını uygular. */
export function applyDessert(settings, dessert) {
  return dessert.rules ? { ...settings, ...dessert.rules } : { ...settings };
}

/** Denemelerden mod başına en iyi (tamamlanmış) puan. */
export function bestByDessert(attempts) {
  const best = {};
  for (const a of attempts) {
    if (a.mode !== 'sufle') continue;
    const id = a.dessert || 'klasik';
    if (a.completed === false) continue;
    best[id] = Math.max(best[id] ?? 0, a.scores?.overall ?? 0);
  }
  return best;
}

/** Bir modun açık olup olmadığı: önceki modda en az UNLOCK_SCORE ile bitirilmiş olmalı. */
export function isUnlocked(id, best, unlockAll = false) {
  if (unlockAll) return true;
  const i = DESSERTS.findIndex((d) => d.id === id);
  if (i <= 0) return true;
  return (best[DESSERTS[i - 1].id] ?? 0) >= UNLOCK_SCORE;
}

/** Günlük çalışma serisi (bugün veya dün çalışıldıysa devam eder). */
export function streakDays(attempts) {
  const key = (d) => new Date(d).toDateString();
  const days = new Set(attempts.map((a) => key(a.createdAt)));
  const cur = new Date();
  if (!days.has(key(cur))) cur.setDate(cur.getDate() - 1);
  let n = 0;
  while (days.has(key(cur))) { n++; cur.setDate(cur.getDate() - 1); }
  return n;
}
