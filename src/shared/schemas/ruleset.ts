import { z } from "zod";
import { SlugSchema } from "./common";
import { SectionOrderKeySchema } from "./cv";

export const DecisionPolaritySchema = z.enum(["positive", "negative"]);

export const RuleScopeSchema = z.enum(["cv", "section"]);

export const FuzzyRuleSchema = z
  .object({
    id: SlugSchema,
    description: z.string().min(1),
    criterion: z.string().min(1),
    trueDescription: z.string().min(1).optional(),
    falseDescription: z.string().min(1).optional(),
    polarity: DecisionPolaritySchema.default("positive"),
    scope: RuleScopeSchema.default("cv"),
    autoReviseThreshold: z.number().min(0).max(1).default(0.25),
    passThreshold: z.number().min(0).max(1).default(0.75),
  })
  .superRefine((rule, ctx) => {
    if (rule.autoReviseThreshold > rule.passThreshold) {
      ctx.addIssue({
        code: "custom",
        path: ["autoReviseThreshold"],
        message: "autoReviseThreshold must be <= passThreshold",
      });
    }
  });

export const FidelityRuleOverrideSchema = z
  .object({
    enabled: z.boolean().optional(),
    autoReviseThreshold: z.number().min(0).max(1).optional(),
    passThreshold: z.number().min(0).max(1).optional(),
  })
  .superRefine((override, ctx) => {
    if (
      override.autoReviseThreshold !== undefined &&
      override.passThreshold !== undefined &&
      override.autoReviseThreshold > override.passThreshold
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["autoReviseThreshold"],
        message: "autoReviseThreshold must be <= passThreshold",
      });
    }
  });

export const FidelityChecksConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    defaultAutoReviseThreshold: z.number().min(0).max(1).default(0.25),
    defaultPassThreshold: z.number().min(0).max(1).default(0.75),
    overrides: z.record(SlugSchema, FidelityRuleOverrideSchema).optional(),
  })
  .superRefine((config, ctx) => {
    if (config.defaultAutoReviseThreshold > config.defaultPassThreshold) {
      ctx.addIssue({
        code: "custom",
        path: ["defaultAutoReviseThreshold"],
        message: "defaultAutoReviseThreshold must be <= defaultPassThreshold",
      });
    }
  });

export const DeterministicRulesSchema = z.object({
  maxPages: z.number().int().positive().optional(),
  requiredSections: z.array(SectionOrderKeySchema).optional(),
  strictDateFidelity: z.boolean().optional(),
});

export const RulesetSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().min(1).optional(),
    template: z.string().min(1).default("generic"),
    maxTurns: z.number().int().min(1).max(6).default(3),
    defaultSectionOrder: z.array(SectionOrderKeySchema).optional(),
    directives: z.string().min(1),
    deterministicRules: DeterministicRulesSchema.default({}),
    fidelityChecks: FidelityChecksConfigSchema.default({
      enabled: true,
      defaultAutoReviseThreshold: 0.25,
      defaultPassThreshold: 0.75,
    }),
    fuzzyRules: z.array(FuzzyRuleSchema).optional(),
  })
  .superRefine((ruleset, ctx) => {
    if (!ruleset.fuzzyRules) {
      return;
    }

    const seen = new Set<string>();
    for (let i = 0; i < ruleset.fuzzyRules.length; i++) {
      const rule = ruleset.fuzzyRules[i];
      if (!rule) {
        continue;
      }
      if (seen.has(rule.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["fuzzyRules", i, "id"],
          message: `Duplicate fuzzy rule id "${rule.id}"`,
        });
      } else {
        seen.add(rule.id);
      }
    }
  });

export type DecisionPolarity = z.infer<typeof DecisionPolaritySchema>;
export type RuleScope = z.infer<typeof RuleScopeSchema>;
export type FuzzyRule = z.infer<typeof FuzzyRuleSchema>;
export type FidelityRuleOverride = z.infer<typeof FidelityRuleOverrideSchema>;
export type FidelityChecksConfig = z.infer<typeof FidelityChecksConfigSchema>;
export type DeterministicRules = z.infer<typeof DeterministicRulesSchema>;
export type Ruleset = z.infer<typeof RulesetSchema>;
export type RulesetInput = z.input<typeof RulesetSchema>;
export type RulesetRecord = {
  id: string;
  data: Ruleset;
};
