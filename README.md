# Sufle – Ezber Asistanı (web prototipi)

Sufle, ezber yapan kişilerin metni ezberleyip ezberlemediğini ve telaffuzunu kontrol eden, canlı modda ise takıldığı yerde "sufle veren" (fısıldayan) mobil uyumlu bir web uygulamasıdır. Sunucu gerektirmez; tüm veriler kullanıcının cihazında (tarayıcıda) saklanır.

## Özellikler

### 📚 Metinlerim
- Ezberlenecek metni ekle (başlık, metin, dil).
- İsteğe bağlı **doğru okunuş** kaydı: ses veya video kaydet ya da dosya yükle.
- Her metin için en iyi puan ve deneme geçmişi.

### ✅ Standart mod
- Kendi okumanı **sesli** veya **görüntülü** kaydet, ya da **kayıtsız hızlı kontrol** yap.
- Hazır bir ses/video kaydını **yükle**.
- Konuşman yazıya çevrilir (Web Speech API), metinle kelime kelime karşılaştırılır:
  - 🟩 doğru, 🟨 telaffuz hatası, 🟥 yanlış kelime, ⬚ eksik (atlanmış), *+fazla* söylenen
  - **Genel**, **Ezber** ve **Telaffuz** puanı
  - Telaffuzu hatalı kelimelerin doğrusunu 🔊 ile dinleme
- Doğru okunuş kaydını ve kendi kaydını yan yana dinleme.
- Metni bulanıklaştırma (ezberden okumak için).
- Geçmiş denemeler: kaydı tekrar oynat, sonucu tekrar gör, sil.

### 🎙 Sufle modu
- Canlı dinler, metinde nerede olduğunu takip eder (metin istenirse gizli kalır, söyledikçe açılır).
- **Takıldığında** (ayarlanan süre kadar ilerleme olmazsa) sıradaki kelimeleri ipucu olarak gösterir ve **sesli fısıldar**.
  - Kademeli ipucu: önce baş harfler, sonra kelimeler, sonra daha fazla kelime.
- Ayarlıysa **telaffuz hatalarını anında düzeltir** (doğrusunu gösterir ve sesli söyler).
- Atlanan kelimeleri uyarır.
- Bir kelimeye dokunarak oradan devam edebilirsin.
- Oturum sonunda puan, ipucu sayısı, telaffuz düzeltmeleri ve atlanan kelimelerin özeti.
- Oturum sırasında ekranın kapanmasını engeller (destekleyen cihazlarda).

### 🍽 Tatlı menüsü (zorluk modları)
Sufle modunda dört seviye var; her biri bir öncekini en az %80 ile bitirince açılır (Ayarlar'dan hepsi açılabilir):

| Mod | Seviye | Kurallar |
|---|---|---|
| 🍮 Klasik Sufle | Başlangıç | Kendi ayarların, otomatik fısıltı |
| 🍨 Dondurmalı Sufle | Orta | Metin gizli, sessiz ipucu (baş harf → kelime), en fazla 5 ipucu, ipucu cezası yüksek |
| 🍫 Çikolatalı Sufle | Pro | Otomatik ipucu yok, 3 joker, sıkı kontrol, 3 can (atlama = can) |
| 🌋 Lav Sufle | Uzman | İpucu yok, 1 can (atlama ve telaffuz hatası), süre sınırı (kelime başına ~0,9 sn) |

Modlarda kelimeye dokunarak atlama kapalıdır. Her metin için mod başına en iyi puan ve günlük çalışma serisi (🔥) gösterilir.

### ⚙️ Ayarlar
- Varsayılan dil (Türkçe, Arapça, İngilizce, Almanca…)
- Kontrol hassasiyeti (kolay / orta / sıkı)
- Takılma süresi, ipucu kelime sayısı, ipucu biçimi, sesli ipucu, telaffuz düzeltme, sesli düzeltme
- Metinleri ve denemeleri dışa/içe aktarma (JSON yedek, ses/video hariç), tüm verileri silme

### Diğer
- PWA: telefonda "Ana ekrana ekle" ile uygulama gibi açılır, çevrimdışı açılabilir (konuşma tanıma için internet gerekir).
- Açık/koyu tema otomatik.
- Arapça metinlerde hareke farkları yok sayılır (ör. Kur'an ezberi için).

## Tarayıcı desteği

| Özellik | Android Chrome | iPhone Safari (iOS 14.5+) | Masaüstü Chrome/Edge | Firefox |
|---|---|---|---|---|
| Konuşma tanıma (kontrol, sufle) | ✅ | ✅ | ✅ | ❌ |
| Ses/video kaydı | ✅ | ✅ | ✅ | ✅ |
| Sesli okuma (ipucu) | ✅ | ✅ | ✅ | ✅ |

Notlar:
- Mikrofon ve kamera yalnızca **HTTPS** üzerinde çalışır (Netlify otomatik HTTPS verir) ya da `localhost`'ta.
- Chrome'da konuşma tanıma sesi Google sunucularında işler, bu yüzden internet gerekir.
- Bazı Android cihazlar kayıt yaparken aynı anda konuşma tanımaya izin vermez. Bu durumda uygulama uyarır; kayıt bittikten sonra "Kaydı dinleterek yazıya çevir" (deneysel) veya **Kayıtsız hızlı kontrol** kullanılabilir.
- Tarayıcı, yüklenen bir ses dosyasını doğrudan yazıya çeviremez. "Dinleterek yazıya çevir" kaydı hoparlörden çalıp mikrofonla dinler; daha güvenilir çözüm için ileride bir sunucu tarafı konuşma tanıma servisi (ör. Whisper) eklenebilir.

## Proje yapısı

```
sufle/
├── netlify.toml          # Netlify ayarları (yayın klasörü: public)
├── README.md
└── public/               # Yayınlanan statik site
    ├── index.html
    ├── manifest.webmanifest
    ├── sw.js             # Çevrimdışı önbellek (service worker)
    ├── css/style.css
    ├── icons/
    └── js/
        ├── app.js        # Yönlendirme, metin listesi, metin ekleme/düzenleme, ayarlar
        ├── standard.js   # Standart mod (kayıt, yükleme, kontrol, geçmiş)
        ├── prompter.js   # Sufle modu (canlı takip, ipucu, telaffuz düzeltme)
        ├── modes.js      # Tatlı menüsü: zorluk modları, kilit, seri
        ├── compare.js    # Karşılaştırma motoru (normalizasyon, hizalama, puanlama)
        ├── speech.js     # Konuşma tanıma + sesli okuma sarmalayıcıları
        ├── recorder.js   # Ses/video kaydı ve dosya seçici
        ├── db.js         # IndexedDB (metinler, kayıtlar, denemeler)
        ├── settings.js   # Ayarlar (localStorage)
        └── ui.js         # Ortak yardımcılar
```

Derleme adımı yoktur; saf HTML + CSS + JavaScript (ES modülleri).

## Bilgisayarda çalıştırma

Herhangi bir statik sunucu yeterli:

```bash
cd public
python3 -m http.server 8000
# veya: npx serve .
```

Sonra tarayıcıda `http://localhost:8000` aç.

Telefonda denemek için siteyi Netlify'a yayınlamak en kolayıdır (mikrofon HTTPS ister).

## Netlify'a yayınlama

### Yol 1: GitHub'dan otomatik yayın (önerilen)
Her `git push` sonrası site otomatik güncellenir.

1. https://app.netlify.com adresine git, GitHub hesabınla giriş yap.
2. **Add new project → Import an existing project → GitHub**'ı seç.
3. Netlify'ın GitHub'a erişmesine izin ver ve **sufle** reposunu seç.
4. Ayarlar `netlify.toml`'dan otomatik gelir:
   - Branch: `main`
   - Build command: *(boş)*
   - Publish directory: `public`
5. **Deploy** butonuna bas. Birkaç saniye sonra `https://<rastgele-ad>.netlify.app` adresi hazır olur.
6. İstersen **Project configuration → Change project name** ile adresi `https://sufle-xyz.netlify.app` gibi değiştir.

### Yol 2: Sürükle-bırak (en hızlı, GitHub'sız)
1. https://app.netlify.com/drop adresini aç.
2. `public` klasörünü sayfaya sürükle.
3. Verilen adresi telefonunda aç.

### Yol 3: Netlify CLI
```bash
npm install -g netlify-cli
netlify login
netlify deploy --prod --dir=public
```

## Telefonda uygulama gibi kullanma
- **Android (Chrome):** siteyi aç → ⋮ menü → **Ana ekrana ekle / Uygulamayı yükle**.
- **iPhone (Safari):** siteyi aç → Paylaş → **Ana Ekrana Ekle**.

İlk kullanımda mikrofon (ve görüntülü kayıt için kamera) izni istenir.

## Mobil uygulamaya (Flutter) geçiş notları

Web prototipindeki modüller Flutter'da şu paketlere karşılık gelir:

| Web | Flutter karşılığı |
|---|---|
| Web Speech API (`speech.js`) | `speech_to_text` |
| SpeechSynthesis | `flutter_tts` |
| MediaRecorder ses/video (`recorder.js`) | `record`, `camera`, `video_player`, `just_audio` |
| Dosya seçme | `file_picker` |
| IndexedDB/localStorage (`db.js`, `settings.js`) | `hive`, `isar` veya `sqflite` + `shared_preferences` |
| Ekranı açık tutma | `wakelock_plus` |

`compare.js` (normalizasyon, Levenshtein benzerliği, kelime hizalama ve puanlama) ile `prompter.js` içindeki eşleştirme mantığı (`matchStep`, ipucu zamanlayıcısı) platformdan bağımsızdır ve doğrudan Dart'a çevrilebilir. Mobil uygulamada cihaz içi konuşma tanıma veya Whisper gibi bir servis kullanılırsa yüklenen ses dosyaları da otomatik yazıya çevrilebilir.

## Gizlilik
Metinler, ses/video kayıtları ve denemeler yalnızca kullanıcının cihazında (IndexedDB) saklanır; hiçbir sunucuya yüklenmez. Konuşma tanıma, tarayıcının kendi servisini kullanır (Chrome'da Google, Safari'de Apple).
