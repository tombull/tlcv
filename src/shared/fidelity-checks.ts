import type { DecisionPolarity, SectionKind } from "./schemas";

export interface BuiltinFidelityCheckDefinition {
  readonly id: string;
  readonly appliesTo: "all" | readonly SectionKind[];
  readonly polarity: DecisionPolarity;
  readonly description: string;
  readonly instructions: string;
  readonly trueDescription: string;
  readonly falseDescription: string;
}

export const BUILTIN_FIDELITY_CHECKS: readonly BuiltinFidelityCheckDefinition[] =
  [
    {
      id: "accurate-dates",
      appliesTo: [
        "experience",
        "earlierCareer",
        "education",
        "certifications",
        "projects",
      ],
      polarity: "positive",
      description:
        "All dates and date ranges are factually consistent with source career files.",
      instructions:
        "Are all dates and date ranges in this CV section factually consistent with the source career files?",
      trueDescription:
        "Every start date, end date, year, or range matches or accurately summarizes the source files.",
      falseDescription:
        "Any date is altered, extended, fabricated, or contradicts the source files.",
    },
    {
      id: "no-job-function-exaggeration",
      appliesTo: ["experience", "earlierCareer", "summary", "custom"],
      polarity: "negative",
      description:
        "No unjustifiable exaggeration of job title, seniority, authority, or job function.",
      instructions:
        "Does this CV section contain any unjustifiable exaggeration of job title, seniority, authority, or job function compared to the source career files?",
      trueDescription:
        "The section inflates scope, leadership authority, title, or ownership beyond what the source files reasonably support.",
      falseDescription:
        "Framing is faithful to the candidate's actual role and scope (concise polishing is acceptable).",
    },
    {
      id: "supported-metrics-claims",
      appliesTo: ["experience", "summary", "projects", "custom"],
      polarity: "positive",
      description:
        "All concrete metrics, numbers, scale claims, and outcomes are supported by source files.",
      instructions:
        "Are all concrete metrics, numbers, scale claims, and outcomes in this CV section supported by the source career files?",
      trueDescription:
        "Every number, percentage, team size, revenue/latency figure, or outcome traces back to the source files (or no specific metrics are claimed).",
      falseDescription:
        "One or more metrics or outcomes appear invented or materially distorted.",
    },
    {
      id: "supported-skills-tools",
      appliesTo: ["experience", "skills", "projects", "summary"],
      polarity: "positive",
      description:
        "All technologies, tools, methodologies, and skills mentioned are supported by source files.",
      instructions:
        "Are all technologies, tools, methodologies, and skills mentioned in this CV section supported by the source career files?",
      trueDescription:
        "Every listed skill, language, framework, or platform appears in or is directly evidenced by the source files.",
      falseDescription:
        "Unmentioned or fabricated skills/technologies are claimed.",
    },
    {
      id: "no-invented-facts",
      appliesTo: "all",
      polarity: "negative",
      description:
        "No companies, projects, awards, degrees, certifications, or factual claims absent from source files.",
      instructions:
        "Does this CV section introduce any companies, projects, awards, degrees, certifications, or factual claims that are absent from the source career files?",
      trueDescription:
        "The section states concrete facts, entities, or credentials not grounded in the source material.",
      falseDescription:
        "All factual assertions are grounded in the source career files.",
    },
  ];
