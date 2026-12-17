// Kullanıcı ayarları (localStorage)
const KEY = 'sufle.settings.v1';

export const LANGS = [
  ['tr-TR', 'Türkçe'],
  ['ar-SA', 'Arapça'],
  ['en-US', 'İngilizce (ABD)'],
  ['en-GB', 'İngilizce (İngiltere)'],
  ['de-DE', 'Almanca'],
  ['fr-FR', 'Fransızca'],
  ['es-ES', 'İspanyolca'],
  ['it-IT', 'İtalyanca'],
  ['ru-RU', 'Rusça'],
  ['az-AZ', 'Azerbaycan Türkçesi'],
];

export const STRICTNESS = [
  ['kolay', 'Kolay (küçük hataları affeder)'],
  ['orta', 'Orta (önerilen)'],
  ['siki', 'Sıkı (birebir aynı olmalı)'],
];

export const DEFAULTS = {
  lang: 'tr-TR',
  strictness: 'orta',
  // Sufle modu
  silenceSec: 3,          // bu kadar saniye ilerleme olmazsa ipucu ver
  hintWords: 3,           // ipucunda gösterilecek kelime sayısı
  hintStyle: 'kademeli',  // 'kademeli' (önce baş harfler) | 'tam'
  hintVoice: true,        // ipucunu sesli fısılda
  correctPron: true,      // telaffuz hatasını anında göster
  correctVoice: true,     // doğru telaffuzu sesli söyle
  warnSkipped: true,      // atlanan kelimeleri uyar
  hideText: true,         // sufle modunda metni gizle
  ttsRate: 0.9,           // sesli okuma hızı
  dessert: 'klasik',      // seçili tatlı (zorluk) modu
  unlockAll: false,       // tüm tatlı modlarını kilitsiz aç
};

export function getSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { ...DEFAULTS, ...raw };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(patch) {
  const next = { ...getSettings(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

export function resetSettings() {
  localStorage.removeItem(KEY);
  return { ...DEFAULTS };
}

export function langName(code) {
  return (LANGS.find(([c]) => c === code) || [code, code])[1];
}
