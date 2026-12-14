import type {
  EvaluatorStatus,
  LlmEnv,
  LlmRegistry,
  LlmRoleStatus,
} from "../llm/types";
import { parseDecisionModelSpec } from "./config";
import { GoogleDecisionsAdapter } from "./google-decisions";
import { GenerativeJudgeFallbackAdapter } from "./judge-fallback";
import {
  type DecisionModel,
  DecisionNotConfiguredError,
  type DecisionRegistry,
  type DecisionRegistryStatus,
  type FetchLike,
} from "./types";
import { TypeSafeJevAdapter } from "./typesafe-jev";

/**
 * Creates a runtime-agnostic Decision Model registry from an injected `LlmEnv` record
 * and `LlmRegistry`.
 *
 * Resolution rules:
 * 1. If `LLM_MODEL_DECISION` is explicitly set: parse `<provider>:<model-id>` and validate
 *    its required API key. Invalid specs or missing keys fail loudly (`unconfigured`) and
 *    do NOT silently fall back to the generative judge role.
 * 2. If `LLM_MODEL_DECISION` is unset/empty: automatically fall back to `llmRegistry.getModel("judge")`
 *    via `GenerativeJudgeFallbackAdapter`.
 * 3. If neither is configured: report `unconfigured` and throw `DecisionNotConfiguredError` on `getModel()`.
 */
export function createDecisionRegistry(
  env: LlmEnv,
  llmRegistry: LlmRegistry,
  fetchImpl: FetchLike = fetch,
): DecisionRegistry {
  const rawDecisionSpec = env.LLM_MODEL_DECISION?.trim();

  if (rawDecisionSpec) {
    let spec: ReturnType<typeof parseDecisionModelSpec>;
    try {
      spec = parseDecisionModelSpec(rawDecisionSpec);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const roleStatus: LlmRoleStatus = {
        role: "decision",
        configured: false,
        reason,
      };
      const evaluator: EvaluatorStatus = {
        mode: "unconfigured",
        reason,
      };
      return {
        getModel(): DecisionModel {
          throw new DecisionNotConfiguredError(reason);
        },
        getStatus(): DecisionRegistryStatus {
          return {
            roleStatus: { ...roleStatus },
            evaluator: { ...evaluator },
          };
        },
      };
    }

    if (spec.provider === "google-decisions") {
      const apiKey = env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
      if (!apiKey) {
        const reason = "Missing GOOGLE_GENERATIVE_AI_API_KEY";
        const roleStatus: LlmRoleStatus = {
          role: "decision",
          configured: false,
          provider: spec.provider,
          modelId: spec.modelId,
          reason,
        };
        const evaluator: EvaluatorStatus = {
          mode: "unconfigured",
          provider: spec.provider,
          modelId: spec.modelId,
          reason,
        };
        return {
          getModel(): DecisionModel {
            throw new DecisionNotConfiguredError(reason);
          },
          getStatus(): DecisionRegistryStatus {
            return {
              roleStatus: { ...roleStatus },
              evaluator: { ...evaluator },
            };
          },
        };
      }

      const adapter = new GoogleDecisionsAdapter({
        modelId: spec.modelId,
        apiKey,
        baseUrl: env.GOOGLE_DECISIONS_BASE_URL,
        fetchImpl,
      });
      const roleStatus: LlmRoleStatus = {
        role: "decision",
        configured: true,
        provider: spec.provider,
        modelId: spec.modelId,
      };
      const evaluator: EvaluatorStatus = {
        mode: "decision-model",
        provider: spec.provider,
        modelId: spec.modelId,
      };
      return {
        getModel(): DecisionModel {
          return adapter;
        },
        getStatus(): DecisionRegistryStatus {
          return {
            roleStatus: { ...roleStatus },
            evaluator: { ...evaluator },
          };
        },
      };
    }

    // spec.provider === "typesafe"
    const apiKey = env.TYPESAFE_API_KEY?.trim();
    if (!apiKey) {
      const reason = "Missing TYPESAFE_API_KEY";
      const roleStatus: LlmRoleStatus = {
        role: "decision",
        configured: false,
        provider: spec.provider,
        modelId: spec.modelId,
        reason,
      };
      const evaluator: EvaluatorStatus = {
        mode: "unconfigured",
        provider: spec.provider,
        modelId: spec.modelId,
        reason,
      };
      return {
        getModel(): DecisionModel {
          throw new DecisionNotConfiguredError(reason);
        },
        getStatus(): DecisionRegistryStatus {
          return {
            roleStatus: { ...roleStatus },
            evaluator: { ...evaluator },
          };
        },
      };
    }

    const adapter = new TypeSafeJevAdapter({
      modelId: spec.modelId,
      apiKey,
      baseUrl: env.TYPESAFE_BASE_URL,
      fetchImpl,
    });
    const roleStatus: LlmRoleStatus = {
      role: "decision",
      configured: true,
      provider: spec.provider,
      modelId: spec.modelId,
    };
    const evaluator: EvaluatorStatus = {
      mode: "decision-model",
      provider: spec.provider,
      modelId: spec.modelId,
    };
    return {
      getModel(): DecisionModel {
        return adapter;
      },
      getStatus(): DecisionRegistryStatus {
        return {
          roleStatus: { ...roleStatus },
          evaluator: { ...evaluator },
        };
      },
    };
  }

  // LLM_MODEL_DECISION is unset/empty -> fall back to judge role if configured.
  const judgeStatus = llmRegistry.getStatus().roles.judge;
  if (judgeStatus.configured && judgeStatus.provider && judgeStatus.modelId) {
    let cachedFallback: DecisionModel | null = null;
    const roleStatus: LlmRoleStatus = {
      role: "decision",
      configured: false,
      reason: "LLM_MODEL_DECISION not set; falling back to judge role",
    };
    const evaluator: EvaluatorStatus = {
      mode: "judge-fallback",
      provider: judgeStatus.provider,
      modelId: judgeStatus.modelId,
    };
    return {
      getModel(): DecisionModel {
        if (!cachedFallback) {
          cachedFallback = new GenerativeJudgeFallbackAdapter(
            llmRegistry.getModel("judge"),
          );
        }
        return cachedFallback;
      },
      getStatus(): DecisionRegistryStatus {
        return {
          roleStatus: { ...roleStatus },
          evaluator: { ...evaluator },
        };
      },
    };
  }

  const reason = judgeStatus.reason
    ? `LLM_MODEL_DECISION not set and judge fallback is unavailable (${judgeStatus.reason})`
    : "LLM_MODEL_DECISION not set and judge fallback is unavailable";
  const roleStatus: LlmRoleStatus = {
    role: "decision",
    configured: false,
    reason,
  };
  const evaluator: EvaluatorStatus = {
    mode: "unconfigured",
    reason,
  };
  return {
    getModel(): DecisionModel {
      throw new DecisionNotConfiguredError(reason);
    },
    getStatus(): DecisionRegistryStatus {
      return {
        roleStatus: { ...roleStatus },
        evaluator: { ...evaluator },
      };
    },
  };
}
