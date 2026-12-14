import { z } from "zod";
import { SlugSchema } from "./common";
import { CvDocumentSchema } from "./cv";
import { DecisionPolaritySchema } from "./ruleset";

export const GenerateCvRequestSchema = z.object({
  rulesetId: SlugSchema,
  request: z.string().trim().min(1).max(50_000),
  adHocDirectives: z.string().trim().max(10_000).optional(),
  templateId: z.string().min(1).optional(),
  maxTurns: z.number().int().min(1).max(6).optional(),
});

export const SectionKindSchema = z.enum([
  "cv",
  "header",
  "summary",
  "skills",
  "experience",
  "earlierCareer",
  "projects",
  "education",
  "certifications",
  "custom",
]);

export const SectionRefSchema = z.object({
  kind: SectionKindSchema,
  index: z.number().int().nonnegative().optional(),
  customId: z.string().min(1).optional(),
  label: z.string().min(1),
});

export const DeterministicCheckIdSchema = z.enum([
  "schema-valid",
  "max-pages",
  "required-sections",
  "strict-date-fidelity",
]);

export const DeterministicCheckResultSchema = z.object({
  id: DeterministicCheckIdSchema,
  label: z.string().min(1),
  passed: z.boolean(),
  message: z.string(),
  details: z.array(z.string()).default([]),
});

export const EvaluationBandSchema = z.enum(["fail", "review", "pass"]);

export const EvaluatorKindSchema = z.enum(["decision-model", "judge-fallback"]);

export const DecisionFindingSchema = z.object({
  id: z.string().min(1),
  category: z.enum(["fidelity", "fuzzy"]),
  ruleId: z.string().min(1),
  question: z.string().min(1),
  description: z.string().min(1),
  polarity: DecisionPolaritySchema,
  sectionRef: SectionRefSchema,
  sourcePaths: z.array(z.string()),
  rawNoul: z.number().min(0).max(1),
  passScore: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1).optional(),
  autoReviseThreshold: z.number().min(0).max(1),
  passThreshold: z.number().min(0).max(1),
  band: EvaluationBandSchema,
  evaluatorKind: EvaluatorKindSchema,
  rationale: z.string().optional(),
});

export const TurnEvaluationCountsSchema = z.object({
  deterministicFailed: z.number().int().nonnegative(),
  decisionFailed: z.number().int().nonnegative(),
  decisionReview: z.number().int().nonnegative(),
  decisionPassed: z.number().int().nonnegative(),
});

export const TurnEvaluationSchema = z.object({
  pageCount: z.number().int().positive(),
  deterministicChecks: z.array(DeterministicCheckResultSchema),
  decisionFindings: z.array(DecisionFindingSchema),
  counts: TurnEvaluationCountsSchema,
  autoRevisionNeeded: z.boolean(),
});

export const TurnUsageSummarySchema = z.object({
  calls: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  estimatedCostUsd: z.number().nonnegative().nullable(),
  hasUnpricedCalls: z.boolean(),
  durationMs: z.number().int().nonnegative(),
});

export const GenerationTurnSnapshotSchema = z.object({
  turnIndex: z.number().int().min(1),
  cv: CvDocumentSchema,
  evaluation: TurnEvaluationSchema,
  usage: TurnUsageSummarySchema,
  revisedFromIssues: z.array(z.string()),
});

export const GenerateSseEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("run:start"),
    runId: z.string().min(1),
    rulesetId: SlugSchema,
    templateId: z.string().min(1),
    maxTurns: z.number().int().min(1).max(6),
    draftModel: z.string().min(1),
    evaluatorMode: EvaluatorKindSchema,
    evaluatorModel: z.string().min(1),
  }),
  z.object({
    type: z.literal("turn:drafting"),
    turnIndex: z.number().int().min(1),
    mode: z.enum(["draft", "revise"]),
    issueCount: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("turn:drafted"),
    turnIndex: z.number().int().min(1),
    cv: CvDocumentSchema,
    draftUsage: TurnUsageSummarySchema,
  }),
  z.object({
    type: z.literal("turn:evaluating"),
    turnIndex: z.number().int().min(1),
    sectionCallCount: z.number().int().nonnegative(),
    fuzzyRuleCount: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("turn:evaluated"),
    turn: GenerationTurnSnapshotSchema,
  }),
  z.object({
    type: z.literal("run:complete"),
    runId: z.string().min(1),
    status: z.enum(["passed", "max_turns_reached", "aborted"]),
    bestTurnIndex: z.number().int().min(0),
    totalTurns: z.number().int().min(0),
    totalUsage: TurnUsageSummarySchema,
  }),
  z.object({
    type: z.literal("run:error"),
    message: z.string().min(1),
    code: z.string().min(1).optional(),
    turnIndex: z.number().int().min(1).optional(),
  }),
]);

export type GenerateCvRequest = z.infer<typeof GenerateCvRequestSchema>;
export type SectionKind = z.infer<typeof SectionKindSchema>;
export type SectionRef = z.infer<typeof SectionRefSchema>;
export type DeterministicCheckId = z.infer<typeof DeterministicCheckIdSchema>;
export type DeterministicCheckResult = z.infer<
  typeof DeterministicCheckResultSchema
>;
export type EvaluationBand = z.infer<typeof EvaluationBandSchema>;
export type EvaluatorKind = z.infer<typeof EvaluatorKindSchema>;
export type DecisionFinding = z.infer<typeof DecisionFindingSchema>;
export type TurnEvaluationCounts = z.infer<typeof TurnEvaluationCountsSchema>;
export type TurnEvaluation = z.infer<typeof TurnEvaluationSchema>;
export type TurnUsageSummary = z.infer<typeof TurnUsageSummarySchema>;
export type GenerationTurnSnapshot = z.infer<
  typeof GenerationTurnSnapshotSchema
>;
export type GenerateSseEvent = z.infer<typeof GenerateSseEventSchema>;
