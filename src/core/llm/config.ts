import {
  GenerativeLlmProviderIdSchema,
  type GenerativeLlmRole,
} from "../../shared/schemas";
import type { ModelPricingRate } from "./pricing";
import type { LlmEnv, ParsedModelSpec } from "./types";

export const LLM_ROLES: readonly GenerativeLlmRole[] = [
  "intake",
  "draft",
  "judge",
];

export const ROLE_ENV_VAR_MAP: Readonly<Record<GenerativeLlmRole, string>> = {
  intake: "LLM_MODEL_INTAKE",
  draft: "LLM_MODEL_DRAFT",
  judge: "LLM_MODEL_JUDGE",
};

const SUPPORTED_PROVIDERS_TEXT =
  GenerativeLlmProviderIdSchema.options.join(", ");

/**
 * Parses a `<provider>:<modelId>` specification, splitting only on the first `:`
 * so model IDs containing colons (e.g. `openai-compatible:llama3.2:latest`) are preserved.
 */
export function parseModelSpec(raw: string): ParsedModelSpec {
  const trimmed = raw.trim();
  const sepIndex = trimmed.indexOf(":");
  if (sepIndex <= 0) {
    throw new Error(
      `Invalid model spec "${raw}". Expected "<provider>:<model-id>" with provider in [${SUPPORTED_PROVIDERS_TEXT}].`,
    );
  }

  const providerPart = trimmed.slice(0, sepIndex).trim();
  const modelId = trimmed.slice(sepIndex + 1).trim();

  const providerResult = GenerativeLlmProviderIdSchema.safeParse(providerPart);
  if (!providerResult.success) {
    throw new Error(
      `Unsupported LLM provider "${providerPart}" in "${raw}". Supported providers: ${SUPPORTED_PROVIDERS_TEXT}.`,
    );
  }

  if (modelId.length === 0) {
    throw new Error(
      `Invalid model spec "${raw}": model ID after ":" must not be empty.`,
    );
  }

  return {
    provider: providerResult.data,
    modelId,
    raw: trimmed,
  };
}

/**
 * Resolves the model spec for a given role by checking `LLM_MODEL_<ROLE>` first,
 * then falling back to `LLM_MODEL_DEFAULT`.
 */
export function resolveRoleModelSpec(
  role: GenerativeLlmRole,
  env: LlmEnv,
): { spec?: ParsedModelSpec; error?: string } {
  const roleEnvVar = ROLE_ENV_VAR_MAP[role];
  const roleValue = env[roleEnvVar]?.trim();
  const defaultValue = env.LLM_MODEL_DEFAULT?.trim();

  const chosen = roleValue || defaultValue;
  if (!chosen) {
    return {
      error: `No ${roleEnvVar} or LLM_MODEL_DEFAULT set`,
    };
  }

  try {
    return { spec: parseModelSpec(chosen) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { error: message };
  }
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * Safely parses `LLM_PRICING_OVERRIDES_JSON`.
 * Ignores malformed JSON or invalid entries without crashing startup.
 */
export function parsePricingOverrides(
  env: LlmEnv,
): Record<string, ModelPricingRate> {
  const raw = env.LLM_PRICING_OVERRIDES_JSON?.trim();
  if (!raw) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {};
  }

  const result: Record<string, ModelPricingRate> = {};
  for (const [key, entry] of Object.entries(parsed)) {
    const trimmedKey = key.trim();
    if (
      !trimmedKey ||
      typeof entry !== "object" ||
      entry === null ||
      Array.isArray(entry)
    ) {
      continue;
    }

    const record = entry as Record<string, unknown>;
    if (
      !isNonNegativeFiniteNumber(record.inputPer1M) ||
      !isNonNegativeFiniteNumber(record.outputPer1M)
    ) {
      continue;
    }

    if (
      record.cachedInputPer1M !== undefined &&
      !isNonNegativeFiniteNumber(record.cachedInputPer1M)
    ) {
      continue;
    }

    result[trimmedKey] = {
      inputPer1M: record.inputPer1M,
      outputPer1M: record.outputPer1M,
      ...(record.cachedInputPer1M !== undefined
        ? { cachedInputPer1M: record.cachedInputPer1M }
        : {}),
    };
  }

  return result;
}

/**
 * Parses `LLM_MONTHLY_BUDGET_USD` as a positive finite number, or returns `undefined`.
 */
export function parseMonthlyBudgetUsd(env: LlmEnv): number | undefined {
  const raw = env.LLM_MONTHLY_BUDGET_USD?.trim();
  if (!raw) {
    return undefined;
  }

  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    return undefined;
  }

  return value;
}
