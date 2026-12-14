import { describe, expect, it, vi } from "vitest";
import type {
  DecisionBatchRequest,
  DecisionBatchResult,
  DecisionModel,
} from "../src/core/decision/types";
import {
  BUILTIN_FIDELITY_CHECKS,
  buildSectionSources,
  classifyNoulScore,
  countPlannedDecisionCalls,
  matchExperienceRoleToVault,
  normalizeName,
  runDecisionEvaluations,
  runDeterministicChecks,
  serializeCvAsText,
  type VaultSnapshotData,
} from "../src/core/engine";
import { UsageTracker } from "../src/core/llm/usage";
import type { PdfRenderer } from "../src/core/ports/pdf-renderer";
import type { VaultStore } from "../src/core/ports/vault-store";
import {
  type CvDocument,
  type EntryRecord,
  type Profile,
  type RoleRecord,
  type Ruleset,
  RulesetSchema,
} from "../src/shared/schemas";

class MemoryVaultStore implements VaultStore {
  readonly files = new Map<string, string>();

  async list(prefix: string): Promise<string[]> {
    const normalized = prefix.endsWith("/") ? prefix : `${prefix}/`;
    const matches: string[] = [];
    for (const key of this.files.keys()) {
      if (key === prefix || key.startsWith(normalized)) {
        matches.push(key);
      }
    }
    return matches.sort();
  }

  async read(path: string): Promise<string | null> {
    return this.files.get(path) ?? null;
  }

  async write(path: string, content: string): Promise<void> {
    this.files.set(path, content);
  }

  async delete(path: string): Promise<void> {
    this.files.delete(path);
  }
}

const SAMPLE_PROFILE: Profile = {
  fullName: "Samantha Example",
  email: "samantha@example.com",
  location: "London, UK",
  skills: [
    { category: "Languages", items: ["TypeScript", "Go", "SQL"] },
    { category: "Infrastructure", items: ["Kubernetes", "AWS"] },
  ],
  education: [
    {
      institution: "University of Example",
      degree: "BSc Computer Science",
      dateRange: "2011–2015",
    },
  ],
  certifications: [
    {
      name: "AWS Solutions Architect",
      issuer: "Amazon Web Services",
      date: "2022",
    },
  ],
};

const SAMPLE_ROLES: RoleRecord[] = [
  {
    id: "2021-example-widgets",
    frontmatter: {
      company: "Example Widget Corp",
      title: "Principal Platform Engineer",
      startDate: "2021-03",
      location: "London, UK",
      skills: ["TypeScript", "Kubernetes"],
    },
    body: "Led platform reliability and cut p99 latency by 40% across 12 services.",
  },
  {
    id: "2018-acme-cloud",
    frontmatter: {
      company: "Acme Cloud Systems",
      title: "Senior Backend Engineer",
      startDate: "2018-06",
      endDate: "2021-02",
      skills: ["Go", "AWS"],
    },
    body: "Built distributed job scheduling pipeline processing 5M jobs/day.",
  },
  {
    id: "2015-pretend-media",
    frontmatter: {
      company: "Pretend Media",
      title: "Software Engineer",
      startDate: "2015-09",
      endDate: "2018-05",
    },
    body: "Developed content delivery APIs for editorial teams.",
  },
];

const SAMPLE_ENTRIES: EntryRecord[] = [
  {
    id: "widget-migration",
    frontmatter: {
      title: "Zero-Downtime Widget Cluster Migration",
      kind: "achievement",
      roleIds: ["2021-example-widgets"],
      needsRefinement: false,
    },
    body: "Migrated 200+ stateful workloads to Kubernetes with zero customer downtime.",
  },
  {
    id: "open-tracer",
    frontmatter: {
      title: "OpenTracer CLI",
      kind: "project",
      url: "https://github.com/example/opentracer",
      needsRefinement: false,
    },
    body: "Open-source distributed trace analyzer written in Go.",
  },
];

const SAMPLE_VAULT_DATA: VaultSnapshotData = {
  profile: SAMPLE_PROFILE,
  roles: SAMPLE_ROLES,
  entries: SAMPLE_ENTRIES,
};

const SAMPLE_CV: CvDocument = {
  header: {
    fullName: "Samantha Example",
    headline: "Principal Platform Engineer",
    contact: {
      email: "samantha@example.com",
      location: "London, UK",
    },
  },
  summary: {
    text: "Principal platform engineer with 10+ years scaling cloud infrastructure.",
  },
  skills: {
    groups: [{ category: "Core", items: ["TypeScript", "Go", "Kubernetes"] }],
  },
  experience: [
    {
      title: "Principal Platform Engineer",
      company: "Example Widget Corp",
      startDate: "2021-03",
      achievements: [
        "Cut p99 latency by 40% across 12 services.",
        "Migrated 200+ stateful workloads to Kubernetes with zero downtime.",
      ],
    },
    {
      title: "Senior Backend Engineer",
      company: "Acme Cloud Systems",
      startDate: "2018-06",
      endDate: "2021-02",
      achievements: [
        "Built distributed job scheduling pipeline processing 5M jobs/day.",
      ],
    },
  ],
  earlierCareer: {
    roles: [
      {
        title: "Software Engineer",
        company: "Pretend Media",
        dateRange: "2015–2018",
      },
    ],
  },
  projects: [
    {
      name: "OpenTracer CLI",
      description: "Open-source distributed trace analyzer written in Go.",
      url: "https://github.com/example/opentracer",
    },
  ],
  education: [
    {
      institution: "University of Example",
      degree: "BSc Computer Science",
      dateRange: "2011–2015",
    },
  ],
  certifications: [
    {
      name: "AWS Solutions Architect",
      issuer: "Amazon Web Services",
      date: "2022",
    },
  ],
  customSections: [
    {
      id: "leadership-principles",
      heading: "Leadership Principles",
      kind: "prose",
      body: "Pragmatic reliability and clear written design reviews.",
    },
  ],
};

function createRuleset(overrides?: Partial<Ruleset>): Ruleset {
  return RulesetSchema.parse({
    name: "Principal Engineer (2-Page)",
    template: "generic",
    directives: "Focus on distributed systems impact and factual rigor.",
    deterministicRules: {
      maxPages: 2,
      requiredSections: ["summary", "experience"],
      strictDateFidelity: true,
    },
    ...overrides,
  });
}

function createMockPdfRenderer(pageCount: number): PdfRenderer & {
  renderHtmlToPdf: ReturnType<typeof vi.fn>;
} {
  return {
    renderHtmlToPdf: vi.fn(async () => ({
      pdf: new Uint8Array([37, 80, 68, 70]),
      pageCount,
    })),
  };
}

describe("Programmatic deterministic checkers", () => {
  it("fails schema-valid and skips PDF rendering when CV is invalid", async () => {
    const pdfRenderer = createMockPdfRenderer(1);
    const result = await runDeterministicChecks({
      cv: { header: { fullName: "" } },
      ruleset: createRuleset(),
      templateId: "generic",
      vaultRoles: SAMPLE_ROLES,
      vaultProfile: SAMPLE_PROFILE,
      pdfRenderer,
    });

    expect(result.pageCount).toBe(1);
    expect(result.checks).toHaveLength(1);
    expect(result.checks[0]?.id).toBe("schema-valid");
    expect(result.checks[0]?.passed).toBe(false);
    expect(result.checks[0]?.details.length).toBeGreaterThan(0);
    expect(pdfRenderer.renderHtmlToPdf).not.toHaveBeenCalled();
  });

  it("passes all deterministic checks for a valid CV within page budget and matching vault", async () => {
    const pdfRenderer = createMockPdfRenderer(2);
    const result = await runDeterministicChecks({
      cv: SAMPLE_CV,
      ruleset: createRuleset({
        deterministicRules: {
          maxPages: 2,
          requiredSections: [
            "summary",
            "experience",
            "custom:leadership-principles",
          ],
          strictDateFidelity: true,
        },
      }),
      templateId: "generic",
      vaultRoles: SAMPLE_ROLES,
      vaultProfile: SAMPLE_PROFILE,
      pdfRenderer,
    });

    expect(result.pageCount).toBe(2);
    expect(pdfRenderer.renderHtmlToPdf).toHaveBeenCalledTimes(1);
    expect(result.checks.map((c) => c.id)).toEqual([
      "schema-valid",
      "max-pages",
      "required-sections",
      "strict-date-fidelity",
    ]);
    expect(result.checks.every((c) => c.passed)).toBe(true);
  });

  it("flags max-pages overflow with actionable guidance", async () => {
    const pdfRenderer = createMockPdfRenderer(3);
    const result = await runDeterministicChecks({
      cv: SAMPLE_CV,
      ruleset: createRuleset(),
      templateId: "generic",
      vaultRoles: SAMPLE_ROLES,
      vaultProfile: SAMPLE_PROFILE,
      pdfRenderer,
    });

    const maxPagesCheck = result.checks.find((c) => c.id === "max-pages");
    expect(result.pageCount).toBe(3);
    expect(maxPagesCheck?.passed).toBe(false);
    expect(maxPagesCheck?.message).toContain("3 pages");
    expect(maxPagesCheck?.message).toContain("2 pages");
    expect(maxPagesCheck?.message).toContain("earlierCareer");
  });

  it("flags missing built-in and custom required sections", async () => {
    const pdfRenderer = createMockPdfRenderer(1);
    const cvWithoutSummary: CvDocument = {
      ...SAMPLE_CV,
      summary: undefined,
      customSections: undefined,
    };

    const result = await runDeterministicChecks({
      cv: cvWithoutSummary,
      ruleset: createRuleset({
        deterministicRules: {
          maxPages: 2,
          requiredSections: ["summary", "experience", "custom:speaking"],
          strictDateFidelity: false,
        },
      }),
      templateId: "generic",
      vaultRoles: SAMPLE_ROLES,
      vaultProfile: SAMPLE_PROFILE,
      pdfRenderer,
    });

    const reqCheck = result.checks.find((c) => c.id === "required-sections");
    expect(reqCheck?.passed).toBe(false);
    expect(reqCheck?.details).toEqual([
      'Required section "summary" is missing or empty.',
      'Required section "custom:speaking" is missing or empty.',
    ]);
    // strict-date-fidelity is omitted when false
    expect(
      result.checks.find((c) => c.id === "strict-date-fidelity"),
    ).toBeUndefined();
  });

  it("catches altered dates, unmatched invented roles, and profile name/email mismatches", async () => {
    const pdfRenderer = createMockPdfRenderer(2);
    const firstExp = SAMPLE_CV.experience[0];
    if (!firstExp) {
      throw new Error("Expected sample experience role");
    }
    const badCv: CvDocument = {
      ...SAMPLE_CV,
      header: {
        ...SAMPLE_CV.header,
        fullName: "Sam Wrongname",
        contact: { email: "wrong@example.com" },
      },
      experience: [
        {
          ...firstExp,
          startDate: "2021-01", // vault has 2021-03
          endDate: "2024-06", // vault has undefined (present)
        },
        {
          title: "Principal Engineer",
          company: "Foo Corp",
          startDate: "2022-01",
          endDate: "2023-01",
          achievements: ["Invented role."],
        },
      ],
    };

    const result = await runDeterministicChecks({
      cv: badCv,
      ruleset: createRuleset(),
      templateId: "generic",
      vaultRoles: SAMPLE_ROLES,
      vaultProfile: SAMPLE_PROFILE,
      pdfRenderer,
    });

    const fidelityCheck = result.checks.find(
      (c) => c.id === "strict-date-fidelity",
    );
    expect(fidelityCheck?.passed).toBe(false);
    expect(fidelityCheck?.details).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          "startDate '2021-01' does not match vault '2021-03'",
        ),
        expect.stringContaining(
          "endDate '2024-06' does not match vault 'present'",
        ),
        expect.stringContaining("Foo Corp"),
        expect.stringContaining("Header fullName"),
        expect.stringContaining("Header email"),
      ]),
    );
  });
});

describe("Source matcher", () => {
  it("normalizes names by lowercasing, stripping punctuation, and collapsing whitespace", () => {
    expect(normalizeName("  Example Widget, Corp. ")).toBe(
      "example widget corp",
    );
    expect(normalizeName("Acme-Cloud/Systems")).toBe("acme cloud systems");
  });

  it("matches experience roles accurately and returns null for invented companies", () => {
    const firstExp = SAMPLE_CV.experience[0];
    if (!firstExp) {
      throw new Error("Expected sample experience role");
    }
    const matched = matchExperienceRoleToVault(firstExp, SAMPLE_ROLES);
    expect(matched?.id).toBe("2021-example-widgets");

    const invented = matchExperienceRoleToVault(
      {
        title: "Principal Platform Engineer",
        company: "Foo Corp",
        startDate: "2021-03",
        achievements: ["Something"],
      },
      SAMPLE_ROLES,
    );
    expect(invented).toBeNull();
  });

  it("pairs each CV section with its expected vault sources and falls back cleanly when unmatched", () => {
    const fullContext = "# Full Vault Context";
    const firstExp = SAMPLE_CV.experience[0];
    if (!firstExp) {
      throw new Error("Expected sample experience role");
    }
    const cvWithInventedRole: CvDocument = {
      ...SAMPLE_CV,
      experience: [
        firstExp,
        {
          title: "CTO",
          company: "Invented Startup",
          startDate: "2019-01",
          endDate: "2020-01",
          achievements: ["Invented achievement."],
        },
      ],
    };

    const targets = buildSectionSources(
      cvWithInventedRole,
      SAMPLE_VAULT_DATA,
      fullContext,
    );

    const headerTarget = targets.find((t) => t.sectionRef.kind === "header");
    expect(headerTarget?.sourcePaths).toEqual(["career/profile.yaml"]);

    const exp0 = targets.find(
      (t) => t.sectionRef.kind === "experience" && t.sectionRef.index === 0,
    );
    expect(exp0?.sourcePaths).toEqual([
      "career/roles/2021-example-widgets.md",
      "career/entries/widget-migration.md",
      "career/profile.yaml",
    ]);
    expect(exp0?.sourceContext).toContain(
      "Zero-Downtime Widget Cluster Migration",
    );
    expect(exp0?.sourceContext).not.toContain("Pretend Media");

    const exp1 = targets.find(
      (t) => t.sectionRef.kind === "experience" && t.sectionRef.index === 1,
    );
    expect(exp1?.sourcePaths).toEqual([
      "career/roles/2021-example-widgets.md",
      "career/roles/2018-acme-cloud.md",
      "career/roles/2015-pretend-media.md",
      "career/profile.yaml",
    ]);

    const earlier = targets.find((t) => t.sectionRef.kind === "earlierCareer");
    expect(earlier?.sourcePaths).toEqual([
      "career/roles/2018-acme-cloud.md",
      "career/roles/2015-pretend-media.md",
    ]);

    const projects = targets.find((t) => t.sectionRef.kind === "projects");
    expect(projects?.sourcePaths).toContain("career/entries/open-tracer.md");
    expect(projects?.sourcePaths).not.toContain(
      "career/entries/widget-migration.md",
    );

    const summary = targets.find((t) => t.sectionRef.kind === "summary");
    expect(summary?.sourceContext).toBe(fullContext);
    expect(summary?.sourcePaths).toContain("career/profile.yaml");
    expect(summary?.sourcePaths).toContain(
      "career/roles/2021-example-widgets.md",
    );
    expect(summary?.sourcePaths).toContain("career/entries/open-tracer.md");

    const custom = targets.find((t) => t.sectionRef.kind === "custom");
    expect(custom?.sectionRef.customId).toBe("leadership-principles");
    expect(custom?.sourceContext).toBe(fullContext);

    // Deterministic whole-CV serialization
    const serialized1 = serializeCvAsText(SAMPLE_CV);
    const serialized2 = serializeCvAsText(SAMPLE_CV);
    expect(serialized1).toBe(serialized2);
    expect(serialized1).toContain("Samantha Example");
    expect(serialized1).toContain("Leadership Principles");
  });
});

describe("3-band classification & hybrid decision evaluation", () => {
  it("normalizes positive and negative polarity scores into fail/review/pass bands", () => {
    // Positive polarity: passScore === rawNoul
    expect(classifyNoulScore(0.12, "positive", 0.25, 0.75)).toEqual({
      passScore: 0.12,
      band: "fail",
    });
    expect(classifyNoulScore(0.25, "positive", 0.25, 0.75)).toEqual({
      passScore: 0.25,
      band: "review",
    });
    expect(classifyNoulScore(0.62, "positive", 0.25, 0.75)).toEqual({
      passScore: 0.62,
      band: "review",
    });
    expect(classifyNoulScore(0.75, "positive", 0.25, 0.75)).toEqual({
      passScore: 0.75,
      band: "pass",
    });

    // Negative polarity: passScore === 1 - rawNoul
    const negFail = classifyNoulScore(0.88, "negative", 0.25, 0.75);
    expect(negFail.band).toBe("fail");
    expect(negFail.passScore).toBeCloseTo(0.12, 6);

    const negReview = classifyNoulScore(0.5, "negative", 0.25, 0.75);
    expect(negReview.band).toBe("review");
    expect(negReview.passScore).toBeCloseTo(0.5, 6);

    const negPass = classifyNoulScore(0.1, "negative", 0.25, 0.75);
    expect(negPass.band).toBe("pass");
    expect(negPass.passScore).toBeCloseTo(0.9, 6);
  });

  it("runs parallel per-section fidelity calls plus one whole-CV fuzzy call, honoring overrides and metering usage", async () => {
    const store = new MemoryVaultStore();
    const usageTracker = new UsageTracker({ store });

    const ruleset = createRuleset({
      fidelityChecks: {
        enabled: true,
        defaultAutoReviseThreshold: 0.25,
        defaultPassThreshold: 0.75,
        overrides: {
          "supported-skills-tools": { enabled: false },
          "accurate-dates": { autoReviseThreshold: 0.4, passThreshold: 0.85 },
        },
      },
      fuzzyRules: [
        {
          id: "impact-first-bullets",
          description: "Bullets lead with measurable impact.",
          criterion: "Do the CV bullets lead with concrete outcomes?",
          polarity: "positive",
          scope: "cv",
          autoReviseThreshold: 0.25,
          passThreshold: 0.75,
        },
        {
          id: "no-jargon-section",
          description: "Section avoids buzzword soup.",
          criterion:
            "Does this section contain excessive meaningless buzzwords?",
          polarity: "negative",
          scope: "section",
          autoReviseThreshold: 0.25,
          passThreshold: 0.75,
        },
      ],
    });

    const recordedRequests: DecisionBatchRequest[] = [];
    const mockDecisionModel: DecisionModel = {
      provider: "typesafe",
      modelId: "typesafe/jev-1.14",
      evaluatorKind: "decision-model",
      async evaluate(
        request: DecisionBatchRequest,
      ): Promise<DecisionBatchResult> {
        recordedRequests.push(request);
        const answers: DecisionBatchResult["answers"] = {};
        for (const key of Object.keys(request.questions)) {
          if (key === "fidelity:accurate-dates") {
            answers[key] = { type: "noul", noul: 0.35 }; // fail under 0.4 override!
          } else if (key === "fuzzy:impact-first-bullets") {
            answers[key] = { type: "noul", noul: 0.6 }; // review
          } else if (key === "fuzzy:no-jargon-section") {
            answers[key] = { type: "noul", noul: 0.1 }; // negative polarity -> passScore 0.9 (pass)
          } else if (key.startsWith("fidelity:no-")) {
            answers[key] = { type: "noul", noul: 0.05 }; // negative polarity -> passScore 0.95 (pass)
          } else {
            answers[key] = { type: "noul", noul: 0.92 }; // positive -> pass
          }
        }
        return {
          answers,
          usage: {
            inputTokens: 1000,
            outputTokens: 0,
            providerReportedCostUsd: 0.000042,
            durationMs: 120,
          },
          evaluatorKind: "decision-model",
          provider: "typesafe",
          modelId: "typesafe/jev-1.14",
        };
      },
    };

    const fullVaultContext = "# Full Vault Context";
    const planned = countPlannedDecisionCalls(
      SAMPLE_CV,
      ruleset,
      SAMPLE_VAULT_DATA,
      fullVaultContext,
    );
    expect(planned.sectionCallCount).toBeGreaterThanOrEqual(8);
    expect(planned.fuzzyRuleCount).toBe(1);

    const result = await runDecisionEvaluations({
      cv: SAMPLE_CV,
      ruleset,
      request: "Principal Platform Engineer at CloudCo",
      adHocDirectives: "Emphasize Kubernetes reliability.",
      vaultData: SAMPLE_VAULT_DATA,
      fullVaultContext,
      decisionModel: mockDecisionModel,
      usageTracker,
    });

    expect(result.sectionCallCount).toBe(planned.sectionCallCount);
    expect(result.fuzzyRuleCount).toBe(1);
    // Total decision calls = per-section calls + 1 whole-CV call
    expect(recordedRequests).toHaveLength(planned.sectionCallCount + 1);
    expect(result.usageEvents).toHaveLength(planned.sectionCallCount + 1);

    // Disabled built-in check ("supported-skills-tools") must not appear
    expect(
      result.findings.some((f) => f.ruleId === "supported-skills-tools"),
    ).toBe(false);
    expect(BUILTIN_FIDELITY_CHECKS).toHaveLength(5);

    // Overridden accurate-dates (0.35 < 0.40) must be classified as "fail"
    const exp0DateFinding = result.findings.find(
      (f) => f.id === "fidelity:experience[0]:accurate-dates",
    );
    expect(exp0DateFinding?.band).toBe("fail");
    expect(exp0DateFinding?.autoReviseThreshold).toBe(0.4);
    expect(exp0DateFinding?.passThreshold).toBe(0.85);
    expect(exp0DateFinding?.sourcePaths).toEqual([
      "career/roles/2021-example-widgets.md",
      "career/entries/widget-migration.md",
      "career/profile.yaml",
    ]);

    // Whole-CV fuzzy finding
    const cvFuzzy = result.findings.find(
      (f) => f.id === "fuzzy:cv:impact-first-bullets",
    );
    expect(cvFuzzy?.band).toBe("review");
    expect(cvFuzzy?.sectionRef.kind).toBe("cv");

    // Verify whole-CV call received target request, ad-hoc directives, and full CV text
    const wholeCvReq = recordedRequests.find(
      (req) => "fuzzy:impact-first-bullets" in req.questions,
    );
    expect(wholeCvReq?.context).toContain("## Target Request");
    expect(wholeCvReq?.context).toContain("Emphasize Kubernetes reliability.");
    expect(wholeCvReq?.context).toContain("## Full Written CV");

    // Verify section call received only matched sources + written section
    const exp0Req = recordedRequests.find((req) =>
      req.context.includes(
        "## Written CV Section (Experience #1: Principal Platform Engineer at Example Widget Corp)",
      ),
    );
    expect(exp0Req?.context).toContain("## Source Career Files");
    expect(exp0Req?.context).toContain(
      "Zero-Downtime Widget Cluster Migration",
    );
    expect(exp0Req?.context).not.toContain("Pretend Media");

    // Verify usage metering recorded decision role, operations, and provider cost
    expect(
      result.usageEvents.filter((e) => e.operation === "cv-fidelity-check"),
    ).toHaveLength(planned.sectionCallCount);
    expect(
      result.usageEvents.filter((e) => e.operation === "cv-fuzzy-check"),
    ).toHaveLength(1);
    expect(result.usageEvents.every((e) => e.role === "decision")).toBe(true);
    expect(result.usageEvents.every((e) => e.costSource === "provider")).toBe(
      true,
    );
  });
});
