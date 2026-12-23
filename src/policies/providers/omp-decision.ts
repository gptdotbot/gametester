import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  ProviderError,
  type BoundedObservationContext,
  type ModelDecision,
  type ModelProvider,
} from "./provider.js";
import {
  buildDecisionSystemPrompt,
  buildDecisionUserText,
  parseModelOutput,
} from "./openai-compat.js";
import { killProcessTree, resolveOmpCommand } from "./omp-rpc.js";

export interface OmpDecisionOptions {
  language?: "tr" | "en";
  timeoutMs?: number;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  log?: (message: string) => void;
}

interface PendingRequest {
  resolve: (value: { content: unknown; usage?: Record<string, unknown> }) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  deltas: string;
  final: string;
}

function extractText(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const rec = message as Record<string, unknown>;
  if (rec.role !== undefined && rec.role !== "assistant") return "";
  const content = rec.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (!part || typeof part !== "object") return "";
      const p = part as Record<string, unknown>;
      return p.type === "text" && typeof p.text === "string" ? p.text : "";
    })
    .join("");
}

/**
 * OMP-backed decision provider. Keeps one persistent `omp --mode rpc` child
 * process per run and exchanges one JSONL request/response per observation.
 * It never launches a browser and never falls back to another model: the
 * worker still owns browser control, action validation, observation IDs,
 * budget and goal verification.
 */
export class OmpDecisionProvider implements ModelProvider {
  readonly name = "omp";
  readonly wantsImage = true;
  private child: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private buffer = "";
  private readonly pending = new Map<number, PendingRequest>();
  private disposed = false;

  constructor(private readonly options: OmpDecisionOptions = {}) {}

  private ensureProcess(): ChildProcessWithoutNullStreams {
    if (this.disposed) throw new ProviderError("OMP provider disposed", { code: "aborted" });
    if (this.child && this.child.exitCode === null) return this.child;
    const resolved = resolveOmpCommand("rpc");
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(resolved.command, resolved.args, {
        cwd: this.options.cwd,
        shell: resolved.shell,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, ...this.options.env },
        detached: process.platform !== "win32",
      });
    } catch (err) {
      throw new ProviderError(
        `Failed to launch OMP RPC process: ${err instanceof Error ? err.message : String(err)}`,
        { code: "omp_unavailable" },
      );
    }
    this.child = child;
    this.buffer = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => this.onData(chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      const text = chunk.trim();
      if (text) this.options.log?.(text);
    });
    child.on("error", (err) => {
      this.failAll(new ProviderError(`OMP RPC process error: ${err.message}`, { code: "omp_unavailable" }));
      this.child = null;
    });
    child.on("close", (code) => {
      this.failAll(new ProviderError(`OMP RPC process exited with code ${code}`, { code: "omp_exit" }));
      this.child = null;
    });
    return child;
  }

  private failAll(err: ProviderError): void {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(err);
    }
    this.pending.clear();
  }

  private onData(chunk: string): void {
    const lines = (this.buffer + chunk).split(/\r?\n/);
    this.buffer = lines.pop() ?? "";
    for (const line of lines) this.onLine(line);
  }

  private onLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let frame: unknown;
    try {
      frame = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!frame || typeof frame !== "object") return;
    const ev = frame as Record<string, unknown>;
    const id = typeof ev.id === "number" ? ev.id : this.pending.size === 1 ? [...this.pending.keys()][0]! : undefined;
    const pending = id !== undefined ? this.pending.get(id) : undefined;
    if (!pending) return;
    const type = typeof ev.type === "string" ? ev.type : "";
    if (type === "error" || ev.ok === false) {
      clearTimeout(pending.timer);
      this.pending.delete(id!);
      const message = typeof ev.message === "string" ? ev.message : typeof ev.error === "string" ? ev.error : "OMP RPC error";
      pending.reject(new ProviderError(message, { code: "provider_error" }));
      return;
    }
    if (type === "text_delta" || type === "text") {
      const delta = ev.delta ?? ev.text;
      if (typeof delta === "string") pending.deltas += delta;
      return;
    }
    if (type === "message_end" || type === "agent_end") {
      const text = extractText(ev.message) || pending.deltas;
      if (text) pending.final = text;
      if (type === "message_end") {
        clearTimeout(pending.timer);
        this.pending.delete(id!);
        pending.resolve({ content: pending.final, usage: ev.usage as Record<string, unknown> | undefined });
      }
      return;
    }
    if (ev.content !== undefined || ev.decision !== undefined || ev.result !== undefined || type === "result") {
      clearTimeout(pending.timer);
      this.pending.delete(id!);
      const content = ev.content ?? ev.decision ?? ev.result ?? pending.final ?? pending.deltas;
      pending.resolve({ content, usage: ev.usage as Record<string, unknown> | undefined });
    }
  }

  async decide(input: BoundedObservationContext, signal?: AbortSignal): Promise<ModelDecision> {
    if (signal?.aborted) throw new ProviderError("aborted", { code: "aborted" });
    const gate = input.modelBudget?.consumeAttempt();
    if (gate && !gate.ok) {
      throw new ProviderError(`Model budget exhausted: ${gate.detail}`, {
        code: gate.reason === "time_limit" ? "time_limit" : "budget_exhausted",
      });
    }
    const child = this.ensureProcess();
    const id = this.nextId++;
    const timeoutMs = this.options.timeoutMs ?? 60_000;
    const system = buildDecisionSystemPrompt(this.options.language);
    const prompt = buildDecisionUserText(input);
    const payload = {
      id,
      method: "decide",
      params: {
        system,
        prompt,
        observationId: input.observation.observationId,
        ...(input.screenshotDataUrl ? { image: input.screenshotDataUrl } : {}),
      },
    };
    const { promise, resolve, reject } = Promise.withResolvers<{ content: unknown; usage?: Record<string, unknown> }>();
    const timer = setTimeout(() => {
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      pending.reject(new ProviderError(`OMP decision timed out after ${timeoutMs} ms`, { code: "timeout" }));
      this.resetProcess();
    }, timeoutMs);
    timer.unref?.();
    const onAbort = () => {
      const pending = this.pending.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(id);
      pending.reject(new ProviderError("aborted", { code: "aborted" }));
      this.resetProcess();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    this.pending.set(id, {
      resolve: (value) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(value);
      },
      reject: (err) => {
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      },
      timer,
      deltas: "",
      final: "",
    });
    try {
      child.stdin.write(JSON.stringify(payload) + "\n");
    } catch (err) {
      clearTimeout(timer);
      this.pending.delete(id);
      signal?.removeEventListener("abort", onAbort);
      throw new ProviderError(`Failed to write to OMP RPC: ${err instanceof Error ? err.message : String(err)}`, { code: "omp_unavailable" });
    }
    const result = await promise;
    const content = typeof result.content === "string" ? result.content : JSON.stringify(result.content ?? "");
    const decision = parseModelOutput(content, input.allowReload);
    const usageRaw = result.usage ?? {};
    const promptTokens = typeof usageRaw.promptTokens === "number"
      ? usageRaw.promptTokens
      : typeof usageRaw.prompt_tokens === "number" ? usageRaw.prompt_tokens : undefined;
    const completionTokens = typeof usageRaw.completionTokens === "number"
      ? usageRaw.completionTokens
      : typeof usageRaw.completion_tokens === "number" ? usageRaw.completion_tokens : undefined;
    const costUsd = typeof usageRaw.costUsd === "number" && Number.isFinite(usageRaw.costUsd) ? usageRaw.costUsd : null;
    return {
      ...decision,
      usage: { modelCalls: 1, promptTokens, completionTokens, costUsd },
    };
  }

  private resetProcess(): void {
    const child = this.child;
    this.child = null;
    if (child) killProcessTree(child);
  }

  dispose(): void {
    this.disposed = true;
    this.failAll(new ProviderError("OMP provider disposed", { code: "aborted" }));
    this.resetProcess();
  }
}
