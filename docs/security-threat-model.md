# Güvenlik Tehdit Modeli (v0.1)

## 1. Varlıklar ve Güven Sınırları

- **Güvenilen:** yerel kullanıcı, manifest dosyası (kayıtlı proje), CLI/MCP istemcisi, worker, SQLite veritabanı, run dizini.
- **Güvenilmeyen:** hedef oyunun DOM metni, canvas/OCR içeriği, console logları, probe değerleri, ağ yanıtları, model çıktısı, dış URL'ler, MCP istemcisinden gelen URI/argümanlar.
- **Sınırlar:** tarayıcı `BrowserContext` (temiz, kişisel profil yok), worker process'i, MCP stdio kanalı, HTTP(S) egress, dosya sistemi (run dizini dışına çıkış yasak).

## 2. Tehditler ve Mitigasyonlar

| # | Tehdit | Mitigasyon | Kanıt / Test |
|---|---|---|---|
| T1 | Manifest dışı hedefe gitme / keyfi URL navigasyonu | Yalnız manifestteki target'lar çözülür; `ActionSpec` şemasında `navigate` yok; `context.route` allowlist dışı origin'i abort eder; `assertSafeLocation` origin doğrular | `tests/unit/contracts.spec.ts`, `tests/security/egress.spec.ts`, `tests/e2e/explore.spec.ts` (navigate denemesi) |
| T2 | SSRF: private IP / loopback / cloud metadata | `https-url` için private IPv4 (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, 0/8, 100.64/10, multicast/reserved) ve IPv6 (::1, fc00::/7, fe80::/10, ::ffff:mapped, multicast) engellenir; literal private IP allowlist'te olsa bile bloklanır; hostname'ler için DNS `lookup` ile çözülen adresler kontrol edilir (fail-closed); `localhost`, `.local`, `.internal`, `metadata.google.internal` yasak | `tests/security/egress.spec.ts` |
| T3 | `local-url` üzerinden diğer yerel portlara erişim | Yalnız manifestteki exact `scheme://host:port` origin izinli; başka port/host engellenir | `tests/security/egress.spec.ts` |
| T4 | Path traversal / symlink kaçışı (`static-dir`, artifact okuma) | `safeJoin`: absolute/drive/NUL/`..` reddi; `safeRealPath`: `realpath` + kök içi kontrol; static server `%2e%2e` dahil decode edip reddeder; symlink dışarı kaçıyorsa build manifestine alınmaz ve istek 403 | `tests/security/paths.spec.ts`, `tests/security/static-server.spec.ts` |
| T5 | `file://` ile yerel dosya okuma | `static-dir` her zaman ephemeral loopback HTTP kullanır; lint `file://` kullanımını src'de yasaklar | `tests/security/egress.spec.ts` (`file:` scheme blok), `npm run lint` |
| T6 | Prompt injection (oyun içi metin/model çıktısı) | DOM metni/probe `<UNTRUSTED_GAME_OBSERVATION>` içine sarılır, kapanış tag'leri kaçırılır; model çıktısı yalnız Zod `ActionSpec` şemasından geçerse çalışır; `navigate`/`evaluate` yok; düşük confidence fallback; URL/shell dönüşümü yok | `tests/security/prompt-injection.spec.ts`, `tests/unit/policies.spec.ts`, `tests/e2e/explore.spec.ts` (inject=1 ve malicious model) |
| T7 | Secret/PII sızıntısı (log, URL, ZIP) | URL query'de token/key/password/session/sig/code reddedilir; `Authorization/Cookie/Set-Cookie/X-Api-Key` reddedilir; JWT/Bearer/key=value metin maskeleme; `storageState` üretilmez ve ZIP allowlist'inde yok; secret taraması lint'te | `tests/security/redaction.spec.ts`, `tests/contract/packager.spec.ts`, `tests/e2e/runs.spec.ts` (ZIP entries) |
| T8 | Kayıtsız artifact / raw dosya yolu ile dosya okuma | `get_artifact` ve resource okuma yalnız `(run_id, artifact_id)` SQLite kaydı + `safeRealPath`; ham yol kabul edilmez; geçersiz/kayıtsız ID ve `../` `forbidden` | `tests/e2e/mcp.spec.ts`, `tests/e2e/runs.spec.ts` |
| T9 | Input takılı kalması (timeout/cancel/crash) | `DesktopInput`/`TouchCdpInput` her hata/abort'ta `mouse.up`/`keyboard.up`/`touchCancel`; `driver.perform` catch + `releaseInputs`; executor `finally` | `tests/unit/inputs.spec.ts`, `tests/e2e/driver.spec.ts` (touchcancel), `tests/e2e/runs.spec.ts` (cancel) |
| T10 | Aynı profilde eşzamanlı iki worker / yarış | SQLite transaction ile profil kilidi + `lease_generation` fencing; renew başarısızsa abort; expiry sonrası `interrupted` | `tests/contract/store.spec.ts`, `tests/e2e/worker.spec.ts` (SIGKILL) |
| T11 | Zararlı indirme / popup / dialog | `acceptDownloads: false`; yeni pencereler kapatılır; `dialog` dismiss; service worker blok | `src/drivers/chromium/chromium-driver.ts` (kod incelemesi; otomatik test kapsamı sınırlı) |
| T12 | Dış model endpoint'ine veri sızıntısı | `openai-compat` public endpoint'i yalnız `allowExternalModel: true` ile kabul eder; varsayılan yerel/private; API key env'den okunur, loglanmaz | `tests/e2e/explore.spec.ts` |
| T13 | Kaynak tükenmesi (disk/bellek/run) | Wall/action/model/artifact/idle bütçeleri; screenshot kotası; ZIP allowlist; soak testi RSS ve artifact sınırı | `tests/unit/budget.spec.ts`, `tests/e2e/runs.spec.ts` (tiny quota), `tests/e2e/soak.spec.ts` |
| T14 | Evidence uydurma / yanlış atıf | `validateFindings`: runId eşleşmesi + en az bir geçerli kanıt referansı; aksi halde `hypothesis`/`low` veya red | `tests/unit/validator.spec.ts` |

## 3. Artık Riskler (v0.1)

- Chromium motoru ve oyunun kendisi güvenilir olmayan kod çalıştırır; sandbox Chromium'un kendi sandbox'ına ve loopback HTTP sunucusuna dayanır. Host seviyesinde ek konteyner/VM izolasyonu v0.1 kapsamında değildir.
- `https-url` için DNS kontrolü `context.route` sırasında yapılır; TOCTOU'ya karşı Chromium'un kendi DNS çözümü ile aynı anda değişen DNS (rebinding) tamamen elenemez. Yüksek güvenlikli hedefler için yalnız güvenilir ağlarda kullanın.
- `openai-compat` sağlayıcısı, `allowExternalModel: true` verildiğinde ekran görüntüsünü ve DOM özetini dış servise gönderir; bu bilinçli bir kullanıcı kararıdır.
- Prompt injection yapısal olarak etkisizleştirilir (şema + eylem kısıtı), ancak modelin ürettiği zararsız ama yanlış eylemler (ör. yanlış yere tap) run kalitesini düşürebilir; `blocked`/`partial` verdict bunu yansıtır.
- Görsel inceleme (`UX_review`) otomatik değildir; fixture'lar `probe.visualIssues` ile aday bildirir, gerçek oyunlarda insan veya VLM incelemesi gerekir.
- Zip paketi checksum içerir ancak imzalı değildir.
