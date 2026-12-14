import { parse as parseYaml } from "yaml";
import { z } from "zod";
import {
  type DecisionPolarity,
  DecisionPolaritySchema,
  type SectionKind,
  SectionKindSchema,
  SlugSchema,
} from "../schemas";
import accurateDatesYaml from "./accurate-dates.yaml?raw";
import noInventedFactsYaml from "./no-invented-facts.yaml?raw";
import noJobFunctionExaggerationYaml from "./no-job-function-exaggeration.yaml?raw";
import supportedMetricsClaimsYaml from "./supported-metrics-claims.yaml?raw";
import supportedSkillsToolsYaml from "./supported-skills-tools.yaml?raw";

export const BuiltinFidelityCheckSchema = z.object({
  id: SlugSchema,
  appliesTo: z.union([z.literal("all"), z.array(SectionKindSchema).min(1)]),
  polarity: DecisionPolaritySchema,
  description: z.string().min(1),
  instructions: z.string().min(1),
  trueDescription: z.string().min(1),
  falseDescription: z.string().min(1),
});

export interface BuiltinFidelityCheckDefinition {
  readonly id: string;
  readonly appliesTo: "all" | readonly SectionKind[];
  readonly polarity: DecisionPolarity;
  readonly description: string;
  readonly instructions: string;
  readonly trueDescription: string;
  readonly falseDescription: string;
}

function parseBuiltinFidelityCheck(
  rawYaml: string,
): BuiltinFidelityCheckDefinition {
  return BuiltinFidelityCheckSchema.parse(parseYaml(rawYaml));
}

export const BUILTIN_FIDELITY_CHECKS: readonly BuiltinFidelityCheckDefinition[] =
  [
    parseBuiltinFidelityCheck(accurateDatesYaml),
    parseBuiltinFidelityCheck(noJobFunctionExaggerationYaml),
    parseBuiltinFidelityCheck(supportedMetricsClaimsYaml),
    parseBuiltinFidelityCheck(supportedSkillsToolsYaml),
    parseBuiltinFidelityCheck(noInventedFactsYaml),
  ];
