# Mimari

## 1. Bileşenler

```text
CLI (commander) ─┐
                 ├─► PlaytestService ──► RunStore (SQLite WAL, node:sqlite)
MCP (stdio) ─────┘         │
                           ├─► Project registry (validated manifest copies)
                           ├─► Report/validator/exporter/packager
                           └─► Queue (batches, runs)

Worker process (ayrı OS process)
  └─ startWorker loop
       ├─ recoverExpiredLeases()  → interrupted / partial / worker_lost
       ├─ claimNextRun(owner, ttl) → profile lock + lease_generation++
       └─ executeRun()
            ├─ resolveTarget() → static-dir ephemeral HTTP | local-url | https-url
            ├─ ChromiumDriver (playwright)
            │    ├─ BrowserContext (fresh, acceptDownloads:false, serviceWorkers:block)
            │    ├─ context.route egress guard + routeWebSocket guard
            │    ├─ DesktopInput / TouchCdpInput (CDP)
            │    ├─ readiness + postcondition evaluator
            │    ├─ TelemetryCollector (console, pageerror, network, perf)
            │    └─ ScreenshotManager (dHash, masked hash, dedup, quota)
            ├─ PlayPolicy: smoke | replay | explore(+provider)
            ├─ BudgetTracker + State machine invariants
            ├─ TimelineRecorder (JSONL → gzip)
            ├─ validateFindings (evidence universe)
            └─ writeRunExports → report.md, findings.json, manifest.json, metrics.json
```

Tek paket / modüler monolith: CLI ve MCP aynı `PlaytestService` sınıfını kullanır. Browser işi asla CLI/MCP process'inde çalışmaz; yalnız worker'da çalışır. Böylece CLI veya MCP oturumu kapansa bile run devam eder.

## 2. Modül Haritası

| Modül | Sorumluluk |
|---|---|
| `src/contracts/*` | Zod şemaları: manifest, action, observation/postcondition, run, finding, timeline, hata kodları |
| `src/security/egress.ts` | Origin allowlist, private/loopback/metadata IPv4/IPv6 engeli, DNS rebinding kontrolü |
| `src/security/paths.ts` | Lexical + realpath containment, ID formatları |
| `src/security/redaction.ts` | URL query/credential, header, JWT/Bearer/key=value redaction |
| `src/security/policy.ts` | Prompt-injection sarmalama, reload izni, delivery allowlist |
| `src/target/*` | `static-dir` ephemeral HTTP sunucu + SHA-256 build manifesti; hedef çözümleme |
| `src/drivers/driver.ts` | `BrowserDriver` arayüzü |
| `src/drivers/chromium/*` | Chromium sürücüsü, koordinat dönüşümü, desktop/CDP touch, readiness, telemetry |
| `src/policies/*` | Smoke/replay/explore politikaları, stuck detector, model provider'ları |
| `src/runner/store.ts` | SQLite şeması, batch/run/finding/artifact CRUD, idempotency, lease/fencing, kurtarma |
| `src/runner/state-machine.ts` | Geçiş tablosu ve verdict/stopReason invariantları |
| `src/runner/budget.ts` | Monotonic wall clock, aksiyon/model/artifact/idle bütçeleri |
| `src/runner/executor.ts` | Run orkestrasyonu: observe → decide → perform → postcondition → evidence → export |
| `src/runner/worker.ts` | Kalıcı worker döngüsü, heartbeat, cancel poll, crash recovery |
| `src/runner/service.ts` | CLI/MCP ortak domain servisi, registry, artifact erişimi, export |
| `src/evidence/*` | Timeline recorder, screenshot manager, allowlist ZIP packager |
| `src/report/*` | Evidence validator, 6 bölümlü markdown, JSON exporter |
| `src/cli/index.ts` | `gameplay-qa` komutları |
| `src/mcp/*` | stdio MCP server, 8 tool, 3 resource template |

## 3. Run Yaşam Döngüsü

```text
queued → preparing → running → collecting → completed
   │          │          │          │
   └──────────┴──────────┴──────────┴──► cancelled (user_cancel)
              │          │
              │          └──────────────► blocked (stuck_limit, inconclusive)
              └─────────────────────────► failed (harness_error / target_unreachable / unsafe_navigation)
                                         interrupted (worker_lost, partial)
```

Kurallar (`state-machine.ts`):
- Terminal run mutlaka `stopReason` taşır; `completed|blocked|failed` mutlaka `verdict` taşır.
- `passed` yalnız `completed` + `goal_completed|time_limit|budget_limit` olabilir. `harness_error`, `unsafe_navigation`, `target_unreachable`, `worker_lost`, `user_cancel`, `stuck_limit` asla `passed` olamaz.
- `time_limit` tek başına `failed` değildir: doğrulanmış bulgu yoksa `partial`.
- `blocked` asla `failed` olmaz (stuck oyun hatası olarak etiketlenmez; `inconclusive`).

Verdict türetimi (`executor.ts`):
- `goal_completed`: `confirmed` bulgu varsa `failed`; `observed_once | UX_review | environment_limited | harness_error` varsa `partial`; aksi halde `passed`.
- `time_limit | budget_limit`: `confirmed` varsa `failed`, aksi halde `partial`.
- Provider hatası: `completed` + `partial` + `harness_error` + `environment_limited` bulgusu; tarayıcı kanıtları korunur.
- Worker kaybı: `interrupted` + `partial` + `worker_lost`.

## 4. Lease ve Fencing

- Her run'da `lease_owner`, `lease_generation`, `lease_expires_at` bulunur.
- `claimNextRun` transaction içinde: aynı `profile_id` için aktif lease'i olan başka run varsa adayı atlar (profil başına tek aktif worker). `lease_generation` 1 artırılır.
- Executor çalışırken periyodik `renewLease(runId, owner, generation)` yapar; `changes != 1` ise lease kaybedilmiştir, `AbortController` ile iş iptal edilir.
- Worker ölürse lease TTL içinde dolar; yeni worker `recoverExpiredLeases()` ile run'ı `interrupted`/`partial`/`worker_lost` yapar ve `report.md` üretir.
- `requestCancel`: `queued` run'ı anında `cancelled`; aktif run'a `cancel_requested=1` yazar; worker/executor abort eder, `releaseInputs()` çalışır, `action.result` `error:"aborted"` ve `run.stopped` `user_cancel` yazılır.

## 5. Kanıt Zinciri

1. `driver.observe()` → PNG ekran görüntüsü, DOM metni (güvenilmeyen, 2000 karakter), probe snapshot, viewport.
2. `ScreenshotManager` → 64-bit dHash + viewport-masked dHash + 32×32 piksel örneği; 640px JPEG thumbnail; kritik anlarda tam PNG; perceptual dedup (hamming ≤ 2); kota aşımında yeni görsel düşer, `droppedCount` artar.
3. `TimelineRecorder` → her olay tek satır JSON (`schemaVersion:1`, monotonik `seq`/`tMs`). Finalize'da `timeline.jsonl.gz`.
4. `action.intent` → `action.result` (`observationBefore`, `observationAfter`, `postcondition`, `error`).
5. Postcondition hatası → `observed_once` bulgu; aynı postcondition sonraki adımda geçerse `observed_once` kalır (geçici), geçmezse `confirmed`'a yükselir. Kritik tam PNG üretilir.
6. `validateFindings`: her bulgu aynı run'a ait ve en az bir geçerli `obs_*`, `art_*` veya `seq:<n>` referansı içermelidir. Eksik/geçersiz kanıt → `hypothesis` + `low` confidence. Başka run'ın bulgusu reddedilir.
7. `writeRunExports` → `report.md` (6 bölüm), `findings.json`, `manifest.json`, `metrics.json`.
8. `packageRun` → `checksums.sha256` + allowlist ZIP (`storageState`, secret, DB asla yok); `temp → rename`.

## 6. MCP Yüzeyi

- 8 tool, `inputSchema` JSON Schema ile ilan edilir; çalışma zamanında Zod ile doğrulanır.
- Hata yanıtı: `{ isError: true, structuredContent: { code, message } }`. Kodlar: `invalid_input`, `unknown_target`, `forbidden`, `conflict`, `budget_exhausted`, `worker_unavailable` (+ beklenmeyen hatalar için `internal_error`).
- Resource URI'leri `playtest://runs/...`; `..`, `%2e%2e`, `%2f`, `%5c`, `\`, geçersiz ID ve kayıtsız artifact `forbidden` döner.
- `get_artifact` yalnız `(run_id, artifact_id)` SQLite kaydı üzerinden çalışır; ham dosya yolu kabul etmez. ZIP için preview yok; görseller ≤256 KiB için data URI preview döner; resource okuma ≤2 MiB blob sınırına tabidir.
- MCP process'i worker değildir; worker ayrı process'tir. `start_run` canlı worker heartbeat'i yoksa `worker_unavailable` döner.

## 7. Model Sağlayıcı

- `ModelProvider.decide(BoundedObservationContext)`: gözlem `<UNTRUSTED_GAME_OBSERVATION>` içine sarılmış veri olarak verilir; model yalnız JSON plan döndürür.
- `openai-compat`: yerel/private endpoint'ler varsayılan; public endpoint için `allowExternalModel: true` gerekir. Timeout, 429 `Retry-After`, 5xx exponential backoff, token kullanımı; fiyat bilinmiyorsa `costUsd: null`.
- Çıktı Zod şemasından geçmezse plan boş kalır; politika güvenli `wait` fallback'ine düşer. `navigate`/`evaluate` gibi eylem türleri şemada yoktur.
- Düşük confidence (<0.25) güvenilmez; `wait` fallback.
- Stuck detector: masked perceptual hash + aksiyon imzası; 3 benzer adımda alternatif girdi (Enter) → (izinliyse) reload → `blocked`/`inconclusive` (`stuck_limit`). Oyun hatası etiketi üretilmez.
