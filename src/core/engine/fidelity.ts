import {
  BUILTIN_FIDELITY_CHECKS,
  type BuiltinFidelityCheckDefinition,
} from "../../shared/fidelity-checks";
import type {
  CvDocument,
  DecisionFinding,
  DecisionPolarity,
  EvaluationBand,
  LlmUsageEvent,
  Ruleset,
  SectionRef,
} from "../../shared/schemas";
import type { DecisionModel, DecisionNoulQuestion } from "../decision/types";
import type { UsageTracker } from "../llm/usage";
import {
  buildSectionSources,
  type SectionEvaluationTarget,
  serializeCvAsText,
  type VaultSnapshotData,
} from "./source-matcher";

export { BUILTIN_FIDELITY_CHECKS, type BuiltinFidelityCheckDefinition };

export interface RunDecisionEvaluationsParams {
  cv: CvDocument;
  ruleset: Ruleset;
  request: string;
  adHocDirectives?: string;
  vaultData: VaultSnapshotData;
  fullVaultContext: string;
  decisionModel: DecisionModel;
  usageTracker: UsageTracker;
  signal?: AbortSignal;
}

export interface RunDecisionEvaluationsResult {
  findings: DecisionFinding[];
  usageEvents: LlmUsageEvent[];
  sectionCallCount: number;
  fuzzyRuleCount: number;
}

interface PlannedQuestionSpec {
  batchKey: string;
  category: "fidelity" | "fuzzy";
  ruleId: string;
  question: string;
  description: string;
  polarity: DecisionPolarity;
  autoReviseThreshold: number;
  passThreshold: number;
  noulQuestion: DecisionNoulQuestion;
}

interface PlannedSectionTask {
  target: SectionEvaluationTarget;
  questions: PlannedQuestionSpec[];
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

export function classifyNoulScore(
  rawNoul: number,
  polarity: DecisionPolarity,
  autoReviseThreshold: number,
  passThreshold: number,
): { passScore: number; band: EvaluationBand } {
  const clampedRaw = clamp01(rawNoul);
  const passScore = clamp01(
    polarity === "positive" ? clampedRaw : 1 - clampedRaw,
  );
  const band: EvaluationBand =
    passScore < autoReviseThreshold
      ? "fail"
      : passScore < passThreshold
        ? "review"
        : "pass";

  return { passScore, band };
}

function sectionRefIdSegment(sectionRef: SectionRef): string {
  if (sectionRef.kind === "experience") {
    return `experience[${sectionRef.index ?? 0}]`;
  }
  if (sectionRef.kind === "custom") {
    return `custom:${sectionRef.customId ?? sectionRef.index ?? 0}`;
  }
  return sectionRef.kind;
}

function buildPlannedTasks(
  cv: CvDocument,
  ruleset: Ruleset,
  vaultData: VaultSnapshotData,
  fullVaultContext: string,
): {
  sectionTasks: PlannedSectionTask[];
  cvQuestions: PlannedQuestionSpec[];
} {
  const targets = buildSectionSources(cv, vaultData, fullVaultContext);
  const fidelityCfg = ruleset.fidelityChecks;
  const fuzzyRules = ruleset.fuzzyRules ?? [];
  const sectionFuzzyRules = fuzzyRules.filter(
    (rule) => rule.scope === "section",
  );
  const cvFuzzyRules = fuzzyRules.filter((rule) => rule.scope === "cv");

  const sectionTasks: PlannedSectionTask[] = [];

  for (const target of targets) {
    const questions: PlannedQuestionSpec[] = [];

    if (fidelityCfg.enabled) {
      for (const check of BUILTIN_FIDELITY_CHECKS) {
        if (
          check.appliesTo !== "all" &&
          !check.appliesTo.includes(target.sectionRef.kind)
        ) {
          continue;
        }

        const override = fidelityCfg.overrides?.[check.id];
        if (override?.enabled === false) {
          continue;
        }

        const autoReviseThreshold =
          override?.autoReviseThreshold ??
          fidelityCfg.defaultAutoReviseThreshold;
        const passThreshold =
          override?.passThreshold ?? fidelityCfg.defaultPassThreshold;

        questions.push({
          batchKey: `fidelity:${check.id}`,
          category: "fidelity",
          ruleId: check.id,
          question: check.instructions,
          description: check.description,
          polarity: check.polarity,
          autoReviseThreshold,
          passThreshold,
          noulQuestion: {
            type: "noul",
            instructions: check.instructions,
            trueDescription: check.trueDescription,
            falseDescription: check.falseDescription,
          },
        });
      }
    }

    for (const rule of sectionFuzzyRules) {
      questions.push({
        batchKey: `fuzzy:${rule.id}`,
        category: "fuzzy",
        ruleId: rule.id,
        question: rule.criterion,
        description: rule.description,
        polarity: rule.polarity,
        autoReviseThreshold: rule.autoReviseThreshold,
        passThreshold: rule.passThreshold,
        noulQuestion: {
          type: "noul",
          instructions: rule.criterion,
          ...(rule.trueDescription
            ? { trueDescription: rule.trueDescription }
            : {}),
          ...(rule.falseDescription
            ? { falseDescription: rule.falseDescription }
            : {}),
        },
      });
    }

    if (questions.length > 0) {
      sectionTasks.push({ target, questions });
    }
  }

  const cvQuestions: PlannedQuestionSpec[] = cvFuzzyRules.map((rule) => ({
    batchKey: `fuzzy:${rule.id}`,
    category: "fuzzy",
    ruleId: rule.id,
    question: rule.criterion,
    description: rule.description,
    polarity: rule.polarity,
    autoReviseThreshold: rule.autoReviseThreshold,
    passThreshold: rule.passThreshold,
    noulQuestion: {
      type: "noul",
      instructions: rule.criterion,
      ...(rule.trueDescription
        ? { trueDescription: rule.trueDescription }
        : {}),
      ...(rule.falseDescription
        ? { falseDescription: rule.falseDescription }
        : {}),
    },
  }));

  return { sectionTasks, cvQuestions };
}

export function countPlannedDecisionCalls(
  cv: CvDocument,
  ruleset: Ruleset,
  vaultData: VaultSnapshotData,
  fullVaultContext: string,
): { sectionCallCount: number; fuzzyRuleCount: number } {
  const { sectionTasks, cvQuestions } = buildPlannedTasks(
    cv,
    ruleset,
    vaultData,
    fullVaultContext,
  );
  return {
    sectionCallCount: sectionTasks.length,
    fuzzyRuleCount: cvQuestions.length,
  };
}

function buildSectionDecisionContext(target: SectionEvaluationTarget): string {
  return [
    "## Source Career Files",
    target.sourceContext,
    "",
    `## Written CV Section (${target.sectionRef.label})`,
    target.sectionText,
  ].join("\n");
}

function buildWholeCvDecisionContext(params: {
  cv: CvDocument;
  ruleset: Ruleset;
  request: string;
  adHocDirectives?: string;
}): string {
  const parts: string[] = [`## Target Request\n${params.request.trim()}`];

  if (params.adHocDirectives?.trim()) {
    parts.push(`## Ad-hoc Directives\n${params.adHocDirectives.trim()}`);
  }

  parts.push(
    `## Ruleset Directives (${params.ruleset.name})\n${params.ruleset.directives.trim()}`,
  );
  parts.push(`## Full Written CV\n${serializeCvAsText(params.cv)}`);

  return parts.join("\n\n");
}

export async function runDecisionEvaluations(
  params: RunDecisionEvaluationsParams,
): Promise<RunDecisionEvaluationsResult> {
  const { sectionTasks, cvQuestions } = buildPlannedTasks(
    params.cv,
    params.ruleset,
    params.vaultData,
    params.fullVaultContext,
  );

  const executeBatch = async (input: {
    isWholeCv: boolean;
    context: string;
    sectionRef: SectionRef;
    sourcePaths: string[];
    questions: PlannedQuestionSpec[];
  }): Promise<{ findings: DecisionFinding[]; usageEvent: LlmUsageEvent }> => {
    const questionMap: Record<string, DecisionNoulQuestion> = {};
    for (const q of input.questions) {
      questionMap[q.batchKey] = q.noulQuestion;
    }

    const result = await params.decisionModel.evaluate({
      context: input.context,
      questions: questionMap,
      signal: params.signal,
    });

    const usageEvent = await params.usageTracker.record({
      role: result.evaluatorKind === "decision-model" ? "decision" : "judge",
      operation: input.isWholeCv ? "cv-fuzzy-check" : "cv-fidelity-check",
      provider: result.provider,
      modelId: result.modelId,
      usage: {
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
      },
      providerMetadata:
        result.usage.providerReportedCostUsd !== undefined
          ? { provider: { cost: result.usage.providerReportedCostUsd } }
          : undefined,
      durationMs: result.usage.durationMs,
    });

    const sectionSegment = sectionRefIdSegment(input.sectionRef);
    const findings: DecisionFinding[] = [];

    for (const q of input.questions) {
      const answer = result.answers[q.batchKey];
      if (!answer) {
        throw new Error(
          `Decision evaluator "${result.provider}:${result.modelId}" did not return an answer for "${q.batchKey}"`,
        );
      }

      const rawNoul = clamp01(answer.noul);
      const { passScore, band } = classifyNoulScore(
        rawNoul,
        q.polarity,
        q.autoReviseThreshold,
        q.passThreshold,
      );

      findings.push({
        id: `${q.category}:${sectionSegment}:${q.ruleId}`,
        category: q.category,
        ruleId: q.ruleId,
        question: q.question,
        description: q.description,
        polarity: q.polarity,
        sectionRef: input.sectionRef,
        sourcePaths: input.sourcePaths,
        rawNoul,
        passScore,
        ...(answer.confidence !== undefined
          ? { confidence: clamp01(answer.confidence) }
          : {}),
        autoReviseThreshold: q.autoReviseThreshold,
        passThreshold: q.passThreshold,
        band,
        evaluatorKind: result.evaluatorKind,
        ...(answer.rationale ? { rationale: answer.rationale } : {}),
      });
    }

    return { findings, usageEvent };
  };

  const promises: Array<
    Promise<{ findings: DecisionFinding[]; usageEvent: LlmUsageEvent }>
  > = sectionTasks.map((task) =>
    executeBatch({
      isWholeCv: false,
      context: buildSectionDecisionContext(task.target),
      sectionRef: task.target.sectionRef,
      sourcePaths: task.target.sourcePaths,
      questions: task.questions,
    }),
  );

  if (cvQuestions.length > 0) {
    promises.push(
      executeBatch({
        isWholeCv: true,
        context: buildWholeCvDecisionContext({
          cv: params.cv,
          ruleset: params.ruleset,
          request: params.request,
          adHocDirectives: params.adHocDirectives,
        }),
        sectionRef: { kind: "cv", label: "Whole CV" },
        sourcePaths: [],
        questions: cvQuestions,
      }),
    );
  }

  const batchResults = await Promise.all(promises);

  const findings: DecisionFinding[] = [];
  const usageEvents: LlmUsageEvent[] = [];
  for (const batch of batchResults) {
    findings.push(...batch.findings);
    usageEvents.push(batch.usageEvent);
  }

  return {
    findings,
    usageEvents,
    sectionCallCount: sectionTasks.length,
    fuzzyRuleCount: cvQuestions.length,
  };
}
