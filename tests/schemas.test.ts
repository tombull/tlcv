import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  comparePartialDates,
  comparePartialDatesDesc,
  formatDateRange,
  formatPartialDate,
} from "../src/shared/dates";
import {
  CustomSectionSchema,
  CvDocumentSchema,
  EntryFrontmatterSchema,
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
      expect(parsed.data.deterministicRules.maxPages).toBe(2);
      expect(parsed.data.fuzzyRules).toHaveLength(2);
    }

    const withDefaults = RulesetSchema.parse({
      name: "Minimal Ruleset",
      directives: "Keep it concise.",
    });
    expect(withDefaults.template).toBe("generic");
    expect(withDefaults.deterministicRules).toEqual({});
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
