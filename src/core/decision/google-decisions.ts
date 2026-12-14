import { z } from "zod";
import { DEFAULT_GOOGLE_DECISIONS_BASE_URL } from "./config";
import {
  type DecisionBatchRequest,
  type DecisionBatchResult,
  type DecisionModel,
  type DecisionNoulAnswer,
  DecisionProviderError,
  type FetchLike,
} from "./types";

const MAX_ERROR_BODY_CHARS = 300;

const GoogleDecisionsAnswerSchema = z.object({
  type: z.literal("noul").optional(),
  noul: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1).optional(),
});

const GoogleDecisionsResponseSchema = z.object({
  answers: z.record(z.string(), GoogleDecisionsAnswerSchema),
  usageMetadata: z
    .object({
      inputTokenCount: z.number().nonnegative().optional(),
      promptTokenCount: z.number().nonnegative().optional(),
      outputTokenCount: z.number().nonnegative().optional(),
    })
    .optional(),
});

export interface GoogleDecisionsAdapterOptions {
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

export class GoogleDecisionsAdapter implements DecisionModel {
  readonly provider = "google-decisions" as const;
  readonly evaluatorKind = "decision-model" as const;
  readonly modelId: string;

  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: GoogleDecisionsAdapterOptions) {
    this.modelId = options.modelId;
    this.apiKey = options.apiKey;
    this.baseUrl = options.baseUrl?.trim() || DEFAULT_GOOGLE_DECISIONS_BASE_URL;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async evaluate(request: DecisionBatchRequest): Promise<DecisionBatchResult> {
    const requestedKeys = Object.keys(request.questions);
    const questionsPayload: Record<string, Record<string, unknown>> = {};

    for (const [key, question] of Object.entries(request.questions)) {
      const trueDescription = question.trueDescription?.trim();
      const falseDescription = question.falseDescription?.trim();
      const hasCriteria = Boolean(trueDescription || falseDescription);

      questionsPayload[key] = {
        type: "noul",
        instructions: question.instructions,
        ...(hasCriteria
          ? {
              criteria: {
                ...(trueDescription
                  ? { true_description: trueDescription }
                  : {}),
                ...(falseDescription
                  ? { false_description: falseDescription }
                  : {}),
              },
            }
          : {}),
      };
    }

    const startedAt = Date.now();
    const response = await this.fetchImpl(this.baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": this.apiKey,
      },
      body: JSON.stringify({
        model: this.modelId,
        input: request.context,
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
        `Google Decisions API request failed with HTTP ${response.status}${detail}`,
        { status: response.status },
      );
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch (err) {
      throw new DecisionProviderError(
        this.provider,
        "Google Decisions API returned invalid JSON",
        { status: response.status, cause: err },
      );
    }

    const parsed = GoogleDecisionsResponseSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new DecisionProviderError(
        this.provider,
        `Google Decisions API returned an unexpected payload: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        { status: response.status },
      );
    }

    const missingKeys = requestedKeys.filter(
      (key) => !(key in parsed.data.answers),
    );
    if (missingKeys.length > 0) {
      throw new DecisionProviderError(
        this.provider,
        `Google Decisions API response is missing answers for keys: ${missingKeys.join(", ")}`,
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

    const rawInputTokens =
      parsed.data.usageMetadata?.inputTokenCount ??
      parsed.data.usageMetadata?.promptTokenCount ??
      0;
    const inputTokens = Number.isFinite(rawInputTokens)
      ? Math.max(0, Math.round(rawInputTokens))
      : 0;

    return {
      answers,
      usage: {
        inputTokens,
        outputTokens: 0,
        durationMs: Math.max(0, Date.now() - startedAt),
      },
      evaluatorKind: this.evaluatorKind,
      provider: this.provider,
      modelId: this.modelId,
    };
  }
}
