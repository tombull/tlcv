import type {
  EvaluatorStatus,
  LlmProviderId,
  LlmRoleStatus,
} from "../llm/types";

export interface DecisionNoulQuestion {
  type: "noul";
  instructions: string;
  trueDescription?: string;
  falseDescription?: string;
}

export interface DecisionBatchRequest {
  /** Shared text context (e.g., source vault excerpts + written CV section). */
  context: string;
  /** Map of stable question keys -> noul question definitions. */
  questions: Record<string, DecisionNoulQuestion>;
  signal?: AbortSignal;
}

export interface DecisionNoulAnswer {
  type: "noul";
  /** Calibrated probability in [0, 1] that the question statement is TRUE. */
  noul: number;
  confidence?: number;
  /** Present only when executed via generative judge fallback. */
  rationale?: string;
}

export interface DecisionBatchResult {
  answers: Record<string, DecisionNoulAnswer>;
  usage: {
    inputTokens: number;
    outputTokens: number;
    providerReportedCostUsd?: number;
    durationMs: number;
  };
  evaluatorKind: "decision-model" | "judge-fallback";
  provider: LlmProviderId;
  modelId: string;
}

export interface DecisionModel {
  readonly provider: LlmProviderId;
  readonly modelId: string;
  readonly evaluatorKind: "decision-model" | "judge-fallback";
  evaluate(request: DecisionBatchRequest): Promise<DecisionBatchResult>;
}

export interface DecisionRegistryStatus {
  roleStatus: LlmRoleStatus;
  evaluator: EvaluatorStatus;
}

export interface DecisionRegistry {
  getModel(): DecisionModel;
  getStatus(): DecisionRegistryStatus;
}

export type FetchLike = typeof fetch;

export class DecisionNotConfiguredError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`Decision evaluator is not configured: ${reason}`);
    this.name = "DecisionNotConfiguredError";
    this.reason = reason;
  }
}

export class DecisionProviderError extends Error {
  readonly provider: LlmProviderId;
  readonly status?: number;

  constructor(
    provider: LlmProviderId,
    message: string,
    options?: { status?: number; cause?: unknown },
  ) {
    super(
      message,
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "DecisionProviderError";
    this.provider = provider;
    this.status = options?.status;
  }
}
