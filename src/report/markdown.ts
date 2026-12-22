import type { Finding, Severity } from "../contracts/finding.js";
import { severityRank } from "../contracts/finding.js";
import type { Manifest, Preset, Profile, Scenario } from "../contracts/manifest.js";
import type { Run } from "../contracts/run.js";

export interface PerfSummary {
  samples: number;
  rafP50Ms: number | null;
  rafP95Ms: number | null;
  rafP99Ms: number | null;
  longTasks: number;
  webglContextLost: number;
  jsHeapBytesMax: number | null;
}

export interface ReportMetrics {
  elapsedWallMs: number;
  actionsCount: number;
  modelCallsCount: number;
  artifactBytes: number;
  observations: number;
  consoleEvents: number;
  consoleErrors: number;
  pageErrors: number;
  networkNon2xx: number;
  networkFailed: number;
  networkBlockedByPolicy: number;
  screenshotsSaved: number;
  screenshotsDropped: number;
  postconditionChecks: number;
  postconditionFailures: number;
  findingsBySeverity: Record<Severity, number>;
  findingsByClass: Record<string, number>;
  perf: PerfSummary | null;
  modelProvider: string | null;
  modelTokens: { prompt: number; completion: number; costUsd: number | null } | null;
  budgetLimits: {
    maxWallMs: number;
    maxActions: number;
    maxModelCalls: number;
    maxArtifactBytes: number;
    maxIdleMs: number;
  };
}

export interface ReportInput {
  run: Run;
  manifest: Manifest;
  scenario: Scenario;
  profile: Profile;
  preset: Preset;
  findings: Finding[];
  metrics: ReportMetrics;
  buildDigest: string | null;
  targetType: string;
  targetUrlRedacted: string;
  generatedAt: string;
  toolVersion: string;
}

function formatDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

function findingBlock(f: Finding): string {
  const lines = [
    `### [${f.severity}] [${f.class}] ${f.title}`,
    "",
    `- **ID:** \`${f.findingId}\``,
    `- **Sınıf:** ${f.class} | **Önem:** ${f.severity} | **Güven:** ${f.confidence} | **Kategori:** ${f.category}`,
    `- **Açıklama:** ${f.description}`,
    `- **Kanıt:** ${f.evidenceIds.length > 0 ? f.evidenceIds.map((e) => `\`${e}\``).join(", ") : "(kanıt yok — hypothesis)"}`,
  ];
  if (f.reproduction) lines.push(`- **Tekrar üretim:** ${f.reproduction}`);
  if (f.validationNote) lines.push(`- **Doğrulama notu:** ${f.validationNote}`);
  return lines.join("\n");
}

/** Standard six-section Turkish report. */
export function renderReport(input: ReportInput): string {
  const { run, scenario, profile, preset, findings, metrics } = input;
  const sorted = [...findings].sort(
    (a, b) => severityRank(a.severity) - severityRank(b.severity) || a.createdAt.localeCompare(b.createdAt),
  );
  const severityOrder: Severity[] = ["P0", "P1", "P2", "P3"];
  const technical = sorted.filter((f) => f.category === "technical");
  const ux = sorted.filter((f) => f.category === "ux" || f.class === "UX_review");
  const open = sorted.filter((f) =>
    ["not_reproduced", "hypothesis", "environment_limited", "harness_error"].includes(f.class),
  );

  const lines: string[] = [];
  lines.push(`# AI Game Playtest Raporu — ${run.runId}`);
  lines.push("");
  lines.push(`Üretim zamanı: ${input.generatedAt} | Araç: gameplay-qa v${input.toolVersion}`);
  lines.push("");

  lines.push("## 1. Durum / Build / Profil");
  lines.push("");
  lines.push(`- **Proje / Senaryo / Hedef:** ${run.projectId} / ${scenario.id} / ${run.targetId}`);
  lines.push(`- **Mod:** ${run.mode} | **Durum:** ${run.state} | **Verdict:** ${run.verdict ?? "null"} | **StopReason:** ${run.stopReason ?? "null"}`);
  lines.push(`- **Run ID:** \`${run.runId}\` | **Batch:** \`${run.batchId}\``);
  lines.push(`- **Profil:** ${profile.id} — ${profile.viewport.width}×${profile.viewport.height} CSS px, DPR ${profile.deviceScaleFactor}, isMobile=${profile.isMobile}, hasTouch=${profile.hasTouch}`);
  if (profile.isMobile || profile.hasTouch) {
    lines.push("- **Emülasyon notu:** Sonuçlar **Chromium mobil emülasyonu**dur; fiziksel Android/iOS cihaz, Safari veya gerçek cihaz GPU/ses kanıtı değildir.");
  }
  lines.push(`- **Hedef:** ${input.targetType} — ${input.targetUrlRedacted}`);
  lines.push(`- **Build:** ${input.buildDigest ? `SHA-256 \`${input.buildDigest}\`` : "kayıtlı build manifesti yok (uzak URL)"}`);
  lines.push(`- **Preset:** ${preset.id} (maxWallMs=${preset.maxWallMs}, maxActions=${preset.maxActions}, maxModelCalls=${preset.maxModelCalls}, maxArtifactBytes=${preset.maxArtifactBytes}, maxIdleMs=${preset.maxIdleMs})`);
  lines.push(`- **Süre:** ${formatDuration(metrics.elapsedWallMs)} | **Aksiyon:** ${metrics.actionsCount} | **Model çağrısı:** ${metrics.modelCallsCount}`);
  lines.push(`- **Başlangıç / Bitiş:** ${run.startedAt ?? "-"} / ${run.finishedAt ?? "-"}`);
  if (run.errorMessage) lines.push(`- **Hata:** ${run.errorMessage}`);
  lines.push("");

  lines.push("## 2. Kapsam");
  lines.push("");
  lines.push(`- **Hedef (goal):** ${scenario.goal ?? "(tanımlı değil)"}`);
  lines.push(`- **Policy:** ${run.mode}${metrics.modelProvider ? ` (provider: ${metrics.modelProvider})` : ""}`);
  lines.push(`- **Reload izni:** ${scenario.allowReload ? "var" : "yok"}`);
  lines.push(`- **Gözlem:** ${metrics.observations} observation | **Postcondition kontrolü:** ${metrics.postconditionChecks} (başarısız: ${metrics.postconditionFailures})`);
  lines.push(`- **Kanıt:** ${metrics.screenshotsSaved} kayıtlı ekran görüntüsü (düşürülen: ${metrics.screenshotsDropped}), toplam artifact ${formatBytes(metrics.artifactBytes)}`);
  lines.push("- **Yüzey:** Yalnız deklaratif eylemler (tap, drag, press, wait, izinliyse reload); keyfi shell/CDP/evaluate/URL navigasyonu yoktur.");
  lines.push("");

  lines.push("## 3. P0–P3 Bulgular");
  lines.push("");
  lines.push(
    `Özet: ${severityOrder.map((s) => `${s}=${metrics.findingsBySeverity[s]}`).join(" | ")}`,
  );
  lines.push("");
  if (sorted.length === 0) {
    lines.push("Bu run'da doğrulanmış veya gözlemlenmiş bulgu yok.");
    lines.push("");
  } else {
    for (const f of sorted) {
      lines.push(findingBlock(f));
      lines.push("");
    }
  }

  lines.push("## 4. Teknik Ölçüm vs UX Ayrımı");
  lines.push("");
  lines.push("### Teknik ölçümler");
  lines.push("");
  lines.push(`- Console olayı: ${metrics.consoleEvents} (error: ${metrics.consoleErrors})`);
  lines.push(`- Page error: ${metrics.pageErrors}`);
  lines.push(`- Network non-2xx: ${metrics.networkNon2xx} | başarısız istek: ${metrics.networkFailed} | politika ile engellenen: ${metrics.networkBlockedByPolicy}`);
  lines.push("- Politika ile engellenen üçüncü taraf istekler oyun hatası sayılmaz.");
  if (metrics.perf) {
    lines.push(
      `- Perf (${metrics.perf.samples} örnek): rAF p50=${metrics.perf.rafP50Ms ?? "-"} ms, p95=${metrics.perf.rafP95Ms ?? "-"} ms, p99=${metrics.perf.rafP99Ms ?? "-"} ms; longTask=${metrics.perf.longTasks}; webglContextLost=${metrics.perf.webglContextLost}; max JS heap=${metrics.perf.jsHeapBytesMax ?? "-"} B`,
    );
  } else {
    lines.push("- Perf örneklemesi bu run'da kapalıydı.");
  }
  if (metrics.modelTokens) {
    lines.push(`- Model kullanımı: prompt=${metrics.modelTokens.prompt} token, completion=${metrics.modelTokens.completion} token, costUsd=${metrics.modelTokens.costUsd === null ? "bilinmiyor (null)" : metrics.modelTokens.costUsd}`);
  }
  lines.push("");
  lines.push("### Teknik bulgular");
  lines.push("");
  if (technical.length === 0) lines.push("- Yok.");
  else for (const f of technical) lines.push(`- \`${f.findingId}\` [${f.severity}][${f.class}] ${f.title}`);
  lines.push("");
  lines.push("### UX / görsel bulgular");
  lines.push("");
  if (ux.length === 0) lines.push("- Yok.");
  else for (const f of ux) lines.push(`- \`${f.findingId}\` [${f.severity}][${f.class}] ${f.title}`);
  lines.push("");

  lines.push("## 5. Açık Kalanlar");
  lines.push("");
  if (open.length === 0) lines.push("Açık kalan veya kanıtsız iddia yok.");
  else for (const f of open) lines.push(`- \`${f.findingId}\` [${f.class}] ${f.title} — ${f.description}`);
  lines.push("");

  lines.push("## 6. Sınırlar");
  lines.push("");
  lines.push("- Mobil profiller Chromium emülasyonudur; fiziksel cihaz, Safari veya gerçek GPU/ses doğrulaması değildir.");
  lines.push("- Görsel model olmadan çekirdek çalışır; explore modunda sağlayıcı arızası run'ı `partial` yapabilir, tarayıcı kanıtları korunur.");
  lines.push("- Model/policy yalnız izinli deklaratif eylemleri isteyebilir; sayfa içi metinler güvenilmeyen veri olarak işlenir.");
  lines.push("- Her bulgu, bu run'a ait geçerli bir kanıt referansı gerektirir; kanıtsız iddialar `hypothesis` sınıfına düşürülür.");
  lines.push(`- Bütçe sınırları: wall ${preset.maxWallMs} ms, actions ${preset.maxActions}, model calls ${preset.maxModelCalls}, artifact ${preset.maxArtifactBytes} B, idle ${preset.maxIdleMs} ms.`);
  lines.push("");
  return lines.join("\n");
}
