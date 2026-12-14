import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { LLM_ROLES, resolveRoleModelSpec } from "./config";
import {
  type GenerativeLlmProviderId,
  type GenerativeLlmRole,
  type LlmEnv,
  LlmNotConfiguredError,
  type LlmRegistry,
  type LlmRoleStatus,
  type LlmStatus,
  type ParsedModelSpec,
  type ResolvedModel,
} from "./types";

interface RoleResolution {
  status: LlmRoleStatus;
  spec?: ParsedModelSpec;
}

function checkProviderCredentials(
  provider: GenerativeLlmProviderId,
  env: LlmEnv,
): string | null {
  switch (provider) {
    case "anthropic":
      return env.ANTHROPIC_API_KEY?.trim() ? null : "Missing ANTHROPIC_API_KEY";
    case "openai":
      return env.OPENAI_API_KEY?.trim() ? null : "Missing OPENAI_API_KEY";
    case "google":
      return env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()
        ? null
        : "Missing GOOGLE_GENERATIVE_AI_API_KEY";
    case "openai-compatible":
      return env.OPENAI_COMPATIBLE_BASE_URL?.trim()
        ? null
        : "Missing OPENAI_COMPATIBLE_BASE_URL";
  }
}

function instantiateLanguageModel(
  spec: ParsedModelSpec,
  env: LlmEnv,
): LanguageModel {
  switch (spec.provider) {
    case "anthropic": {
      const apiKey = env.ANTHROPIC_API_KEY?.trim();
      const provider = createAnthropic({ apiKey });
      return provider(spec.modelId);
    }
    case "openai": {
      const apiKey = env.OPENAI_API_KEY?.trim();
      const provider = createOpenAI({ apiKey });
      return provider(spec.modelId);
    }
    case "google": {
      const apiKey = env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
      const provider = createGoogleGenerativeAI({ apiKey });
      return provider(spec.modelId);
    }
    case "openai-compatible": {
      const baseURL = env.OPENAI_COMPATIBLE_BASE_URL?.trim() ?? "";
      const apiKey = env.OPENAI_COMPATIBLE_API_KEY?.trim();
      const name = env.OPENAI_COMPATIBLE_NAME?.trim() || "openai-compatible";
      const provider = createOpenAICompatible({
        name,
        baseURL,
        ...(apiKey ? { apiKey } : {}),
      });
      return provider(spec.modelId);
    }
  }
}

function resolveRole(role: GenerativeLlmRole, env: LlmEnv): RoleResolution {
  const { spec, error } = resolveRoleModelSpec(role, env);
  if (!spec) {
    return {
      status: {
        role,
        configured: false,
        reason: error ?? `No model configured for role "${role}"`,
      },
    };
  }

  const credentialError = checkProviderCredentials(spec.provider, env);
  if (credentialError) {
    return {
      status: {
        role,
        configured: false,
        provider: spec.provider,
        modelId: spec.modelId,
        reason: credentialError,
      },
    };
  }

  return {
    spec,
    status: {
      role,
      configured: true,
      provider: spec.provider,
      modelId: spec.modelId,
    },
  };
}

/**
 * Creates a runtime-agnostic LLM registry from an injected `LlmEnv` record.
 * Never reads `process.env` directly and never exposes API keys in `getStatus()`.
 */
export function createLlmRegistry(env: LlmEnv): LlmRegistry {
  const resolutions: Record<GenerativeLlmRole, RoleResolution> = {
    intake: resolveRole("intake", env),
    draft: resolveRole("draft", env),
    judge: resolveRole("judge", env),
  };

  const cachedModels = new Map<GenerativeLlmRole, ResolvedModel>();

  return {
    getModel(role: GenerativeLlmRole): ResolvedModel {
      const cached = cachedModels.get(role);
      if (cached) {
        return cached;
      }

      const resolution = resolutions[role];
      if (!resolution.status.configured || !resolution.spec) {
        throw new LlmNotConfiguredError(
          role,
          resolution.status.reason ?? `Role "${role}" is not configured`,
        );
      }

      const resolved: ResolvedModel = {
        role,
        provider: resolution.spec.provider,
        modelId: resolution.spec.modelId,
        model: instantiateLanguageModel(resolution.spec, env),
      };
      cachedModels.set(role, resolved);
      return resolved;
    },

    getStatus(): LlmStatus {
      const roles = {} as Record<GenerativeLlmRole, LlmRoleStatus>;
      for (const role of LLM_ROLES) {
        roles[role] = { ...resolutions[role].status };
      }
      return { roles };
    },
  };
}
