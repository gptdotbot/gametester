# Girdi ve Gözlem Sözleşmesi

## 1. Eylemler (`src/contracts/action.ts`)

Koordinatlar `Point = { x, y }` olarak `[0, 1]` aralığında normalize edilir (viewport CSS kutusuna göre). Tüm nesneler `.strict()`'tir; fazla alan reddedilir.

| Kind | Şema | Sınırlar |
|---|---|---|
| `tap` | `{ kind: "tap", at: Point }` | `x,y ∈ [0,1]` |
| `drag` | `{ kind: "drag", from: Point, to: Point, durationMs }` | `50 ≤ durationMs ≤ 3000` (int) |
| `press` | `{ kind: "press", key: WhitelistedKey, durationMs }` | `20 ≤ durationMs ≤ 2000` (int) |
| `wait` | `{ kind: "wait", durationMs }` | `50 ≤ durationMs ≤ 10000` (int) |
| `reload` | `{ kind: "reload" }` | Yalnız `scenario.allowReload: true` ise |

İzinli tuşlar: `ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Enter, Space, Escape, Tab, KeyW, KeyA, KeyS, KeyD, KeyP, KeyR, Digit1, Digit2, Digit3`.

`ActionSpec` (observationId'siz) model/policy çıktısıdır. Runner her eylemden önce en güncel gözlem kimliğini ekleyerek `Action` üretir. `observationId` en son gözlemle eşleşmiyorsa sürücü `StaleObservationError` fırlatır; eylem çalıştırılmaz.

Keyfi navigasyon, `evaluate`, shell, CDP passthrough veya dosya erişimi eylem türü **yoktur**.

## 2. Koordinat Dönüşümü (`src/drivers/chromium/coordinates.ts`)

- `normalizeToCss(point, box)` → CSS px. Varsayılan `box` viewport `{0, 0, width, height}`.
- Iframe desteği: iframe'in `getBoundingClientRect()` kutusu `box` olarak verilir; normalize nokta iframe içeriğine offsetlenir.
- `cssToDevicePixels(css, dpr)` → fiziksel piksel (screenshot/canvas karşılaştırmaları için).
- DPR, CSS px ile karıştırılmaz; Playwright girdileri CSS px kullanır.

## 3. Postcondition'lar (`src/contracts/observation.ts`)

| Type | Alanlar | Davranış |
|---|---|---|
| `textVisible` | `text` | `document.body.innerText` içerir (poll ~1200 ms) |
| `selectorVisible` | `selector` | Görünür + viewport içinde bounding box |
| `selectorAbsent` | `selector` | Yok veya görünmez |
| `noHorizontalOverflow` | `selector` | `scrollWidth ≤ clientWidth+1` ve rect viewport içinde. Mobil emülasyonda `innerWidth` taşan layout'a genişleyebildiği için `min(innerWidth, documentElement.clientWidth, visualViewport.width)` kullanılır. |
| `probe` | `path`, `op: eq\|gte\|lte\|truthy`, `value?` | `window.__GAME_QA_PROBE__` içinde nokta yolu; poll ~1200 ms |
| `pixelChanged` | `minRatio` (0..1) | Önce/sonra 32×32 gri örnek farkı oranı |
| `storageEquals` | `key`, `value` | `localStorage.getItem(key) === value` |
| `noConsoleErrors` | — | Run başından itibaren console error sayısı 0 |

Postcondition başarısızlığı `observed_once` bulgu üretir. Aynı postcondition daha sonra (aynı run içinde) başarılı olursa `observed_once` kalır (geçici); olmazsa `confirmed`'a yükselir. Başarısızlıkta kritik tam PNG alınır.

## 4. Route JSON (`version: 1`)

```json
{
  "version": 1,
  "steps": [
    {
      "description": "Start button opens level 1",
      "action": { "kind": "tap", "at": { "x": 0.5, "y": 0.3653 } },
      "postcondition": { "type": "textVisible", "text": "Seviye 1" },
      "screenshot": true
    }
  ]
}
```

`smoke` veya `replay` senaryosu `route` dosyası ya da inline `steps` kullanır. `smoke` adımlarsız ise 400 ms bekleyip biter. `replay` adımları sırayla oynatır; adımlar bitince `goal_completed`.

## 5. Gözlem ve Probe

Her run'da `window.__GAME_QA_PROBE__` getter'ı (salt okunur snapshot) okunur. Probe güvenilmeyen sayfa verisidir; policy/model onu yalnız veri olarak işler.

- `ready: true` → readiness.
- `hint` → fake provider ve testler için önerilen sonraki `ActionSpec`.
- `screen`, oyuna özel alanlar → postcondition ve explore.
- `visualIssues: [{ title, description, severity? }]` → `UX_review` bulgusu olarak raporlanır (mantık hatası değil).

Gözlem nesnesi: `observationId`, `seq`, `viewportCss`, `imagePixels`, `screenshotRelPath`, `fullPngRelPath?`, `url` (redacted), `title`, `textSummary` (güvenilmeyen, 2000 karakter, tag'lerden arındırılmış), `interactiveCount`, `visualHash`, `visualHashMasked`, `probe`.

## 6. Profiller ve Mobil Emülasyon

| Profil | Viewport (CSS) | DPR | isMobile | hasTouch |
|---|---|---|---|---|
| `desktop` | 1440×900 | 1 | false | false |
| `mobile-portrait` | 390×844 | 3 | true | true |
| `mobile-narrow` | 360×640 | 2 | true | true |

Mobil profiller **Chromium mobil emülasyonu**dur. Fiziksel Android/iOS, Safari veya gerçek cihaz GPU/ses kanıtı olarak sunulmaz; rapor ve `manifest.json` bunu açıkça yazar.

## 7. Mobil Dokunma Sırası

- Tap: `page.touchscreen.tap(x, y)`.
- Drag: CDP `Input.dispatchTouchEvent` ile `touchStart` → interpolasyonlu `touchMove` adımları → `touchEnd`. İptal/hata durumunda `touchCancel` gönderilir (`releaseInputs`).
- Fixture `canvas-drag-puzzle`, `touchstart/touchmove/touchend/touchcancel` olaylarını `window.__GAME_QA_TOUCH_LOG__` ve `probe.touchLog` (son 10) / `probe.touchCancelCount` üzerinden kanıtlar.

## 8. Presetler ve Bütçeler

`maxWallMs`, `maxActions`, `maxModelCalls`, `maxArtifactBytes`, `maxIdleMs`, `perfSampling`, `perfSampleIntervalMs`.

- `maxModelCalls: 0` model çağrısı bütçesi anlamına gelmez (non-explore preset'lerde sınırsız sayılır); `explore` senaryosu için manifest doğrulaması `≥ 1` zorunlu kılar.
- `time_limit` tek başına `failed` değildir.
- `maxArtifactBytes` aşıldığında ScreenshotManager yeni görselleri düşürür (`metrics.screenshotsDropped`), önceki kanıt silinmez.
