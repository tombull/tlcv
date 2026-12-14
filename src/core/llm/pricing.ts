import type { LlmCostSource, LlmProviderId } from "../../shared/schemas";

export interface ModelPricingRate {
  inputPer1M: number;
  outputPer1M: number;
  cachedInputPer1M?: number;
}

export interface EstimateCallCostParams {
  provider: LlmProviderId;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  providerMetadata?: unknown;
  pricingOverrides?: Record<string, ModelPricingRate>;
}

export interface EstimateCallCostResult {
  estimatedCostUsd: number | null;
  costSource: LlmCostSource;
}

/**
 * Maintained static pricing table in USD per 1,000,000 tokens.
 * Users can override or add models via LLM_PRICING_OVERRIDES_JSON.
 */
export const BUILTIN_MODEL_PRICING: Readonly<Record<string, ModelPricingRate>> =
  {
    // Anthropic
    "claude-sonnet-4-5": {
      inputPer1M: 3,
      outputPer1M: 15,
      cachedInputPer1M: 0.3,
    },
    "claude-haiku-4-5": {
      inputPer1M: 1,
      outputPer1M: 5,
      cachedInputPer1M: 0.1,
    },
    "claude-opus-4-5": {
      inputPer1M: 5,
      outputPer1M: 25,
      cachedInputPer1M: 0.5,
    },
    "claude-opus-4-1": {
      inputPer1M: 15,
      outputPer1M: 75,
      cachedInputPer1M: 1.5,
    },
    "claude-sonnet-4": {
      inputPer1M: 3,
      outputPer1M: 15,
      cachedInputPer1M: 0.3,
    },
    "claude-3-7-sonnet": {
      inputPer1M: 3,
      outputPer1M: 15,
      cachedInputPer1M: 0.3,
    },
    "claude-3-5-sonnet": {
      inputPer1M: 3,
      outputPer1M: 15,
      cachedInputPer1M: 0.3,
    },
    "claude-3-5-haiku": {
      inputPer1M: 0.8,
      outputPer1M: 4,
      cachedInputPer1M: 0.08,
    },

    // OpenAI
    "gpt-5": {
      inputPer1M: 1.25,
      outputPer1M: 10,
      cachedInputPer1M: 0.125,
    },
    "gpt-5-mini": {
      inputPer1M: 0.25,
      outputPer1M: 2,
      cachedInputPer1M: 0.025,
    },
    "gpt-5-nano": {
      inputPer1M: 0.05,
      outputPer1M: 0.4,
      cachedInputPer1M: 0.005,
    },
    "gpt-4.1": {
      inputPer1M: 2,
      outputPer1M: 8,
      cachedInputPer1M: 0.5,
    },
    "gpt-4.1-mini": {
      inputPer1M: 0.4,
      outputPer1M: 1.6,
      cachedInputPer1M: 0.1,
    },
    "gpt-4.1-nano": {
      inputPer1M: 0.1,
      outputPer1M: 0.4,
      cachedInputPer1M: 0.025,
    },
    "gpt-4o": {
      inputPer1M: 2.5,
      outputPer1M: 10,
      cachedInputPer1M: 1.25,
    },
    "gpt-4o-mini": {
      inputPer1M: 0.15,
      outputPer1M: 0.6,
      cachedInputPer1M: 0.075,
    },
    o3: {
      inputPer1M: 2,
      outputPer1M: 8,
      cachedInputPer1M: 0.5,
    },
    "o4-mini": {
      inputPer1M: 1.1,
      outputPer1M: 4.4,
      cachedInputPer1M: 0.275,
    },

    // Google Gemini
    "gemini-2.5-pro": {
      inputPer1M: 1.25,
      outputPer1M: 10,
      cachedInputPer1M: 0.3125,
    },
    "gemini-2.5-flash": {
      inputPer1M: 0.3,
      outputPer1M: 2.5,
      cachedInputPer1M: 0.075,
    },
    "gemini-2.5-flash-lite": {
      inputPer1M: 0.1,
      outputPer1M: 0.4,
      cachedInputPer1M: 0.025,
    },
    "gemini-2.0-flash": {
      inputPer1M: 0.1,
      outputPer1M: 0.4,
      cachedInputPer1M: 0.025,
    },

    // Decision Models
    "gemini-decision-1": {
      inputPer1M: 0.1,
      outputPer1M: 0,
    },
    "typesafe/jev": {
      inputPer1M: 0.042,
      outputPer1M: 0,
    },
  };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toNonNegativeFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  return null;
}

function extractCostFromObject(obj: Record<string, unknown>): number | null {
  const directKeys = ["cost", "costUsd", "totalCostUsd", "totalCost"] as const;
  for (const key of directKeys) {
    const candidate = toNonNegativeFiniteNumber(obj[key]);
    if (candidate !== null) {
      return candidate;
    }
  }

  if (isRecord(obj.usage)) {
    for (const key of directKeys) {
      const candidate = toNonNegativeFiniteNumber(obj.usage[key]);
      if (candidate !== null) {
        return candidate;
      }
    }
  }

  return null;
}

/**
 * Inspects AI SDK `providerMetadata` for provider-reported USD cost
 * (e.g. `openrouter.usage.cost`, `gateway.cost`, `provider.cost`, or top-level `cost`).
 */
export function extractProviderReportedCostUsd(
  providerMetadata: unknown,
): number | null {
  if (!isRecord(providerMetadata)) {
    return null;
  }

  const topLevel = extractCostFromObject(providerMetadata);
  if (topLevel !== null) {
    return topLevel;
  }

  // Check well-known provider namespaces first, then any remaining nested objects.
  const priorityNamespaces = ["openrouter", "gateway", "provider"] as const;
  for (const ns of priorityNamespaces) {
    const nested = providerMetadata[ns];
    if (isRecord(nested)) {
      const found = extractCostFromObject(nested);
      if (found !== null) {
        return found;
      }
    }
  }

  for (const [key, value] of Object.entries(providerMetadata)) {
    if (
      key === "openrouter" ||
      key === "gateway" ||
      key === "provider" ||
      !isRecord(value)
    ) {
      continue;
    }
    const found = extractCostFromObject(value);
    if (found !== null) {
      return found;
    }
  }

  return null;
}

/**
 * Looks up a model ID in the built-in pricing table using exact match first,
 * then longest versioned-prefix match (e.g. `claude-sonnet-4-5-20250929` -> `claude-sonnet-4-5`).
 */
export function findBuiltinPricingRate(
  modelId: string,
): ModelPricingRate | null {
  const normalized = modelId.trim().toLowerCase();
  if (!normalized) {
    return null;
  }

  const exact = BUILTIN_MODEL_PRICING[normalized];
  if (exact) {
    return exact;
  }

  let bestKey: string | null = null;
  let bestRate: ModelPricingRate | null = null;

  for (const [key, rate] of Object.entries(BUILTIN_MODEL_PRICING)) {
    const isVersionedPrefix =
      normalized.startsWith(`${key}-`) ||
      normalized.startsWith(`${key}@`) ||
      normalized.startsWith(`${key}:`);

    if (
      isVersionedPrefix &&
      (bestKey === null || key.length > bestKey.length)
    ) {
      bestKey = key;
      bestRate = rate;
    }
  }

  return bestRate;
}

function computeRateCostUsd(
  rate: ModelPricingRate,
  inputTokens: number,
  outputTokens: number,
  cachedInputTokens = 0,
): number {
  const safeInput = Math.max(0, inputTokens);
  const safeOutput = Math.max(0, outputTokens);
  const safeCached = Math.max(0, cachedInputTokens);
  const nonCachedInput = Math.max(0, safeInput - safeCached);
  const cachedRate = rate.cachedInputPer1M ?? rate.inputPer1M;

  return (
    (nonCachedInput * rate.inputPer1M +
      safeCached * cachedRate +
      safeOutput * rate.outputPer1M) /
    1_000_000
  );
}

/**
 * Resolves call cost in strict 4-tier precedence:
 * 1. Provider-reported cost (`costSource: "provider"`)
 * 2. User `.env` override by `<provider>:<modelId>` then `<modelId>` (`costSource: "estimated"`)
 * 3. Built-in static pricing table (`costSource: "estimated"`)
 * 4. Unknown fallback (`estimatedCostUsd: null`, `costSource: "unknown"`)
 */
export function estimateCallCost(
  params: EstimateCallCostParams,
): EstimateCallCostResult {
  const providerCost = extractProviderReportedCostUsd(params.providerMetadata);
  if (providerCost !== null) {
    return {
      estimatedCostUsd: providerCost,
      costSource: "provider",
    };
  }

  const overrides = params.pricingOverrides;
  if (overrides) {
    const qualifiedKey = `${params.provider}:${params.modelId}`;
    const overrideRate = overrides[qualifiedKey] ?? overrides[params.modelId];
    if (overrideRate) {
      return {
        estimatedCostUsd: computeRateCostUsd(
          overrideRate,
          params.inputTokens,
          params.outputTokens,
          params.cachedInputTokens,
        ),
        costSource: "estimated",
      };
    }
  }

  const builtinRate = findBuiltinPricingRate(params.modelId);
  if (builtinRate) {
    return {
      estimatedCostUsd: computeRateCostUsd(
        builtinRate,
        params.inputTokens,
        params.outputTokens,
        params.cachedInputTokens,
      ),
      costSource: "estimated",
    };
  }

  return {
    estimatedCostUsd: null,
    costSource: "unknown",
  };
}
