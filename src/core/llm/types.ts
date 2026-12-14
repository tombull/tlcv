import type { LanguageModel } from "ai";
import type {
  DecisionProviderId,
  GenerativeLlmProviderId,
  GenerativeLlmRole,
  LlmProviderId,
  LlmRole,
} from "../../shared/schemas";

export type {
  DecisionProviderId,
  GenerativeLlmProviderId,
  GenerativeLlmRole,
  LlmProviderId,
  LlmRole,
};

export type LlmEnv = Record<string, string | undefined>;

export interface ParsedModelSpec {
  provider: GenerativeLlmProviderId;
  modelId: string;
  raw: string;
}

export interface LlmRoleStatus {
  role: LlmRole;
  configured: boolean;
  provider?: LlmProviderId;
  modelId?: string;
  reason?: string;
}

export type EvaluatorMode =
  | "decision-model"
  | "judge-fallback"
  | "unconfigured";

export interface EvaluatorStatus {
  mode: EvaluatorMode;
  provider?: LlmProviderId;
  modelId?: string;
  reason?: string;
}

export interface LlmStatus {
  roles: Record<GenerativeLlmRole, LlmRoleStatus> & {
    decision?: LlmRoleStatus;
  };
  evaluator?: EvaluatorStatus;
}

export interface ResolvedModel {
  role: LlmRole;
  provider: LlmProviderId;
  modelId: string;
  model: LanguageModel;
}

export interface LlmRegistry {
  getModel(role: GenerativeLlmRole): ResolvedModel;
  getStatus(): LlmStatus;
}

export class LlmNotConfiguredError extends Error {
  readonly role: LlmRole;
  readonly reason: string;

  constructor(role: LlmRole, reason: string) {
    super(`LLM role "${role}" is not configured: ${reason}`);
    this.name = "LlmNotConfiguredError";
    this.role = role;
    this.reason = reason;
  }
}
