export interface BudgetConfig {
  maxWallMs: number;
  maxActions: number;
  maxModelCalls: number;
  maxArtifactBytes: number;
  maxIdleMs: number;
}

export interface BudgetSnapshot {
  elapsedWallMs: number;
  actionsCount: number;
  modelCallsCount: number;
  decisionCount: number;
  attemptCount: number;
  artifactBytes: number;
  idleMs: number;
}

export type BudgetStopReason = "time_limit" | "budget_limit";

export type BudgetCheck =
  | { ok: true }
  | { ok: false; reason: BudgetStopReason; detail: string };

export interface BudgetTrackerOptions {
  now?: () => number;
}

/**
 * Monotonic budget tracker: wall clock, actions, model calls, artifact bytes
 * and idle time. Uses an injected monotonic clock (default performance.now).
 */
export class BudgetTracker {
  private readonly now: () => number;
  private readonly startedAt: number;
  private lastActivityAt: number;
  private actionsCount = 0;
  private modelCallsCount = 0;
  private decisionCount = 0;
  private attemptCount = 0;
  private artifactBytes = 0;

  constructor(
    private readonly config: BudgetConfig,
    options: BudgetTrackerOptions = {},
  ) {
    this.now = options.now ?? (() => performance.now());
    this.startedAt = this.now();
    this.lastActivityAt = this.startedAt;
  }

  touch(): void {
    this.lastActivityAt = this.now();
  }

  recordAction(): void {
    this.actionsCount++;
    this.touch();
  }

  /** Legacy helper: one model call = one decision and one attempt. */
  recordModelCall(count = 1): void {
    this.modelCallsCount += count;
    this.decisionCount += count;
    this.attemptCount += count;
    this.touch();
  }

  /** Records one model decision (plan/done response), independent of HTTP retries. */
  recordDecision(count = 1): void {
    this.decisionCount += count;
    this.modelCallsCount = this.decisionCount;
    this.touch();
  }

  /** Records one real HTTP attempt (including 429/5xx retries). */
  recordAttempt(count = 1): void {
    this.attemptCount += count;
    this.touch();
  }

  /**
   * Checks the global budget and records one HTTP attempt atomically. Providers
   * call this BEFORE every fetch so retries cannot exceed maxModelCalls.
   */
  tryConsumeModelAttempt(): BudgetCheck {
    const check = this.checkModelBudget();
    if (!check.ok) return check;
    this.recordAttempt();
    return { ok: true };
  }

  /** Checks only the wall-time and model-call budgets before an HTTP attempt. */
  checkModelBudget(): BudgetCheck {
    const elapsed = this.elapsedWallMs();
    if (elapsed >= this.config.maxWallMs) {
      return {
        ok: false,
        reason: "time_limit",
        detail: `wall time ${elapsed}ms >= maxWallMs ${this.config.maxWallMs}ms`,
      };
    }
    const usedModel = Math.max(this.decisionCount, this.attemptCount);
    if (this.config.maxModelCalls > 0 && usedModel >= this.config.maxModelCalls) {
      return {
        ok: false,
        reason: "budget_limit",
        detail: `model calls (decisions=${this.decisionCount}, attempts=${this.attemptCount}) >= maxModelCalls ${this.config.maxModelCalls}`,
      };
    }
    return { ok: true };
  }

  recordArtifactBytes(bytes: number): void {
    if (bytes > 0) this.artifactBytes += bytes;
    this.touch();
  }

  elapsedWallMs(): number {
    return Math.max(0, Math.round(this.now() - this.startedAt));
  }

  idleMs(): number {
    return Math.max(0, Math.round(this.now() - this.lastActivityAt));
  }

  snapshot(): BudgetSnapshot {
    return {
      elapsedWallMs: this.elapsedWallMs(),
      actionsCount: this.actionsCount,
      modelCallsCount: this.modelCallsCount,
      decisionCount: this.decisionCount,
      attemptCount: this.attemptCount,
      artifactBytes: this.artifactBytes,
      idleMs: this.idleMs(),
    };
  }

  get counts(): {
    actionsCount: number;
    modelCallsCount: number;
    decisionCount: number;
    attemptCount: number;
    artifactBytes: number;
  } {
    return {
      actionsCount: this.actionsCount,
      modelCallsCount: this.modelCallsCount,
      decisionCount: this.decisionCount,
      attemptCount: this.attemptCount,
      artifactBytes: this.artifactBytes,
    };
  }

  remainingActions(): number {
    return Math.max(0, this.config.maxActions - this.actionsCount);
  }

  remainingModelCalls(): number {
    return Math.max(0, this.config.maxModelCalls - Math.max(this.decisionCount, this.attemptCount));
  }

  check(): BudgetCheck {
    const elapsed = this.elapsedWallMs();
    if (elapsed >= this.config.maxWallMs) {
      return {
        ok: false,
        reason: "time_limit",
        detail: `wall time ${elapsed}ms >= maxWallMs ${this.config.maxWallMs}ms`,
      };
    }
    if (this.actionsCount >= this.config.maxActions) {
      return {
        ok: false,
        reason: "budget_limit",
        detail: `actions ${this.actionsCount} >= maxActions ${this.config.maxActions}`,
      };
    }
    const usedModel = Math.max(this.decisionCount, this.attemptCount);
    if (this.config.maxModelCalls > 0 && usedModel >= this.config.maxModelCalls) {
      return {
        ok: false,
        reason: "budget_limit",
        detail: `model calls (decisions=${this.decisionCount}, attempts=${this.attemptCount}) >= maxModelCalls ${this.config.maxModelCalls}`,
      };
    }
    if (this.artifactBytes >= this.config.maxArtifactBytes) {
      return {
        ok: false,
        reason: "budget_limit",
        detail: `artifact bytes ${this.artifactBytes} >= maxArtifactBytes ${this.config.maxArtifactBytes}`,
      };
    }
    if (this.idleMs() >= this.config.maxIdleMs) {
      return {
        ok: false,
        reason: "budget_limit",
        detail: `idle ${this.idleMs()}ms >= maxIdleMs ${this.config.maxIdleMs}ms`,
      };
    }
    return { ok: true };
  }
}
