import type { LanguageModel } from "ai";
import type { LlmProviderId, LlmRole } from "../../shared/schemas";

export type { LlmProviderId, LlmRole };

export type LlmEnv = Record<string, string | undefined>;

export interface ParsedModelSpec {
  provider: LlmProviderId;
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

export interface LlmStatus {
  roles: Record<LlmRole, LlmRoleStatus>;
}

export interface ResolvedModel {
  role: LlmRole;
  provider: LlmProviderId;
  modelId: string;
  model: LanguageModel;
}

export interface LlmRegistry {
  getModel(role: LlmRole): ResolvedModel;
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
