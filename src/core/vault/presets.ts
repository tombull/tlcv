import { type Ruleset, RulesetSchema } from "../../shared/schemas";

export interface StarterRulesetPreset {
  id: string;
  data: Ruleset;
}

export const STARTER_RULESET_PRESETS: readonly StarterRulesetPreset[] = [
  {
    id: "principal-2p",
    data: RulesetSchema.parse({
      name: "Principal Engineer (2-Page)",
      description:
        "Balanced 2-page executive/principal technical CV emphasizing systems architecture, leadership impact, and compressed earlier career history.",
      template: "generic",
      maxTurns: 3,
      defaultSectionOrder: [
        "summary",
        "skills",
        "experience",
        "earlierCareer",
        "projects",
        "education",
        "certifications",
      ],
      directives: [
        "Target a crisp, scannable 2-page CV suitable for Principal Engineer, Staff+ Architect, or VP/Head of Engineering roles.",
        "- Prioritize concrete, quantified outcomes and architectural trade-offs over generic responsibility lists.",
        "- Compress roles older than 10 years into `earlierCareer` unless directly relevant to the target opportunity.",
        "- Preserve exact dates and factual details from the career vault; never invent metrics, titles, or timelines.",
        "- Include concise clarifiers (`note`, `dateNote`) where contract-to-perm transitions or acquisitions add helpful context.",
      ].join("\n"),
      deterministicRules: {
        maxPages: 2,
        requiredSections: ["summary", "experience"],
        strictDateFidelity: true,
      },
      fuzzyRules: [
        {
          id: "impact-first-bullets",
          description:
            "Achievement bullets lead with measurable impact or concrete technical outcomes.",
          criterion:
            "At least 80% of experience achievement bullets state a specific outcome, scale metric, or concrete system change rather than passive duties.",
        },
        {
          id: "no-fluff-tone",
          description:
            "Direct, grounded, principal-level voice without buzzword padding.",
          criterion:
            'Summary and role descriptions avoid empty clichés (e.g. "passionate rockstar", "synergy") and remain specific to the candidate\'s actual work.',
        },
        {
          id: "jd-alignment",
          description:
            "Key requirements in the target request are addressed honestly using real vault experience.",
          criterion:
            "The CV foregrounds relevant experience, skills, and outcomes matching the target request without fabricating unsupported qualifications.",
        },
      ],
    }),
  },
  {
    id: "executive-1p",
    data: RulesetSchema.parse({
      name: "Executive Summary (1-Page)",
      description:
        "High-signal 1-page executive brief for VP, Director, CTO, and Head of Engineering roles emphasizing strategic scope and business outcomes.",
      template: "executive-navy",
      maxTurns: 3,
      defaultSectionOrder: [
        "summary",
        "experience",
        "earlierCareer",
        "skills",
        "education",
      ],
      directives: [
        "Target a tight, executive-ready 1-page CV for VP, Director, CTO, or Head of Engineering opportunities.",
        "- Lead with strategic scope, organizational scale, budget/delivery outcomes, and cross-functional impact.",
        "- Keep recent experience roles focused on 2–3 high-impact bullets each; omit low-level implementation trivia.",
        "- Aggressively compress older roles into `earlierCareer` to preserve clean 1-page density and whitespace.",
        "- Preserve exact dates and factual details from the career vault; never invent metrics, titles, or timelines.",
      ].join("\n"),
      deterministicRules: {
        maxPages: 1,
        requiredSections: ["summary", "experience"],
        strictDateFidelity: true,
      },
      fuzzyRules: [
        {
          id: "executive-framing",
          description:
            "Framing emphasizes strategic leadership, org/delivery outcomes, and business impact.",
          criterion:
            "The summary and experience bullets consistently highlight strategic scope, organizational impact, and executive-level outcomes rather than day-to-day tactical tasks.",
        },
        {
          id: "concise-1p-density",
          description:
            "Tight, high-signal 1-page density with concise bullets and minimal repetition.",
          criterion:
            "Every bullet is concise and non-redundant, with recent roles limited to 2–3 high-impact bullets and earlier roles compressed appropriately for a 1-page brief.",
        },
        {
          id: "jd-alignment",
          description:
            "Key requirements in the target request are addressed honestly using real vault experience.",
          criterion:
            "The CV foregrounds relevant leadership scope, domain experience, and outcomes matching the target request without fabricating unsupported qualifications.",
        },
      ],
    }),
  },
  {
    id: "advisory-creative",
    data: RulesetSchema.parse({
      name: "Advisory / Consulting / Portfolio Bio",
      description:
        "Narrative-driven 2-page advisory, fractional, or portfolio CV highlighting engagements, perspective, and domain expertise.",
      template: "editorial-slate",
      maxTurns: 3,
      directives: [
        "Target a thoughtful, narrative-forward 2-page CV suitable for fractional leadership, technical advisory, consulting, or portfolio engagements.",
        "- Encourage clear narrative positioning in the summary and role descriptions that connects past engagements to client/board value.",
        "- Use optional `customSections` where genuinely supported by the vault (e.g. a `prose` leadership philosophy, `cards` for selected engagements or speaking, or `keyValue` advisory domains).",
        "- Tailor storytelling to the target engagement while remaining grounded and strictly factual—never exaggerate authority, outcomes, or credentials.",
        "- Preserve exact dates and factual details from the career vault.",
      ].join("\n"),
      deterministicRules: {
        maxPages: 2,
        requiredSections: ["summary", "experience"],
        strictDateFidelity: true,
      },
      fuzzyRules: [
        {
          id: "advisory-positioning",
          description:
            "Positioning clearly communicates advisory/consulting value, domain depth, and engagement impact.",
          criterion:
            "The CV frames the candidate's experience around clear problem domains, strategic engagements, and tangible outcomes relevant to advisory or consulting work.",
        },
        {
          id: "authentic-voice",
          description:
            "Distinct, grounded, human voice free of generic corporate jargon or hype.",
          criterion:
            "Narrative sections and bullets read as authentic, specific, and understated rather than inflated or cliché-ridden.",
        },
        {
          id: "jd-alignment",
          description:
            "Key requirements in the target request are addressed honestly using real vault experience.",
          criterion:
            "The CV foregrounds relevant experience, advisory domains, and outcomes matching the target request without fabricating unsupported qualifications.",
        },
      ],
    }),
  },
];
