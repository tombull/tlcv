import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { STARTER_RULESET_PRESETS } from "../src/core/vault/presets";
import {
  comparePartialDates,
  comparePartialDatesDesc,
  formatDateRange,
  formatPartialDate,
} from "../src/shared/dates";
import { BUILTIN_FIDELITY_CHECKS } from "../src/shared/fidelity-checks";
import {
  CustomSectionSchema,
  CvDocumentSchema,
  DecisionFindingSchema,
  EntryFrontmatterSchema,
  FidelityChecksConfigSchema,
  FidelityRuleOverrideSchema,
  FuzzyRuleSchema,
  GenerateCvRequestSchema,
  GenerateSseEventSchema,
  OutputMetaSchema,
  PartialDateSchema,
  ProfileSchema,
  RoleFrontmatterSchema,
  RulesetSchema,
} from "../src/shared/schemas";

const EXAMPLE_ROOT = path.resolve(process.cwd(), "data.example");

describe("PartialDateSchema and deterministic dates", () => {
  it("accepts valid YYYY and YYYY-MM values", () => {
    expect(PartialDateSchema.safeParse("2021-03").success).toBe(true);
    expect(PartialDateSchema.safeParse("2015").success).toBe(true);
    expect(PartialDateSchema.safeParse("1999-12").success).toBe(true);
    expect(PartialDateSchema.safeParse("2020-01").success).toBe(true);
  });

  it("rejects invalid partial dates", () => {
    const invalid = [
      "",
      "21",
      "2021-00",
      "2021-13",
      "2021-3",
      "2021-03-15",
      "Mar 2021",
      "Around 2018",
    ];
    for (const value of invalid) {
      expect(PartialDateSchema.safeParse(value).success, value).toBe(false);
    }
  });

  it("formats partial dates deterministically without locale dependencies", () => {
    expect(formatPartialDate("2021-03")).toBe("Mar 2021");
    expect(formatPartialDate("2021-01")).toBe("Jan 2021");
    expect(formatPartialDate("2021-12")).toBe("Dec 2021");
    expect(formatPartialDate("2015")).toBe("2015");
    expect(formatPartialDate("2021-03", "iso")).toBe("2021-03");
    expect(formatPartialDate("2015", "iso")).toBe("2015");
  });

  it("formats date ranges with en-dash and Present fallback", () => {
    expect(formatDateRange("2021-03")).toBe("Mar 2021 – Present");
    expect(formatDateRange("2015-06", "2021-02")).toBe("Jun 2015 – Feb 2021");
    expect(formatDateRange("2009", "2015")).toBe("2009 – 2015");
    expect(formatDateRange("2021-03", undefined, "iso")).toBe(
      "2021-03 – Present",
    );
  });

  it("compares partial dates chronologically in ascending and descending order", () => {
    const dates = ["2021-03", "2015-06", "2015", "2015-01", "2021-03"];
    const asc = [...dates].sort(comparePartialDates);
    expect(asc).toEqual(["2015", "2015-01", "2015-06", "2021-03", "2021-03"]);

    const desc = [...dates].sort(comparePartialDatesDesc);
    expect(desc).toEqual(["2021-03", "2021-03", "2015-06", "2015-01", "2015"]);
  });
});

describe("CvDocumentSchema and sample-full/cv.json", () => {
  it("validates data.example/outputs/sample-full/cv.json cleanly", () => {
    const raw = readFileSync(
      path.join(EXAMPLE_ROOT, "outputs/sample-full/cv.json"),
      "utf-8",
    );
    const parsed = CvDocumentSchema.safeParse(JSON.parse(raw));
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.header.fullName).toBe("Samantha Example");
      expect(parsed.data.experience).toHaveLength(2);
      expect(parsed.data.customSections).toHaveLength(6);
      expect(parsed.data.sectionOrder).toContain("custom:point-of-view");
    }
  });

  it("validates all 4 customSections discriminated union kinds", () => {
    const validSections = [
      {
        id: "pov",
        heading: "Point of View",
        kind: "prose",
        pullQuote: "Simplicity scales.",
        body: "Delete unnecessary abstractions.",
      },
      {
        id: "manual",
        heading: "User Manual",
        kind: "keyValue",
        intro: "How I work:",
        entries: [{ label: "Style", value: "Async-first" }],
      },
      {
        id: "proof",
        heading: "Artifacts",
        kind: "cards",
        entries: [
          {
            title: "Migration Teardown",
            badge: "Write-up",
            url: "https://example.com/teardown",
            summary: "Zero-downtime dual-write strategy.",
            takeawayLabel: "Lesson",
            takeaway: "Always run shadow parity checks.",
          },
        ],
      },
      {
        id: "talks",
        heading: "Speaking",
        kind: "list",
        items: ["ExampleConf 2024"],
      },
    ];

    for (const section of validSections) {
      expect(CustomSectionSchema.safeParse(section).success, section.kind).toBe(
        true,
      );
    }
  });

  it("rejects invalid customSections kind or missing required fields", () => {
    expect(
      CustomSectionSchema.safeParse({
        id: "bad",
        heading: "Unknown",
        kind: "table",
        rows: [],
      }).success,
    ).toBe(false);

    expect(
      CustomSectionSchema.safeParse({
        id: "empty-prose",
        heading: "Prose",
        kind: "prose",
      }).success,
    ).toBe(false);

    expect(
      CustomSectionSchema.safeParse({
        id: "empty-kv",
        heading: "KV",
        kind: "keyValue",
        entries: [],
      }).success,
    ).toBe(false);

    expect(
      CustomSectionSchema.safeParse({
        id: "empty-cards",
        heading: "Cards",
        kind: "cards",
        entries: [],
      }).success,
    ).toBe(false);

    expect(
      CustomSectionSchema.safeParse({
        id: "empty-list",
        heading: "List",
        kind: "list",
        items: [],
      }).success,
    ).toBe(false);
  });

  it("rejects duplicate customSections ids", () => {
    const doc = {
      header: {
        fullName: "Samantha Example",
        contact: { email: "samantha.example@example.com" },
      },
      experience: [
        {
          title: "Chief Widget Architect",
          company: "Example Widget Corp",
          startDate: "2021-03",
          achievements: ["Built imaginary widgets."],
        },
      ],
      customSections: [
        {
          id: "dup-id",
          heading: "First",
          kind: "prose",
          body: "First section body.",
        },
        {
          id: "dup-id",
          heading: "Second",
          kind: "list",
          items: ["Item 1"],
        },
      ],
    };

    const result = CvDocumentSchema.safeParse(doc);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some((issue) =>
          issue.message.includes('Duplicate custom section id "dup-id"'),
        ),
      ).toBe(true);
    }
  });
});

describe("Vault, Ruleset, and Output schemas", () => {
  it("validates data.example/career/profile.yaml with ProfileSchema", () => {
    const raw = readFileSync(
      path.join(EXAMPLE_ROOT, "career/profile.yaml"),
      "utf-8",
    );
    const parsed = ProfileSchema.safeParse(parseYaml(raw));
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.fullName).toBe("Samantha Example");
      expect(parsed.data.skills).toHaveLength(3);
    }
  });

  it("validates RoleFrontmatterSchema", () => {
    const valid = RoleFrontmatterSchema.safeParse({
      company: "Example Widget Corp",
      title: "Chief Widget Architect",
      startDate: "2021-03",
      dateNote: "2021–2022 contract, 2022–present perm",
      skills: ["WidgetScript", "GoMock"],
    });
    expect(valid.success).toBe(true);

    const invalid = RoleFrontmatterSchema.safeParse({
      company: "Example Widget Corp",
      title: "Widget Engineer",
      startDate: "March 2021",
    });
    expect(invalid.success).toBe(false);
  });

  it("validates EntryFrontmatterSchema with fuzzy dates and needsRefinement default", () => {
    const minimal = EntryFrontmatterSchema.parse({
      title: "Quick Note",
    });
    expect(minimal.needsRefinement).toBe(false);

    const fuzzy = EntryFrontmatterSchema.parse({
      title: "Premature Multi-Continent Active-Active Sprocket Rewrite",
      kind: "failure",
      roleIds: ["2015-pretend-media"],
      dateFuzzy: "Around 2018",
      tags: ["anti-cv"],
      needsRefinement: true,
    });
    expect(fuzzy.dateFuzzy).toBe("Around 2018");
    expect(fuzzy.needsRefinement).toBe(true);

    expect(
      EntryFrontmatterSchema.safeParse({
        title: "Bad kind",
        kind: "invalid-kind",
      }).success,
    ).toBe(false);
  });

  it("validates data.example/rulesets/principal-2p.yaml with RulesetSchema", () => {
    const raw = readFileSync(
      path.join(EXAMPLE_ROOT, "rulesets/principal-2p.yaml"),
      "utf-8",
    );
    const parsed = RulesetSchema.safeParse(parseYaml(raw));
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.template).toBe("generic");
      expect(parsed.data.maxTurns).toBe(3);
      expect(parsed.data.deterministicRules.maxPages).toBe(2);
      expect(parsed.data.fuzzyRules).toHaveLength(3);
      expect(parsed.data.fidelityChecks.enabled).toBe(true);
    }

    const withDefaults = RulesetSchema.parse({
      name: "Minimal Ruleset",
      directives: "Keep it concise.",
    });
    expect(withDefaults.template).toBe("generic");
    expect(withDefaults.maxTurns).toBe(3);
    expect(withDefaults.deterministicRules).toEqual({});
    expect(withDefaults.fidelityChecks).toEqual({
      enabled: true,
      defaultAutoReviseThreshold: 0.25,
      defaultPassThreshold: 0.75,
    });
  });

  it("validates executive-1p.yaml, advisory-creative.yaml, and STARTER_RULESET_PRESETS", () => {
    const execRaw = readFileSync(
      path.join(EXAMPLE_ROOT, "rulesets/executive-1p.yaml"),
      "utf-8",
    );
    const execParsed = RulesetSchema.safeParse(parseYaml(execRaw));
    expect(execParsed.success).toBe(true);
    if (execParsed.success) {
      expect(execParsed.data.template).toBe("executive-navy");
      expect(execParsed.data.deterministicRules.maxPages).toBe(1);
      expect(execParsed.data.maxTurns).toBe(3);
      expect(execParsed.data.fuzzyRules?.map((r) => r.id)).toEqual([
        "executive-framing",
        "concise-1p-density",
        "jd-alignment",
      ]);
    }

    const advisoryRaw = readFileSync(
      path.join(EXAMPLE_ROOT, "rulesets/advisory-creative.yaml"),
      "utf-8",
    );
    const advisoryParsed = RulesetSchema.safeParse(parseYaml(advisoryRaw));
    expect(advisoryParsed.success).toBe(true);
    if (advisoryParsed.success) {
      expect(advisoryParsed.data.template).toBe("editorial-slate");
      expect(advisoryParsed.data.deterministicRules.maxPages).toBe(2);
      expect(advisoryParsed.data.maxTurns).toBe(3);
      expect(advisoryParsed.data.fuzzyRules?.map((r) => r.id)).toEqual([
        "advisory-positioning",
        "authentic-voice",
        "jd-alignment",
      ]);
    }

    expect(STARTER_RULESET_PRESETS.map((p) => p.id)).toEqual([
      "principal-2p",
      "executive-1p",
      "advisory-creative",
    ]);
    for (const preset of STARTER_RULESET_PRESETS) {
      expect(RulesetSchema.safeParse(preset.data).success, preset.id).toBe(
        true,
      );
    }
  });

  it("rejects duplicate fuzzyRules IDs and invalid threshold orderings", () => {
    const dupResult = RulesetSchema.safeParse({
      name: "Dup Rules",
      directives: "Keep it honest.",
      fuzzyRules: [
        {
          id: "same-id",
          description: "First",
          criterion: "Criterion 1",
        },
        {
          id: "same-id",
          description: "Second",
          criterion: "Criterion 2",
        },
      ],
    });
    expect(dupResult.success).toBe(false);
    if (!dupResult.success) {
      expect(dupResult.error.issues[0]?.path).toEqual(["fuzzyRules", 1, "id"]);
    }

    const badFuzzyThreshold = FuzzyRuleSchema.safeParse({
      id: "bad-threshold",
      description: "Bad threshold",
      criterion: "Criterion",
      autoReviseThreshold: 0.8,
      passThreshold: 0.4,
    });
    expect(badFuzzyThreshold.success).toBe(false);

    const badOverrideThreshold = FidelityRuleOverrideSchema.safeParse({
      autoReviseThreshold: 0.9,
      passThreshold: 0.5,
    });
    expect(badOverrideThreshold.success).toBe(false);

    const badConfigThreshold = FidelityChecksConfigSchema.safeParse({
      defaultAutoReviseThreshold: 0.7,
      defaultPassThreshold: 0.3,
    });
    expect(badConfigThreshold.success).toBe(false);
  });

  it("validates Phase 3 generation schemas and built-in fidelity checks", () => {
    expect(BUILTIN_FIDELITY_CHECKS.map((c) => c.id)).toEqual([
      "accurate-dates",
      "no-job-function-exaggeration",
      "supported-metrics-claims",
      "supported-skills-tools",
      "no-invented-facts",
    ]);

    const req = GenerateCvRequestSchema.safeParse({
      rulesetId: "principal-2p",
      request: "  Principal Platform Engineer at Example Corp  ",
      maxTurns: 4,
    });
    expect(req.success).toBe(true);
    if (req.success) {
      expect(req.data.request).toBe(
        "Principal Platform Engineer at Example Corp",
      );
    }

    expect(
      GenerateCvRequestSchema.safeParse({
        rulesetId: "principal-2p",
        request: "   ",
      }).success,
    ).toBe(false);

    const finding = DecisionFindingSchema.safeParse({
      id: "fidelity:experience[0]:accurate-dates",
      category: "fidelity",
      ruleId: "accurate-dates",
      question: "Are all dates accurate?",
      description: "Dates match vault.",
      polarity: "positive",
      sectionRef: {
        kind: "experience",
        index: 0,
        label: "Experience #1: Chief Widget Architect",
      },
      sourcePaths: ["career/roles/2021-example-widgets.md"],
      rawNoul: 0.92,
      passScore: 0.92,
      autoReviseThreshold: 0.25,
      passThreshold: 0.75,
      band: "pass",
      evaluatorKind: "decision-model",
    });
    expect(finding.success).toBe(true);

    const startEvent = GenerateSseEventSchema.safeParse({
      type: "run:start",
      runId: "run-123",
      rulesetId: "principal-2p",
      templateId: "generic",
      maxTurns: 3,
      draftModel: "anthropic:claude-sonnet-4-5",
      evaluatorMode: "decision-model",
      evaluatorModel: "google-decisions:gemini-decision-1",
    });
    expect(startEvent.success).toBe(true);

    const completeEvent = GenerateSseEventSchema.safeParse({
      type: "run:complete",
      runId: "run-123",
      status: "aborted",
      bestTurnIndex: 0,
      totalTurns: 0,
      totalUsage: {
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        hasUnpricedCalls: false,
        durationMs: 12,
      },
    });
    expect(completeEvent.success).toBe(true);
  });

  it("validates data.example/outputs/sample-full/meta.yaml with OutputMetaSchema", () => {
    const raw = readFileSync(
      path.join(EXAMPLE_ROOT, "outputs/sample-full/meta.yaml"),
      "utf-8",
    );
    const parsed = OutputMetaSchema.safeParse(parseYaml(raw));
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.rulesetId).toBe("principal-2p");
      expect(parsed.data.templateId).toBe("generic");
    }
  });
});
