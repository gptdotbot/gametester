export type ToolErrorCode =
  | "invalid_input"
  | "unknown_target"
  | "forbidden"
  | "conflict"
  | "budget_exhausted"
  | "worker_unavailable";

export class AppError extends Error {
  constructor(
    public readonly code: ToolErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export class InvalidInputError extends AppError {
  constructor(message: string) {
    super("invalid_input", message);
    this.name = "InvalidInputError";
  }
}

export class UnknownTargetError extends AppError {
  constructor(message: string) {
    super("unknown_target", message);
    this.name = "UnknownTargetError";
  }
}

export class ForbiddenError extends AppError {
  constructor(message: string) {
    super("forbidden", message);
    this.name = "ForbiddenError";
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super("conflict", message);
    this.name = "ConflictError";
  }
}

export class BudgetExhaustedError extends AppError {
  constructor(message: string) {
    super("budget_exhausted", message);
    this.name = "BudgetExhaustedError";
  }
}

export class WorkerUnavailableError extends AppError {
  constructor(message = "No live worker is registered") {
    super("worker_unavailable", message);
    this.name = "WorkerUnavailableError";
  }
}
