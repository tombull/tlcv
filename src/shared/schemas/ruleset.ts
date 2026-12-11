import { z } from "zod";
import { SlugSchema } from "./common";
import { SectionOrderKeySchema } from "./cv";

export const FuzzyRuleSchema = z.object({
  id: SlugSchema,
  description: z.string().min(1),
  criterion: z.string().min(1),
});

export const DeterministicRulesSchema = z.object({
  maxPages: z.number().int().positive().optional(),
  requiredSections: z.array(SectionOrderKeySchema).optional(),
  strictDateFidelity: z.boolean().optional(),
});

export const RulesetSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1).optional(),
  template: z.string().min(1).default("generic"),
  defaultSectionOrder: z.array(SectionOrderKeySchema).optional(),
  directives: z.string().min(1),
  deterministicRules: DeterministicRulesSchema.default({}),
  fuzzyRules: z.array(FuzzyRuleSchema).optional(),
});

export type FuzzyRule = z.infer<typeof FuzzyRuleSchema>;
export type DeterministicRules = z.infer<typeof DeterministicRulesSchema>;
export type Ruleset = z.infer<typeof RulesetSchema>;
export type RulesetRecord = {
  id: string;
  data: Ruleset;
};
