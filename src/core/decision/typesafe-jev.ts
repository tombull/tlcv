import { z } from "zod";
import { DEFAULT_TYPESAFE_BASE_URL } from "./config";
import {
  type DecisionBatchRequest,
  type DecisionBatchResult,
  type DecisionModel,
  type DecisionNoulAnswer,
  type DecisionNoulQuestion,
  DecisionProviderError,
  type FetchLike,
} from "./types";

const MAX_ERROR_BODY_CHARS = 300;

const TypeSafeJevAnswerSchema = z.object({
  type: z.literal("noul").optional(),
  noul: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1).optional(),
});

const TypeSafeJevResponseSchema = z.object({
  answers: z.record(z.string(), TypeSafeJevAnswerSchema),
  usage: z
    .object({
      input_tokens: z.number().nonnegative().optional(),
      output_tokens: z.number().nonnegative().optional(),
      cost: z.number().optional(),
    })
    .optional(),
});

export interface TypeSafeJevAdapterOptions {
  modelId: string;
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}

function sanitizeErrorBody(raw: string, apiKey: string): string {
  const redacted = apiKey ? raw.split(apiKey).join("[REDACTED]") : raw;
  const trimmed = redacted.trim();
  if (trimmed.length <= MAX_ERROR_BODY_CHARS) {
    return trimmed;
  }
  return `${trimmed.slice(0, MAX_ERROR_BODY_CHARS)}...`;
}

function foldCriteriaIntoInstructions(question: DecisionNoulQuestion): string {
  const parts = [question.instructions.trim()];
  const trueDescription = question.trueDescription?.trim();
  const falseDescription = question.falseDescription?.trim();

  if (trueDescription) {
    parts.push(`True: ${trueDescription}`);
  }
  if (falseDescription) {
    parts.push(`False: ${falseDescription}`);
  }

  return parts.join("\n");
}

export class TypeSafeJevAdapter implements DecisionModel {
  readonly provider = "typesafe" as const;
  readonly evaluatorKind = "decision-model" as const;
  readonly modelId: string;

  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: TypeSafeJevAdapterOptions) {
    this.modelId = options.modelId;
    this.apiKey = options.apiKey;
    this.baseUrl = options.baseUrl?.trim() || DEFAULT_TYPESAFE_BASE_URL;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async evaluate(request: DecisionBatchRequest): Promise<DecisionBatchResult> {
    const requestedKeys = Object.keys(request.questions);
    const questionsPayload: Record<
      string,
      { type: "noul"; instructions: string }
    > = {};

    for (const [key, question] of Object.entries(request.questions)) {
      questionsPayload[key] = {
        type: "noul",
        instructions: foldCriteriaIntoInstructions(question),
      };
    }

    const startedAt = Date.now();
    const response = await this.fetchImpl(this.baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.modelId,
        state: request.context,
        questions: questionsPayload,
      }),
      ...(request.signal ? { signal: request.signal } : {}),
    });

    if (!response.ok) {
      let bodyText = "";
      try {
        bodyText = await response.text();
      } catch {
        bodyText = "";
      }
      const safeSnippet = sanitizeErrorBody(bodyText, this.apiKey);
      const detail = safeSnippet ? `: ${safeSnippet}` : "";
      throw new DecisionProviderError(
        this.provider,
        `TypeSafe Jev API request failed with HTTP ${response.status}${detail}`,
        { status: response.status },
      );
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch (err) {
      throw new DecisionProviderError(
        this.provider,
        "TypeSafe Jev API returned invalid JSON",
        { status: response.status, cause: err },
      );
    }

    const parsed = TypeSafeJevResponseSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new DecisionProviderError(
        this.provider,
        `TypeSafe Jev API returned an unexpected payload: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        { status: response.status },
      );
    }

    const missingKeys = requestedKeys.filter(
      (key) => !(key in parsed.data.answers),
    );
    if (missingKeys.length > 0) {
      throw new DecisionProviderError(
        this.provider,
        `TypeSafe Jev API response is missing answers for keys: ${missingKeys.join(", ")}`,
        { status: response.status },
      );
    }

    const answers: Record<string, DecisionNoulAnswer> = {};
    for (const key of requestedKeys) {
      const answer = parsed.data.answers[key];
      if (!answer) {
        continue;
      }
      answers[key] = {
        type: "noul",
        noul: answer.noul,
        ...(answer.confidence !== undefined
          ? { confidence: answer.confidence }
          : {}),
      };
    }

    const rawInputTokens = parsed.data.usage?.input_tokens ?? 0;
    const rawOutputTokens = parsed.data.usage?.output_tokens ?? 0;
    const inputTokens = Number.isFinite(rawInputTokens)
      ? Math.max(0, Math.round(rawInputTokens))
      : 0;
    const outputTokens = Number.isFinite(rawOutputTokens)
      ? Math.max(0, Math.round(rawOutputTokens))
      : 0;

    const rawCost = parsed.data.usage?.cost;
    const providerReportedCostUsd =
      typeof rawCost === "number" && Number.isFinite(rawCost) && rawCost >= 0
        ? rawCost
        : undefined;

    return {
      answers,
      usage: {
        inputTokens,
        outputTokens,
        ...(providerReportedCostUsd !== undefined
          ? { providerReportedCostUsd }
          : {}),
        durationMs: Math.max(0, Date.now() - startedAt),
      },
      evaluatorKind: this.evaluatorKind,
      provider: this.provider,
      modelId: this.modelId,
    };
  }
}
