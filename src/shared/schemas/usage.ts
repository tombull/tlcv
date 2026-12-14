import { z } from "zod";

export const GenerativeLlmRoleSchema = z.enum(["intake", "draft", "judge"]);

export const LlmRoleSchema = z.enum(["intake", "draft", "judge", "decision"]);

export const GenerativeLlmProviderIdSchema = z.enum([
  "anthropic",
  "openai",
  "google",
  "openai-compatible",
]);

export const DecisionProviderIdSchema = z.enum([
  "google-decisions",
  "typesafe",
]);

export const LlmProviderIdSchema = z.enum([
  "anthropic",
  "openai",
  "google",
  "openai-compatible",
  "google-decisions",
  "typesafe",
]);

export const LlmCostSourceSchema = z.enum(["provider", "estimated", "unknown"]);

export const LlmUsageRangeSchema = z.enum(["today", "month", "all"]);

export const LlmUsageEventSchema = z.object({
  id: z.string().min(1),
  timestamp: z.iso.datetime(),
  role: LlmRoleSchema,
  operation: z.string().min(1),
  provider: LlmProviderIdSchema,
  modelId: z.string().min(1),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative(),
  estimatedCostUsd: z.number().nonnegative().nullable(),
  costSource: LlmCostSourceSchema,
  durationMs: z.number().int().nonnegative(),
});

export const LlmUsageBucketSchema = z.object({
  calls: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  estimatedCostUsd: z.number().nonnegative(),
  hasUnpricedCalls: z.boolean(),
});

export const LlmBudgetStatusSchema = z.object({
  monthlyLimitUsd: z.number().positive().optional(),
  monthSpendUsd: z.number().nonnegative(),
  percentUsed: z.number().nonnegative().optional(),
  status: z.enum(["ok", "warning", "exceeded", "unset"]),
});

export const LlmUsageSummarySchema = z.object({
  range: LlmUsageRangeSchema,
  totalCalls: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  estimatedCostUsd: z.number().nonnegative(),
  hasUnpricedCalls: z.boolean(),
  byRole: z.record(z.string(), LlmUsageBucketSchema),
  byModel: z.record(z.string(), LlmUsageBucketSchema),
  byOperation: z.record(z.string(), LlmUsageBucketSchema),
  recentEvents: z.array(LlmUsageEventSchema),
  budget: LlmBudgetStatusSchema,
});

export type GenerativeLlmRole = z.infer<typeof GenerativeLlmRoleSchema>;
export type LlmRole = z.infer<typeof LlmRoleSchema>;
export type GenerativeLlmProviderId = z.infer<
  typeof GenerativeLlmProviderIdSchema
>;
export type DecisionProviderId = z.infer<typeof DecisionProviderIdSchema>;
export type LlmProviderId = z.infer<typeof LlmProviderIdSchema>;
export type LlmCostSource = z.infer<typeof LlmCostSourceSchema>;
export type LlmUsageRange = z.infer<typeof LlmUsageRangeSchema>;
export type LlmUsageEvent = z.infer<typeof LlmUsageEventSchema>;
export type LlmUsageBucket = z.infer<typeof LlmUsageBucketSchema>;
export type LlmBudgetStatus = z.infer<typeof LlmBudgetStatusSchema>;
export type LlmUsageSummary = z.infer<typeof LlmUsageSummarySchema>;
