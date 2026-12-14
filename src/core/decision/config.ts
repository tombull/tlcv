import {
  type DecisionProviderId,
  DecisionProviderIdSchema,
} from "../../shared/schemas";

export const DEFAULT_GOOGLE_DECISIONS_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta/decisions:create";

export const DEFAULT_TYPESAFE_BASE_URL = "https://api.typesafe.ai/v1/systemone";

export interface ParsedDecisionModelSpec {
  provider: DecisionProviderId;
  modelId: string;
  raw: string;
}

const SUPPORTED_DECISION_PROVIDERS_TEXT =
  DecisionProviderIdSchema.options.join(", ");

/**
 * Parses a `<provider>:<modelId>` decision model specification, splitting only on the
 * first `:` so model IDs containing colons or slashes (e.g. `typesafe:typesafe/jev-1.14`)
 * are preserved intact.
 */
export function parseDecisionModelSpec(raw: string): ParsedDecisionModelSpec {
  const trimmed = raw.trim();
  const sepIndex = trimmed.indexOf(":");
  if (sepIndex <= 0) {
    throw new Error(
      `Invalid decision model spec "${raw}". Expected "<provider>:<model-id>" with provider in [${SUPPORTED_DECISION_PROVIDERS_TEXT}].`,
    );
  }

  const providerPart = trimmed.slice(0, sepIndex).trim();
  const modelId = trimmed.slice(sepIndex + 1).trim();

  const providerResult = DecisionProviderIdSchema.safeParse(providerPart);
  if (!providerResult.success) {
    throw new Error(
      `Unsupported decision provider "${providerPart}" in "${raw}". Supported providers: ${SUPPORTED_DECISION_PROVIDERS_TEXT}.`,
    );
  }

  if (modelId.length === 0) {
    throw new Error(
      `Invalid decision model spec "${raw}": model ID after ":" must not be empty.`,
    );
  }

  return {
    provider: providerResult.data,
    modelId,
    raw: trimmed,
  };
}
