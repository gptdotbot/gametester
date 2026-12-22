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

  recordModelCall(count = 1): void {
    this.modelCallsCount += count;
    this.touch();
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
      artifactBytes: this.artifactBytes,
      idleMs: this.idleMs(),
    };
  }

  get counts(): { actionsCount: number; modelCallsCount: number; artifactBytes: number } {
    return {
      actionsCount: this.actionsCount,
      modelCallsCount: this.modelCallsCount,
      artifactBytes: this.artifactBytes,
    };
  }

  remainingActions(): number {
    return Math.max(0, this.config.maxActions - this.actionsCount);
  }

  remainingModelCalls(): number {
    return Math.max(0, this.config.maxModelCalls - this.modelCallsCount);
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
    if (this.config.maxModelCalls > 0 && this.modelCallsCount >= this.config.maxModelCalls) {
      return {
        ok: false,
        reason: "budget_limit",
        detail: `model calls ${this.modelCallsCount} >= maxModelCalls ${this.config.maxModelCalls}`,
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
