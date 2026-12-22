import type { Action } from "../contracts/action.js";
import type { Observation, Postcondition, PostconditionResult } from "../contracts/observation.js";
import type { Profile } from "../contracts/manifest.js";
import type { TelemetryEvent, PerfSamplePayload } from "./chromium/telemetry.js";

export interface ObserveOptions {
  /** Save full-resolution PNG even if the frame is perceptually duplicate. */
  critical?: boolean;
}

export interface BrowserDriver {
  readonly profile: Profile;
  start(): Promise<void>;
  observe(options?: ObserveOptions): Promise<Observation>;
  perform(action: Action, before: Observation, signal?: AbortSignal): Promise<void>;
  checkPostcondition(
    pc: Postcondition,
    before: Observation,
    after: Observation,
  ): Promise<PostconditionResult>;
  samplePerf(): Promise<PerfSamplePayload | null>;
  drainTelemetry(): TelemetryEvent[];
  releaseInputs(): Promise<void>;
  close(): Promise<void>;
  getStats?(): { screenshotsSaved: number; screenshotsDropped: number; artifactBytes: number };
}

export class UnsafeNavigationError extends Error {
  readonly code = "forbidden";
  constructor(url: string) {
    super(`Unsafe navigation blocked: ${url}`);
    this.name = "UnsafeNavigationError";
  }
}

export class TargetUnreachableError extends Error {
  readonly code = "target_unreachable";
  constructor(message: string) {
    super(message);
    this.name = "TargetUnreachableError";
  }
}
