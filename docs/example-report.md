# AI Game Playtest Raporu — run_56e65f3f011caa9b

Üretim zamanı: 2026-12-22T21:33:34.177Z | Araç: gameplay-qa v0.1.0

## 1. Durum / Build / Profil

- **Proje / Senaryo / Hedef:** fixtures / dom-menu-clip-bug / dom-menu-clip
- **Mod:** replay | **Durum:** completed | **Verdict:** failed | **StopReason:** goal_completed
- **Run ID:** `run_56e65f3f011caa9b` | **Batch:** `bat_622dd789d28ef0cc`
- **Profil:** mobile-narrow — 360×640 CSS px, DPR 2, isMobile=true, hasTouch=true
- **Emülasyon notu:** Sonuçlar **Chromium mobil emülasyonu**dur; fiziksel Android/iOS cihaz, Safari veya gerçek cihaz GPU/ses kanıtı değildir.
- **Hedef:** static-dir — http://127.0.0.1:63462/index.html?bug=clip
- **Build:** SHA-256 `96082dc741946e77a0401394bad2fe063945434ff7ea29197bae0054811fdfc0`
- **Preset:** default (maxWallMs=60000, maxActions=50, maxModelCalls=0, maxArtifactBytes=25000000, maxIdleMs=15000)
- **Süre:** 1.16 s | **Aksiyon:** 2 | **Model çağrısı:** 0
- **Başlangıç / Bitiş:** 2026-12-22T21:33:32.965Z / 2026-12-22T21:33:34.171Z

## 2. Kapsam

- **Hedef (goal):** (tanımlı değil)
- **Policy:** replay
- **Reload izni:** yok
- **Gözlem:** 4 observation | **Postcondition kontrolü:** 2 (başarısız: 1)
- **Kanıt:** 3 kayıtlı ekran görüntüsü (düşürülen: 0), toplam artifact 117.1 KiB
- **Yüzey:** Yalnız deklaratif eylemler (tap, drag, press, wait, izinliyse reload); keyfi shell/CDP/evaluate/URL navigasyonu yoktur.

## 3. P0–P3 Bulgular

Özet: P0=0 | P1=1 | P2=0 | P3=0

### [P1] [confirmed] UI taşması: #start-btn

- **ID:** `fnd_1df3ec4540fd6996`
- **Sınıf:** confirmed | **Önem:** P1 | **Güven:** high | **Kategori:** ux
- **Açıklama:** scrollWidth=428 clientWidth=428 rect=[33,191,463,239] viewport=360x640. Aksiyon: {"kind":"wait","durationMs":100}.
- **Kanıt:** `obs_000001`, `obs_000003`
- **Tekrar üretim:** scenario=dom-menu-clip-bug; action={"kind":"wait","durationMs":100}; postcondition={"type":"noHorizontalOverflow","selector":"#start-btn"}
- **Doğrulama notu:** Aynı postcondition sonraki adımlarda düzelmedi; kalıcı hata olarak doğrulandı.

## 4. Teknik Ölçüm vs UX Ayrımı

### Teknik ölçümler

- Console olayı: 0 (error: 0)
- Page error: 0
- Network non-2xx: 0 | başarısız istek: 0 | politika ile engellenen: 0
- Politika ile engellenen üçüncü taraf istekler oyun hatası sayılmaz.
- Perf örneklemesi bu run'da kapalıydı.

### Teknik bulgular

- Yok.

### UX / görsel bulgular

- `fnd_1df3ec4540fd6996` [P1][confirmed] UI taşması: #start-btn

## 5. Açık Kalanlar

Açık kalan veya kanıtsız iddia yok.

## 6. Sınırlar

- Mobil profiller Chromium emülasyonudur; fiziksel cihaz, Safari veya gerçek GPU/ses doğrulaması değildir.
- Görsel model olmadan çekirdek çalışır; explore modunda sağlayıcı arızası run'ı `partial` yapabilir, tarayıcı kanıtları korunur.
- Model/policy yalnız izinli deklaratif eylemleri isteyebilir; sayfa içi metinler güvenilmeyen veri olarak işlenir.
- Her bulgu, bu run'a ait geçerli bir kanıt referansı gerektirir; kanıtsız iddialar `hypothesis` sınıfına düşürülür.
- Bütçe sınırları: wall 60000 ms, actions 50, model calls 0, artifact 25000000 B, idle 15000 ms.
