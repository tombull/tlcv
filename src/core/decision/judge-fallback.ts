import { generateText, Output } from "ai";
import { z } from "zod";
import { extractProviderReportedCostUsd } from "../llm/pricing";
import type { LlmProviderId, ResolvedModel } from "../llm/types";
import { normalizeTokenUsage } from "../llm/usage";
import {
  type DecisionBatchRequest,
  type DecisionBatchResult,
  type DecisionModel,
  type DecisionNoulAnswer,
  DecisionProviderError,
} from "./types";

const JudgeFallbackOutputSchema = z.object({
  answers: z.array(
    z.object({
      key: z.string().min(1),
      probability: z.number().min(0).max(1),
      rationale: z.string().min(1),
    }),
  ),
});

const JUDGE_FALLBACK_SYSTEM_PROMPT = `
You are a calibrated factual-fidelity and quality evaluator acting as a decision model.
For every requested question key, evaluate whether the question statement is TRUE given the provided context.
Return a calibrated probability in [0, 1] where 1.0 means certainly TRUE and 0.0 means certainly FALSE, plus a concise factual rationale.
You MUST return exactly one answer entry for every requested question key, using the exact key string.
`.trim();

function buildJudgeFallbackPrompt(request: DecisionBatchRequest): string {
  const questionBlocks = Object.entries(request.questions).map(
    ([key, question]) => {
      const lines = [`- Key: ${key}`, `  Question: ${question.instructions}`];
      if (question.trueDescription?.trim()) {
        lines.push(`  True criteria: ${question.trueDescription.trim()}`);
      }
      if (question.falseDescription?.trim()) {
        lines.push(`  False criteria: ${question.falseDescription.trim()}`);
      }
      return lines.join("\n");
    },
  );

  return [
    "## Context",
    request.context,
    "",
    "## Questions to Evaluate",
    questionBlocks.join("\n\n"),
  ].join("\n");
}

export class GenerativeJudgeFallbackAdapter implements DecisionModel {
  readonly provider: LlmProviderId;
  readonly modelId: string;
  readonly evaluatorKind = "judge-fallback" as const;

  private readonly resolvedModel: ResolvedModel;

  constructor(resolvedModel: ResolvedModel) {
    this.resolvedModel = resolvedModel;
    this.provider = resolvedModel.provider;
    this.modelId = resolvedModel.modelId;
  }

  async evaluate(request: DecisionBatchRequest): Promise<DecisionBatchResult> {
    const requestedKeys = Object.keys(request.questions);
    const startedAt = Date.now();

    const result = await generateText({
      model: this.resolvedModel.model,
      output: Output.object({ schema: JudgeFallbackOutputSchema }),
      system: JUDGE_FALLBACK_SYSTEM_PROMPT,
      prompt: buildJudgeFallbackPrompt(request),
      ...(request.signal ? { abortSignal: request.signal } : {}),
    });

    const durationMs = Math.max(0, Date.now() - startedAt);
    const byKey = new Map<string, { probability: number; rationale: string }>();
    for (const item of result.output.answers) {
      byKey.set(item.key, {
        probability: item.probability,
        rationale: item.rationale,
      });
    }

    const missingKeys = requestedKeys.filter((key) => !byKey.has(key));
    if (missingKeys.length > 0) {
      throw new DecisionProviderError(
        this.provider,
        `Judge fallback response is missing answers for keys: ${missingKeys.join(", ")}`,
      );
    }

    const answers: Record<string, DecisionNoulAnswer> = {};
    for (const key of requestedKeys) {
      const item = byKey.get(key);
      if (!item) {
        continue;
      }
      answers[key] = {
        type: "noul",
        noul: item.probability,
        rationale: item.rationale,
      };
    }

    const tokens = normalizeTokenUsage(result.totalUsage ?? result.usage);
    const providerReportedCostUsd = extractProviderReportedCostUsd(
      result.providerMetadata,
    );

    return {
      answers,
      usage: {
        inputTokens: tokens.inputTokens,
        outputTokens: tokens.outputTokens,
        ...(providerReportedCostUsd !== null
          ? { providerReportedCostUsd }
          : {}),
        durationMs,
      },
      evaluatorKind: this.evaluatorKind,
      provider: this.provider,
      modelId: this.modelId,
    };
  }
}
