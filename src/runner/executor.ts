import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  ActionSchema,
  actionSignature,
  StaleObservationError,
  withObservationId,
  type ActionSpec,
} from "../contracts/action.js";
import type {
  Confidence,
  Finding,
  FindingCategory,
  FindingClass,
  Severity,
} from "../contracts/finding.js";
import {
  BUILTIN_PRESETS,
  BUILTIN_PROFILES,
  type Manifest,
  type Preset,
  type Profile,
  type Scenario,
} from "../contracts/manifest.js";
import type { Observation, Postcondition } from "../contracts/observation.js";
import type { Run, RunState, StopReason, Verdict } from "../contracts/run.js";
import { isTerminalState } from "../contracts/run.js";
import { ChromiumDriver } from "../drivers/chromium/chromium-driver.js";
import { hammingDistance } from "../evidence/screenshots.js";
import { TimelineRecorder, type FinalizedTimeline } from "../evidence/recorder.js";
import {
  UnsafeNavigationError,
  TargetUnreachableError,
  type BrowserDriver,
} from "../drivers/driver.js";
import type { PerfSamplePayload } from "../drivers/chromium/telemetry.js";
import { ExplorePolicy } from "../policies/explore-policy.js";
import type { PlayPolicy, PolicyContext, PolicyDecision, PolicyMemory } from "../policies/policy.js";
import { emptyMemory } from "../policies/policy.js";
import { FakeProvider } from "../policies/providers/fake-provider.js";
import { OpenAICompatProvider } from "../policies/providers/openai-compat.js";
import { ProviderError, type ModelProvider } from "../policies/providers/provider.js";
import { ReplayPolicy, SmokePolicy, resolveScenarioSteps } from "../policies/replay-policy.js";
import { renderReport, type PerfSummary, type ReportMetrics } from "../report/markdown.js";
import { validateFindings } from "../report/validator.js";
import { TOOL_VERSION, sha256Buffer, writeFileAtomic, writeRunExports } from "../report/exporter.js";
import { resolveTarget, type ResolvedTarget } from "../target/resolver.js";
import { safeJoin } from "../security/paths.js";
import { redactUrl } from "../security/redaction.js";
import { isActionAllowedByScenario } from "../security/policy.js";
import { BudgetTracker, type BudgetStopReason } from "./budget.js";
import type { ArtifactKind, ArtifactRecord, RunStore } from "./store.js";
import { assertRunInvariant } from "./state-machine.js";

export interface ExecuteRunInput {
  runId: string;
  store: RunStore;
  dataDir: string;
  manifest: Manifest;
  manifestBaseDir: string;
  workerOwner: string;
  leaseGeneration: number;
  leaseTtlMs?: number;
  headless?: boolean;
  cancelPollMs?: number;
}

export interface ExecuteRunResult {
  run: Run;
  findings: Finding[];
}

function newFindingId(): string {
  return `fnd_${crypto.randomBytes(8).toString("hex")}`;
}

function isAbortError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    (err as { name: unknown }).name === "AbortError"
  );
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(",")}}`;
}

function postconditionSignature(pc: Postcondition): string {
  return stableStringify(pc);
}

function screenFromProbe(probe: unknown): string | null {
  if (probe === null || typeof probe !== "object") return null;
  const screen = (probe as Record<string, unknown>)["screen"];
  return typeof screen === "string" ? screen : null;
}

function visualIssuesFromProbe(probe: unknown): Array<{ title: string; description?: string; severity?: string }> {
  if (probe === null || typeof probe !== "object") return [];
  const issues = (probe as Record<string, unknown>)["visualIssues"];
  if (!Array.isArray(issues)) return [];
  const out: Array<{ title: string; description?: string; severity?: string }> = [];
  for (const item of issues.slice(0, 10)) {
    if (item && typeof item === "object" && "title" in item && typeof item.title === "string") {
      const rec = item as { title: string; description?: unknown; severity?: unknown };
      out.push({
        title: rec.title.slice(0, 160),
        description: typeof rec.description === "string" ? rec.description.slice(0, 600) : undefined,
        severity: typeof rec.severity === "string" ? rec.severity : undefined,
      });
    }
  }
  return out;
}

function buildProvider(manifest: Manifest): ModelProvider {
  const cfg = manifest.model ?? { provider: "fake" as const };
  if (cfg.provider === "fake") return new FakeProvider();
  if (!cfg.baseUrl || !cfg.model) {
    throw new Error("model.provider=openai-compat requires model.baseUrl and model.model");
  }
  return new OpenAICompatProvider({
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    apiKey: cfg.apiKeyEnv ? process.env[cfg.apiKeyEnv] : undefined,
    allowExternalModel: cfg.allowExternalModel,
    timeoutMs: cfg.timeoutMs,
    maxRetries: cfg.maxRetries,
    maxRetryDelayMs: cfg.maxRetryDelayMs,
  });
}

function buildPolicy(scenario: Scenario, manifest: Manifest, baseDir: string): PlayPolicy {
  if (scenario.mode === "explore") {
    return new ExplorePolicy({ provider: buildProvider(manifest) });
  }
  const steps = resolveScenarioSteps(scenario, baseDir);
  if (scenario.mode === "smoke") return new SmokePolicy(steps);
  return new ReplayPolicy(steps);
}

function postconditionFinding(
  runId: string,
  scenario: Scenario,
  pc: Postcondition,
  detail: string,
  spec: ActionSpec,
  evidenceIds: string[],
): Finding {
  const category: FindingCategory =
    pc.type === "noHorizontalOverflow" || pc.type === "selectorVisible" ? "ux" : "technical";
  const title =
    pc.type === "noHorizontalOverflow"
      ? `UI taşması: ${pc.selector}`
      : pc.type === "selectorVisible"
        ? `Beklenen öğe görünür değil: ${pc.selector}`
        : pc.type === "probe"
          ? `Beklenen durum sağlanmadı: probe.${pc.path}`
          : `Postcondition başarısız: ${pc.type}`;
  return {
    findingId: newFindingId(),
    runId,
    class: "observed_once",
    severity: "P1",
    confidence: "medium",
    category,
    title,
    description: `${detail}. Aksiyon: ${JSON.stringify(spec)}.`,
    evidenceIds,
    reproduction: `scenario=${scenario.id}; action=${JSON.stringify(spec)}; postcondition=${JSON.stringify(pc)}`,
    validationNote: null,
    createdAt: new Date().toISOString(),
  };
}

function summarizePerf(samples: PerfSamplePayload[]): PerfSummary | null {
  if (samples.length === 0) return null;
  const last = samples[samples.length - 1]!;
  let longTasks = 0;
  let webglContextLost = 0;
  let jsHeapBytesMax: number | null = null;
  for (const s of samples) {
    longTasks = Math.max(longTasks, s.longTasks);
    webglContextLost = Math.max(webglContextLost, s.webglContextLost);
    if (s.jsHeapBytes !== null) {
      jsHeapBytesMax = jsHeapBytesMax === null ? s.jsHeapBytes : Math.max(jsHeapBytesMax, s.jsHeapBytes);
    }
  }
  return {
    samples: samples.length,
    rafP50Ms: last.rafP50Ms,
    rafP95Ms: last.rafP95Ms,
    rafP99Ms: last.rafP99Ms,
    longTasks,
    webglContextLost,
    jsHeapBytesMax,
  };
}

export async function executeRun(input: ExecuteRunInput): Promise<ExecuteRunResult> {
  const { runId, store, dataDir, manifest, manifestBaseDir, workerOwner, leaseGeneration } = input;
  const leaseTtlMs = input.leaseTtlMs ?? 5000;
  const cancelPollMs = input.cancelPollMs ?? 150;
  const fence = { owner: workerOwner, generation: leaseGeneration };

  const run = store.requireRun(runId);
  const scenario = manifest.scenarios.find((s) => s.id === run.scenarioId);
  const target = manifest.targets.find((t) => t.id === run.targetId);
  const profile = [...BUILTIN_PROFILES, ...manifest.profiles].find((p) => p.id === run.profileId);
  const preset = [...BUILTIN_PRESETS, ...manifest.presets].find((p) => p.id === run.presetId);
  if (!scenario || !target || !profile || !preset) {
    throw new Error("Run references missing scenario/target/profile/preset in manifest");
  }

  const runDir = path.join(dataDir, "runs", runId);
  fs.mkdirSync(runDir, { recursive: true });

  const nowIso = new Date().toISOString();
  if (run.state === "queued") {
    store.updateRun(
      runId,
      { state: "preparing", leaseOwner: workerOwner, leaseGeneration, startedAt: nowIso },
      fence,
    );
  }
  store.updateRun(
    runId,
    {
      state: "running",
      leaseOwner: workerOwner,
      leaseGeneration,
      startedAt: run.startedAt ?? nowIso,
    },
    fence,
  );

  const budget = new BudgetTracker({
    maxWallMs: preset.maxWallMs,
    maxActions: preset.maxActions,
    maxModelCalls: preset.maxModelCalls,
    maxArtifactBytes: preset.maxArtifactBytes,
    maxIdleMs: preset.maxIdleMs,
  });
  const timeline = new TimelineRecorder(runId, runDir);
  const memory: PolicyMemory = emptyMemory(scenario.goal ?? `${scenario.mode} playtest of ${scenario.id}`);
  const findings: Finding[] = [];
  const pendingFailures: Array<{ finding: Finding; signature: string; resolved: boolean }> = [];
  const seenVisualIssues = new Set<string>();
  const observationIds = new Set<string>();
  const artifactIds = new Set<string>();
  const artifactsByRel = new Map<string, ArtifactRecord>();
  const perfSamples: PerfSamplePayload[] = [];
  const telemetryCounts = {
    consoleEvents: 0,
    consoleErrors: 0,
    pageErrors: 0,
    networkNon2xx: 0,
    networkFailed: 0,
    networkBlockedByPolicy: 0,
  };
  const modelTokens = {
    prompt: 0,
    completion: 0,
    costUsd: null as number | null,
    anyCost: false,
  };
  let observationsCount = 0;
  let actionSeq = 0;
  let postconditionChecks = 0;
  let postconditionFailures = 0;
  let providerName: string | null = null;

  const abortController = new AbortController();
  let leaseLost = false;
  const heartbeat = setInterval(() => {
    try {
      if (store.isCancelRequested(runId)) {
        abortController.abort();
        return;
      }
      const ok = store.renewLease(runId, workerOwner, leaseGeneration, leaseTtlMs);
      if (!ok) {
        leaseLost = true;
        abortController.abort();
      }
    } catch {
      /* transient db error; next tick retries */
    }
  }, Math.max(50, Math.min(cancelPollMs * 2, Math.floor(leaseTtlMs / 3))));
  heartbeat.unref?.();

  const cancelPoll = setInterval(() => {
    try {
      if (store.isCancelRequested(runId)) abortController.abort();
    } catch {
      /* ignore */
    }
  }, cancelPollMs);
  cancelPoll.unref?.();

  let driver: ChromiumDriver | null = null;
  let resolvedTarget: ResolvedTarget | null = null;
  let policy: PlayPolicy | null = null;
  let policyError: string | null = null;
  let targetUnreachable: string | null = null;
  let providerFailure: string | null = null;
  let fatalActionError: string | null = null;
  let unsafeNavigation: string | null = null;
  let cancelHit = false;
  let stuckHit = false;
  let budgetStop: BudgetStopReason | null = null;
  let stopReason: StopReason = "goal_completed";
  let finalRun: Run | null = null;
  let validatedFindings: Finding[] = [];
  let finalMetrics: ReportMetrics | null = null;
  let currentObs: Observation | null = null;
  let targetTypeForReport: string = target.type;
  let targetUrlForReport: string =
    target.type === "static-dir" ? `static-dir:${target.dir}` : redactUrl(target.url);
  let buildDigest: string | null = null;

  const registerFile = (relPath: string, kind: ArtifactKind, mime: string): ArtifactRecord => {
    const existing = artifactsByRel.get(relPath);
    if (existing) return existing;
    const abs = safeJoin(runDir, relPath);
    const buf = fs.readFileSync(abs);
    const rec = store.addArtifact(
      {
        runId,
        kind,
        relPath,
        mime,
        bytes: buf.byteLength,
        sha256: sha256Buffer(buf),
      },
      fence,
    );
    artifactIds.add(rec.artifactId);
    artifactsByRel.set(relPath, rec);
    budget.recordArtifactBytes(buf.byteLength);
    return rec;
  };

  const drainTelemetry = (): void => {
    if (!driver) return;
    for (const ev of driver.drainTelemetry()) {
      timeline.append(ev);
      switch (ev.type) {
        case "console.event":
          telemetryCounts.consoleEvents++;
          if (ev.level === "error") telemetryCounts.consoleErrors++;
          break;
        case "page.error":
          telemetryCounts.pageErrors++;
          break;
        case "network.non2xx":
          telemetryCounts.networkNon2xx++;
          break;
        case "network.failed":
          telemetryCounts.networkFailed++;
          break;
        case "network.blocked_by_policy":
          telemetryCounts.networkBlockedByPolicy++;
          break;
        case "perf.sample":
          break;
      }
    }
  };

  const recordObservation = (obs: Observation): void => {
    observationIds.add(obs.observationId);
    observationsCount++;
    let thumbArt: ArtifactRecord | null = null;
    if (obs.screenshotRelPath) {
      thumbArt = registerFile(obs.screenshotRelPath, "thumbnail", "image/jpeg");
    }
    if (obs.fullPngRelPath) {
      registerFile(obs.fullPngRelPath, "issue_png", "image/png");
    }
    timeline.append({
      type: "observation.captured",
      observationId: obs.observationId,
      artifactId: thumbArt?.artifactId ?? null,
      viewportCss: obs.viewportCss,
      imagePixels: obs.imagePixels,
      visualHash: obs.visualHash,
      duplicateOfPrevious: obs.screenshotRelPath === null,
    });
    for (const issue of visualIssuesFromProbe(obs.probe)) {
      if (seenVisualIssues.has(issue.title)) continue;
      seenVisualIssues.add(issue.title);
      const sev: Severity =
        issue.severity === "P0" || issue.severity === "P1" || issue.severity === "P2" || issue.severity === "P3"
          ? issue.severity
          : "P2";
      findings.push({
        findingId: newFindingId(),
        runId,
        class: "UX_review",
        severity: sev,
        confidence: "medium",
        category: "ux",
        title: issue.title,
        description: issue.description ?? "Görsel inceleme gerektiren oyun içi görsel sorun.",
        evidenceIds: [obs.observationId],
        reproduction: `scenario=${scenario.id}; observation=${obs.observationId}`,
        validationNote: "Otomatik görsel inceleme adayı (UX_review); mantık hatası olarak sınıflandırılmadı.",
        createdAt: new Date().toISOString(),
      });
    }
  };

  const sampleAndRecordPerf = async (): Promise<void> => {
    if (!driver) return;
    const sample = await driver.samplePerf();
    if (!sample) return;
    perfSamples.push(sample);
    timeline.append(sample);
  };

  const execute = async (): Promise<void> => {
    try {
      resolvedTarget = await resolveTarget(target, { baseDir: manifestBaseDir });
    } catch (err) {
      targetUnreachable = err instanceof Error ? err.message : String(err);
      stopReason = "target_unreachable";
      return;
    }
    targetTypeForReport = resolvedTarget.type;
    targetUrlForReport = redactUrl(resolvedTarget.url);
    buildDigest = resolvedTarget.buildManifest?.digest ?? null;

    try {
      policy = buildPolicy(scenario, manifest, manifestBaseDir);
      providerName = policy.name === "explore" ? (manifest.model?.provider ?? "fake") : null;
    } catch (err) {
      policyError = err instanceof Error ? err.message : String(err);
      stopReason = "harness_error";
      return;
    }

    driver = new ChromiumDriver({
      runId,
      profile,
      target: resolvedTarget,
      runDir,
      quotaBytes: preset.maxArtifactBytes,
      perfSampling: preset.perfSampling,
      perfSampleIntervalMs: preset.perfSampleIntervalMs,
      headless: input.headless ?? true,
      allowReload: scenario.allowReload,
    });

    try {
      await driver.start();
    } catch (err) {
      if (err instanceof TargetUnreachableError) {
        targetUnreachable = err.message;
        stopReason = "target_unreachable";
        await driver.close().catch(() => {});
        driver = null;
        return;
      }
      throw err;
    }

    timeline.append({
      type: "run.started",
      mode: scenario.mode,
      profileId: profile.id,
      targetId: target.id,
      scenarioId: scenario.id,
      presetId: preset.id,
    });

    currentObs = await driver.observe();
    recordObservation(currentObs);
    memory.currentScreen = screenFromProbe(currentObs.probe) ?? currentObs.title;
    memory.knownControls = currentObs.interactiveCount > 0 ? ["interactive elements present"] : [];
    drainTelemetry();
    await sampleAndRecordPerf();

    outer: while (true) {
      if (abortController.signal.aborted || store.isCancelRequested(runId)) {
        cancelHit = true;
        stopReason = leaseLost ? "worker_lost" : "user_cancel";
        break;
      }
      const check = budget.check();
      if (!check.ok) {
        budgetStop = check.reason;
        stopReason = check.reason;
        break;
      }
      if (!policy || !currentObs) break;

      const ctx: PolicyContext = {
        runId,
        runDir,
        scenario,
        goal: scenario.goal ?? memory.goal,
        allowReload: scenario.allowReload,
        observation: currentObs,
        memory,
        stepIndex: memory.stepIndex,
        remainingActions: budget.remainingActions(),
        maxActions: preset.maxActions,
      };

      let decision: PolicyDecision;
      try {
        decision = await policy.decide(ctx, abortController.signal);
      } catch (err) {
        if (isAbortError(err) || abortController.signal.aborted) {
          cancelHit = true;
          stopReason = leaseLost ? "worker_lost" : "user_cancel";
          break;
        }
        if (err instanceof ProviderError) {
          providerFailure = `${err.code}${err.status ? ` (HTTP ${err.status})` : ""}: ${err.message}`;
          stopReason = "harness_error";
          break;
        }
        throw err;
      }

      const modelCalls = decision.modelUsage?.modelCalls ?? (scenario.mode === "explore" ? 1 : 0);
      if (modelCalls > 0) {
        budget.recordModelCall(modelCalls);
        const u = decision.modelUsage;
        if (u?.promptTokens) modelTokens.prompt += u.promptTokens;
        if (u?.completionTokens) modelTokens.completion += u.completionTokens;
        if (typeof u?.costUsd === "number") {
          modelTokens.anyCost = true;
          modelTokens.costUsd = (modelTokens.costUsd ?? 0) + u.costUsd;
        }
      }

      if (decision.done) {
        if (decision.stuck) {
          stuckHit = true;
          stopReason = "stuck_limit";
        } else {
          stopReason = "goal_completed";
        }
        break;
      }
      if (decision.plan.length === 0) {
        stopReason = "goal_completed";
        break;
      }

      for (const planned of decision.plan) {
        if (abortController.signal.aborted || store.isCancelRequested(runId)) {
          cancelHit = true;
          stopReason = leaseLost ? "worker_lost" : "user_cancel";
          break outer;
        }
        const bcheck = budget.check();
        if (!bcheck.ok) {
          budgetStop = bcheck.reason;
          stopReason = bcheck.reason;
          break outer;
        }
        const allowed = isActionAllowedByScenario(planned.spec, scenario.allowReload);
        if (!allowed.allowed) {
          memory.lastSteps.push(`rejected:${allowed.reason}`);
          if (memory.lastSteps.length > 5) memory.lastSteps.shift();
          continue;
        }

        const beforeObs = currentObs;
        const action = ActionSchema.parse(withObservationId(planned.spec, beforeObs.observationId));
        const actionId = `act_${String(actionSeq++).padStart(4, "0")}`;
        timeline.append({
          type: "action.intent",
          actionId,
          input: planned.spec,
          policySource: policy.name,
          description: planned.description,
        });

        let dispatched = false;
        let actionError: string | null = null;
        let stale = false;
        try {
          await driver.perform(action, beforeObs, abortController.signal);
          dispatched = true;
        } catch (err) {
          if (isAbortError(err) || abortController.signal.aborted) {
            cancelHit = true;
            stopReason = leaseLost ? "worker_lost" : "user_cancel";
            timeline.append({
              type: "action.result",
              actionId,
              dispatched: false,
              observationBefore: beforeObs.observationId,
              observationAfter: null,
              error: "aborted",
            });
            break outer;
          }
          if (err instanceof UnsafeNavigationError) {
            unsafeNavigation = err.message;
            stopReason = "unsafe_navigation";
            timeline.append({
              type: "action.result",
              actionId,
              dispatched: false,
              observationBefore: beforeObs.observationId,
              observationAfter: null,
              error: err.message,
            });
            break outer;
          }
          if (err instanceof StaleObservationError) {
            stale = true;
            actionError = err.message;
          } else {
            actionError = err instanceof Error ? err.message : String(err);
            fatalActionError = actionError;
            stopReason = "harness_error";
          }
        }

        let afterObs: Observation | null = null;
        let pcResult: { ok: boolean; detail: string } | null = null;

        if (dispatched) {
          afterObs = await driver.observe({ critical: planned.screenshot === true });
          recordObservation(afterObs);
          if (planned.postcondition) {
            const pc = planned.postcondition;
            pcResult = await driver.checkPostcondition(pc, beforeObs, afterObs);
            postconditionChecks++;
            const sig = postconditionSignature(pc);
            if (pcResult.ok) {
              for (const pf of pendingFailures) {
                if (pf.signature === sig) pf.resolved = true;
              }
            } else {
              postconditionFailures++;
              const criticalObs = await driver.observe({ critical: true });
              recordObservation(criticalObs);
              afterObs = criticalObs;
              const finding = postconditionFinding(
                runId,
                scenario,
                pc,
                pcResult.detail,
                planned.spec,
                [beforeObs.observationId, criticalObs.observationId],
              );
              findings.push(finding);
              pendingFailures.push({ finding, signature: sig, resolved: false });
            }
          }
        }

        timeline.append({
          type: "action.result",
          actionId,
          dispatched,
          observationBefore: beforeObs.observationId,
          observationAfter: afterObs?.observationId ?? null,
          postcondition: pcResult ? { ok: pcResult.ok, detail: pcResult.detail } : null,
          error: actionError,
        });

        if (dispatched && afterObs) {
          budget.recordAction();
          const desc = planned.description ?? planned.spec.kind;
          memory.lastSteps.push(desc);
          if (memory.lastSteps.length > 5) memory.lastSteps.shift();
          memory.lastActionSignature = actionSignature(planned.spec);
          memory.stepIndex++;
          memory.currentScreen = screenFromProbe(afterObs.probe) ?? afterObs.title;
          const visualChanged =
            beforeObs.visualHash && afterObs.visualHash
              ? hammingDistance(beforeObs.visualHash, afterObs.visualHash) > 3
              : true;
          policy.onActionResult?.(
            {
              actionSignature: actionSignature(planned.spec),
              description: desc,
              dispatched,
              postconditionOk: pcResult ? pcResult.ok : null,
              postconditionDetail: pcResult?.detail ?? null,
              observationBefore: beforeObs.observationId,
              observationAfter: afterObs.observationId,
              visualChanged,
            },
            ctx,
          );
          currentObs = afterObs;
          drainTelemetry();
          await sampleAndRecordPerf();
          const snap = budget.snapshot();
          timeline.append({
            type: "run.checkpoint",
            elapsedWallMs: snap.elapsedWallMs,
            actionsCount: snap.actionsCount,
            modelCallsCount: snap.modelCallsCount,
            artifactBytes: snap.artifactBytes,
          });
          store.updateRun(
            runId,
            {
              lastCheckpointSeq: timeline.lastSeq,
              elapsedWallMs: snap.elapsedWallMs,
              actionsCount: snap.actionsCount,
              modelCallsCount: snap.modelCallsCount,
            },
            fence,
          );
          if (fatalActionError) break outer;
        } else {
          if (stale || !dispatched) {
            const fresh = await driver.observe();
            recordObservation(fresh);
            currentObs = fresh;
          }
          if (fatalActionError) break outer;
        }
      }
    }
  };

  const snap = {
    driver: (): ChromiumDriver | null => driver,
    resolvedTarget: (): ResolvedTarget | null => resolvedTarget,
    currentObs: (): Observation | null => currentObs,
    targetUnreachable: (): string | null => targetUnreachable,
    providerFailure: (): string | null => providerFailure,
    policyError: (): string | null => policyError,
    fatalActionError: (): string | null => fatalActionError,
    unsafeNavigation: (): string | null => unsafeNavigation,
    cancelHit: (): boolean => cancelHit,
    stuckHit: (): boolean => stuckHit,
    budgetStop: (): BudgetStopReason | null => budgetStop,
    stopReason: (): StopReason => stopReason,
  };

  let thrown: unknown = null;
  try {
    await execute();
  } catch (err) {
    thrown = err;
  }

  try {
    const execObs = snap.currentObs();
    const finalDriver = snap.driver();
    let finalStopReason: StopReason = snap.stopReason();
    drainTelemetry();
    if (finalDriver) await sampleAndRecordPerf().catch(() => {});

    if (snap.stuckHit() && execObs) {
      findings.push({
        findingId: newFindingId(),
        runId,
        class: "hypothesis",
        severity: "P3",
        confidence: "low",
        category: "hypothesis",
        title: "Keşif sırasında durma (stuck) algılandı",
        description: "Görsel değişim/aksiyon döngüsü tespit edildi; kurtarma denemeleri tükendi. Oyun hatası olarak etiketlenmedi.",
        evidenceIds: [execObs.observationId],
        reproduction: `scenario=${scenario.id}`,
        validationNote: null,
        createdAt: new Date().toISOString(),
      });
    }
    if (snap.providerFailure() && execObs) {
      findings.push({
        findingId: newFindingId(),
        runId,
        class: "environment_limited",
        severity: "P2",
        confidence: "high",
        category: "environment",
        title: "Model sağlayıcı hatası",
        description: `Görsel model çağrısı başarısız oldu; run partial kapatıldı, tarayıcı kanıtları korundu. (${snap.providerFailure() ?? ""})`,
        evidenceIds: [execObs.observationId],
        reproduction: `scenario=${scenario.id}`,
        validationNote: null,
        createdAt: new Date().toISOString(),
      });
    }
    if (snap.policyError() && execObs) {
      findings.push({
        findingId: newFindingId(),
        runId,
        class: "harness_error",
        severity: "P2",
        confidence: "high",
        category: "environment",
        title: "Policy yapılandırma hatası",
        description: snap.policyError() ?? "",
        evidenceIds: [execObs.observationId],
        reproduction: `scenario=${scenario.id}`,
        validationNote: null,
        createdAt: new Date().toISOString(),
      });
    }
    if (snap.unsafeNavigation() && execObs) {
      findings.push({
        findingId: newFindingId(),
        runId,
        class: "harness_error",
        severity: "P1",
        confidence: "high",
        category: "environment",
        title: "Güvenli olmayan navigasyon engellendi",
        description: snap.unsafeNavigation() ?? "",
        evidenceIds: [execObs.observationId],
        reproduction: `scenario=${scenario.id}`,
        validationNote: null,
        createdAt: new Date().toISOString(),
      });
    }
    if (thrown && execObs) {
      findings.push({
        findingId: newFindingId(),
        runId,
        class: "harness_error",
        severity: "P1",
        confidence: "high",
        category: "environment",
        title: "Harness çalışma hatası",
        description: thrown instanceof Error ? thrown.message : String(thrown),
        evidenceIds: [execObs.observationId],
        reproduction: `scenario=${scenario.id}`,
        validationNote: null,
        createdAt: new Date().toISOString(),
      });
    }

    // Resolve transient vs persistent postcondition failures.
    for (const pf of pendingFailures) {
      if (!pf.resolved) {
        pf.finding.class = "confirmed";
        pf.finding.confidence = "high";
        pf.finding.validationNote = "Aynı postcondition sonraki adımlarda düzelmedi; kalıcı hata olarak doğrulandı.";
      } else {
        pf.finding.class = "observed_once";
        pf.finding.confidence = "medium";
        pf.finding.validationNote = "Geçici gözlem: aynı postcondition sonraki adımda sağlandı; kalıcı hata iddia edilmez.";
      }
    }

    let state: RunState;
    let verdict: Verdict;
    const hasConfirmed = findings.some((f) => f.class === "confirmed");
    const hasNonClean = findings.some(
      (f) => f.class === "observed_once" || f.class === "UX_review" || f.class === "environment_limited" || f.class === "harness_error",
    );
    if (snap.cancelHit()) {
      state = "cancelled";
      verdict = "partial";
      finalStopReason = leaseLost ? "worker_lost" : "user_cancel";
    } else if (snap.stuckHit()) {
      state = "blocked";
      verdict = "inconclusive";
      finalStopReason = "stuck_limit";
    } else if (snap.unsafeNavigation()) {
      state = "failed";
      verdict = "inconclusive";
      finalStopReason = "unsafe_navigation";
    } else if (snap.targetUnreachable()) {
      state = "failed";
      verdict = "inconclusive";
      finalStopReason = "target_unreachable";
    } else if (snap.providerFailure()) {
      state = "completed";
      verdict = "partial";
      finalStopReason = "harness_error";
    } else if (snap.policyError() || snap.fatalActionError() || thrown) {
      state = "failed";
      verdict = "inconclusive";
      finalStopReason = "harness_error";
    } else if (finalStopReason === "goal_completed") {
      state = "completed";
      verdict = hasConfirmed ? "failed" : hasNonClean ? "partial" : "passed";
    } else {
      // time_limit / budget_limit: never failed on their own.
      state = "completed";
      verdict = hasConfirmed ? "failed" : "partial";
      finalStopReason = snap.budgetStop() ?? "budget_limit";
    }

    const finishedAt = new Date().toISOString();
    const elapsedWallMs = budget.elapsedWallMs();
    const counts = budget.counts;
    const errorMessage =
      thrown instanceof Error
        ? thrown.message
        : snap.providerFailure() ??
          snap.policyError() ??
          snap.fatalActionError() ??
          snap.targetUnreachable() ??
          snap.unsafeNavigation() ??
          null;

    // Move to collecting before finalization artifacts.
    if (!isTerminalState(store.requireRun(runId).state)) {
      store.updateRun(
        runId,
        {
          state: "collecting",
          lastCheckpointSeq: timeline.lastSeq,
          elapsedWallMs,
          actionsCount: counts.actionsCount,
          modelCallsCount: counts.modelCallsCount,
          errorMessage,
        },
        fence,
      );
    }

    // Append run.stopped and finalize timeline.
    let finalizedTimeline: FinalizedTimeline | null = null;
    try {
      timeline.append({
        type: "run.stopped",
        state,
        verdict,
        stopReason: finalStopReason,
        detail: errorMessage ?? undefined,
      });
      finalizedTimeline = timeline.finalize();
      const timelineArt = store.addArtifact(
        {
          runId,
          kind: "timeline",
          relPath: finalizedTimeline.relPath,
          mime: "application/gzip",
          bytes: finalizedTimeline.bytes,
          sha256: finalizedTimeline.sha256,
        },
        fence,
      );
      artifactIds.add(timelineArt.artifactId);
      artifactsByRel.set(finalizedTimeline.relPath, timelineArt);
    } catch {
      timeline.close();
    }

    // Validate findings against run evidence universe.
    const timelineSeqs = new Set<number>();
    const eventCount = finalizedTimeline?.eventCount ?? timeline.eventCount;
    for (let i = 0; i < eventCount; i++) timelineSeqs.add(i);
    const validation = validateFindings(findings, {
      runId,
      observationIds,
      artifactIds,
      timelineSeqs,
    });
    validatedFindings = validation.findings;
    for (const f of validatedFindings) store.addFinding(f, fence);

    const stats = finalDriver?.getStats?.() ?? {
      screenshotsSaved: 0,
      screenshotsDropped: 0,
      artifactBytes: 0,
    };
    const findingsBySeverity: Record<Severity, number> = { P0: 0, P1: 0, P2: 0, P3: 0 };
    const findingsByClass: Record<string, number> = {};
    for (const f of validatedFindings) {
      findingsBySeverity[f.severity]++;
      findingsByClass[f.class] = (findingsByClass[f.class] ?? 0) + 1;
    }
    const currentRun = store.requireRun(runId);
    const metrics: ReportMetrics = {
      elapsedWallMs,
      actionsCount: counts.actionsCount,
      modelCallsCount: counts.modelCallsCount,
      artifactBytes: currentRun.artifactBytes,
      observations: observationsCount,
      consoleEvents: telemetryCounts.consoleEvents,
      consoleErrors: telemetryCounts.consoleErrors,
      pageErrors: telemetryCounts.pageErrors,
      networkNon2xx: telemetryCounts.networkNon2xx,
      networkFailed: telemetryCounts.networkFailed,
      networkBlockedByPolicy: telemetryCounts.networkBlockedByPolicy,
      screenshotsSaved: stats.screenshotsSaved,
      screenshotsDropped: stats.screenshotsDropped,
      postconditionChecks,
      postconditionFailures,
      findingsBySeverity,
      findingsByClass,
      perf: summarizePerf(perfSamples),
      modelProvider: providerName,
      modelTokens:
        modelTokens.prompt > 0 || modelTokens.completion > 0 || modelTokens.anyCost
          ? {
              prompt: modelTokens.prompt,
              completion: modelTokens.completion,
              costUsd: modelTokens.anyCost ? modelTokens.costUsd : null,
            }
          : null,
      budgetLimits: {
        maxWallMs: preset.maxWallMs,
        maxActions: preset.maxActions,
        maxModelCalls: preset.maxModelCalls,
        maxArtifactBytes: preset.maxArtifactBytes,
        maxIdleMs: preset.maxIdleMs,
      },
    };
    finalMetrics = metrics;

    assertRunInvariant({ state, verdict, stopReason: finalStopReason });
    const projectedRun: Run = {
      ...currentRun,
      state,
      verdict,
      stopReason: finalStopReason,
      finishedAt,
      elapsedWallMs,
      actionsCount: counts.actionsCount,
      modelCallsCount: counts.modelCallsCount,
      lastCheckpointSeq: timeline.lastSeq,
      errorMessage,
    };

    try {
      const exports = writeRunExports({
        run: projectedRun,
        manifest,
        scenario,
        profile,
        preset,
        findings: validatedFindings,
        metrics,
        buildDigest,
        targetType: targetTypeForReport,
        targetUrlRedacted: targetUrlForReport,
        runDir,
      });
      for (const file of exports.files) {
        const existing = artifactsByRel.get(file.relPath);
        if (existing) continue;
        const rec = store.addArtifact(
          {
            runId,
            kind: file.kind,
            relPath: file.relPath,
            mime: file.mime,
            bytes: file.bytes,
            sha256: file.sha256,
          },
          fence,
        );
        artifactIds.add(rec.artifactId);
        artifactsByRel.set(file.relPath, rec);
      }
    } catch (exportErr) {
      const msg = exportErr instanceof Error ? exportErr.message : String(exportErr);
      // Fall back to a minimal report so the run is still auditable.
      const fallback = renderReport({
        run: projectedRun,
        manifest,
        scenario,
        profile,
        preset,
        findings: validatedFindings,
        metrics,
        buildDigest,
        targetType: targetTypeForReport,
        targetUrlRedacted: targetUrlForReport,
        generatedAt: new Date().toISOString(),
        toolVersion: TOOL_VERSION,
      });
      writeFileAtomic(path.join(runDir, "report.md"), fallback);
      throw new Error(`Export failed: ${msg}`);
    }

    finalRun = store.updateRun(
      runId,
      {
        state,
        verdict,
        stopReason: finalStopReason,
        finishedAt,
        elapsedWallMs,
        actionsCount: counts.actionsCount,
        modelCallsCount: counts.modelCallsCount,
        lastCheckpointSeq: timeline.lastSeq,
        errorMessage,
      },
      fence,
    );
  } catch (err) {
    thrown = thrown ?? err;
    try {
      timeline.close();
    } catch {
      /* ignore */
    }
    try {
      const cur = store.requireRun(runId);
      if (!isTerminalState(cur.state)) {
        store.updateRun(
          runId,
          {
            state: "failed",
            verdict: "inconclusive",
            stopReason: "harness_error",
            finishedAt: new Date().toISOString(),
            elapsedWallMs: budget.elapsedWallMs(),
            actionsCount: budget.counts.actionsCount,
            modelCallsCount: budget.counts.modelCallsCount,
            lastCheckpointSeq: timeline.lastSeq,
            errorMessage: thrown instanceof Error ? thrown.message : String(thrown),
          },
          fence,
        );
      }
    } catch {
      /* best effort */
    }
  } finally {
    clearInterval(heartbeat);
    clearInterval(cancelPoll);
    const closingDriver = snap.driver();
    if (closingDriver) {
      await closingDriver.releaseInputs().catch(() => {});
      await closingDriver.close().catch(() => {});
    }
    const closingTarget = snap.resolvedTarget();
    if (closingTarget) await closingTarget.close().catch(() => {});
  }

  if (thrown && !finalRun) {
    const failedRun = store.requireRun(runId);
    if (!failedRun.finishedAt) {
      // ensure terminal fallback even if store update failed above
      try {
        store.updateRun(
          runId,
          {
            state: "failed",
            verdict: "inconclusive",
            stopReason: "harness_error",
            finishedAt: new Date().toISOString(),
            errorMessage: thrown instanceof Error ? thrown.message : String(thrown),
          },
          fence,
        );
      } catch {
        /* ignore */
      }
    }
    return { run: store.requireRun(runId), findings: validatedFindings };
  }
  const resultRun = finalRun ?? store.requireRun(runId);
  if (!finalMetrics) {
    // unreachable in normal flow; keep type usage explicit
    void finalMetrics;
  }
  return { run: resultRun, findings: validatedFindings };
}
