import { cp, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, it } from "vitest";
import { LocalFsVaultStore } from "../src/adapters/local-fs-vault-store";
import type {
  DecisionBatchRequest,
  DecisionBatchResult,
  DecisionModel,
  DecisionRegistry,
} from "../src/core/decision/types";
import {
  buildAutoRevisionItems,
  runGenerationLoop,
  selectBestTurn,
} from "../src/core/engine";
import {
  type GenerativeLlmRole,
  type LlmRegistry,
  UsageTracker,
} from "../src/core/llm";
import type { PdfRenderer } from "../src/core/ports/pdf-renderer";
import { VaultRepository } from "../src/core/vault/repository";
import {
  type CvDocument,
  type GenerateSseEvent,
  type GenerationTurnSnapshot,
  RulesetSchema,
} from "../src/shared/schemas";

const EXAMPLE_DATA_DIR = path.resolve(process.cwd(), "data.example");
const tempDirs: string[] = [];

async function createTempVault(): Promise<{
  store: LocalFsVaultStore;
  repo: VaultRepository;
}> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tlcv-engine-loop-test-"));
  tempDirs.push(dir);
  await cp(EXAMPLE_DATA_DIR, dir, { recursive: true });
  const store = new LocalFsVaultStore(dir);
  const repo = new VaultRepository(store);
  return { store, repo };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

function createValidCv(overrides?: Partial<CvDocument>): CvDocument {
  return {
    header: {
      fullName: "Samantha Example",
      headline: "Chief Widget Architect",
      contact: {
        email: "samantha.example@example.com",
        location: "Sampleton, Exampleland",
      },
    },
    summary: {
      text: "Principal platform engineer focused on distributed reliability.",
    },
    experience: [
      {
        title: "Principal Platform Engineer",
        company: "Example Widget Corp",
        startDate: "2021-03",
        achievements: [
          "Led multi-region migration reducing incident recovery time.",
        ],
      },
    ],
    ...overrides,
  };
}

function createMockLlmRegistry(
  model: LanguageModel,
  provider: "anthropic" | "openai" = "anthropic",
  modelId = "claude-sonnet-4-5",
): LlmRegistry {
  return {
    getModel(role: GenerativeLlmRole) {
      return { role, provider, modelId, model };
    },
    getStatus() {
      const configured = { configured: true, provider, modelId };
      return {
        roles: {
          intake: { role: "intake", ...configured },
          draft: { role: "draft", ...configured },
          judge: { role: "judge", ...configured },
        },
      };
    },
  };
}

function createMockDecisionRegistry(model: DecisionModel): DecisionRegistry {
  return {
    getModel: () => model,
    getStatus: () => ({
      roleStatus: {
        role: "decision",
        configured: true,
        provider: model.provider,
        modelId: model.modelId,
      },
      evaluator: {
        mode: model.evaluatorKind,
        provider: model.provider,
        modelId: model.modelId,
      },
    }),
  };
}

function extractPromptText(prompt: unknown): string {
  return JSON.stringify(prompt);
}

describe("Multi-turn generation loop", () => {
  it("converges early on Turn 2 and feeds ONLY deterministic fail + fail-band decision items (excluding review-band items) to the reviser", async () => {
    const { store, repo } = await createTempVault();
    const usageTracker = new UsageTracker({ store });

    const cvTurn1 = createValidCv({
      summary: { text: "Overlong Turn 1 summary with exaggerated claim." },
    });
    const cvTurn2 = createValidCv({
      summary: { text: "Tight, grounded Turn 2 summary." },
    });

    const capturedPrompts: string[] = [];
    let draftCallIndex = 0;

    const draftModel = new MockLanguageModelV4({
      doGenerate: async (options) => {
        capturedPrompts.push(extractPromptText(options.prompt));
        const output = draftCallIndex === 0 ? cvTurn1 : cvTurn2;
        draftCallIndex += 1;
        return {
          content: [{ type: "text", text: JSON.stringify(output) }],
          finishReason: { unified: "stop", raw: "end_turn" },
          usage: {
            inputTokens: {
              total: 1200,
              noCache: 1200,
              cacheRead: 0,
              cacheWrite: 0,
            },
            outputTokens: { total: 400, text: 400, reasoning: 0 },
          },
          warnings: [],
        };
      },
    });

    // Turn 1 renders 3 pages (overflows maxPages=2); Turn 2 renders 2 pages (passes).
    let pdfCallIndex = 0;
    const pdfRenderer: PdfRenderer = {
      async renderHtmlToPdf() {
        const pageCount = pdfCallIndex === 0 ? 3 : 2;
        pdfCallIndex += 1;
        return { pdf: new Uint8Array([37, 80, 68, 70]), pageCount };
      },
    };

    // Track which turn we're evaluating via draftCallIndex (1 during Turn 1, 2 during Turn 2)
    const decisionModel: DecisionModel = {
      provider: "google-decisions",
      modelId: "gemini-decision-1",
      evaluatorKind: "decision-model",
      async evaluate(
        request: DecisionBatchRequest,
      ): Promise<DecisionBatchResult> {
        const isTurn1 = draftCallIndex === 1;
        const answers: DecisionBatchResult["answers"] = {};

        for (const key of Object.keys(request.questions)) {
          if (isTurn1) {
            if (
              key === "fidelity:supported-metrics-claims" &&
              request.context.includes("Experience #1")
            ) {
              // High-confidence FAIL (passScore = 0.12)
              answers[key] = { type: "noul", noul: 0.12 };
            } else if (key === "fuzzy:impact-first-bullets") {
              // Mid-band REVIEW (passScore = 0.55) -> MUST BE EXCLUDED from reviser
              answers[key] = { type: "noul", noul: 0.55 };
            } else if (key === "fuzzy:no-fluff-tone") {
              // Mid-band REVIEW (passScore = 0.62) -> MUST BE EXCLUDED from reviser
              answers[key] = { type: "noul", noul: 0.62 };
            } else if (key.startsWith("fidelity:no-")) {
              answers[key] = { type: "noul", noul: 0.05 }; // negative -> passScore 0.95
            } else {
              answers[key] = { type: "noul", noul: 0.95 }; // positive -> passScore 0.95
            }
          } else {
            // Turn 2: all auto-revise checks pass; keep one review item to confirm review does NOT trigger Turn 3
            if (key === "fuzzy:impact-first-bullets") {
              answers[key] = { type: "noul", noul: 0.6 }; // review
            } else if (key.startsWith("fidelity:no-")) {
              answers[key] = { type: "noul", noul: 0.05 };
            } else {
              answers[key] = { type: "noul", noul: 0.95 };
            }
          }
        }

        return {
          answers,
          usage: {
            inputTokens: 500,
            outputTokens: 0,
            durationMs: 80,
          },
          evaluatorKind: "decision-model",
          provider: "google-decisions",
          modelId: "gemini-decision-1",
        };
      },
    };

    const ruleset = RulesetSchema.parse({
      name: "Principal Engineer",
      template: "generic",
      maxTurns: 4,
      directives: "Be concise and grounded.",
      deterministicRules: {
        maxPages: 2,
        requiredSections: ["summary", "experience"],
        strictDateFidelity: true,
      },
      fuzzyRules: [
        {
          id: "impact-first-bullets",
          description: "REVIEW_MARKER_IMPACT_FIRST",
          criterion: "Do bullets lead with impact?",
          polarity: "positive",
          scope: "cv",
        },
        {
          id: "no-fluff-tone",
          description: "REVIEW_MARKER_NO_FLUFF",
          criterion: "Is the tone free of fluff?",
          polarity: "positive",
          scope: "cv",
        },
      ],
    });

    const events: GenerateSseEvent[] = [];
    const result = await runGenerationLoop({
      runId: "test-run-early-stop",
      rulesetId: "principal-2p",
      ruleset,
      templateId: "generic",
      maxTurns: 4,
      request: "Principal Platform Engineer",
      vaultRepo: repo,
      pdfRenderer,
      llmRegistry: createMockLlmRegistry(draftModel),
      decisionRegistry: createMockDecisionRegistry(decisionModel),
      usageTracker,
      onEvent: (event) => {
        events.push(event);
      },
    });

    expect(result.status).toBe("passed");
    expect(result.turns).toHaveLength(2);
    expect(result.bestTurnIndex).toBe(2);

    // Turn 1 had 1 deterministic fail, 1 decision fail, 2 review findings
    const turn1 = result.turns[0];
    const turn2 = result.turns[1];
    expect(turn1).toBeDefined();
    expect(turn2).toBeDefined();
    if (!turn1 || !turn2) {
      throw new Error("Expected two turns");
    }
    const turn1Eval = turn1.evaluation;
    expect(turn1Eval.counts.deterministicFailed).toBe(1);
    expect(turn1Eval.counts.decisionFailed).toBe(1);
    expect(turn1Eval.counts.decisionReview).toBe(2);
    expect(turn1Eval.autoRevisionNeeded).toBe(true);

    // Verify buildAutoRevisionItems includes ONLY the deterministic fail + fail-band finding
    const revisionItems = buildAutoRevisionItems(turn1Eval);
    expect(revisionItems).toHaveLength(2);
    expect(revisionItems.map((item) => item.kind)).toEqual([
      "deterministic",
      "decision",
    ]);

    // Verify Turn 2 prompt included deterministic fail + 0.12 fail in "## Issues to Fix",
    // and EXCLUDED both review-band items (0.55, 0.62).
    expect(capturedPrompts).toHaveLength(2);
    const turn2Prompt = capturedPrompts[1] ?? "";
    const issuesSection = turn2Prompt.split("## Issues to Fix")[1] ?? "";
    expect(issuesSection).toContain("[max-pages]");
    expect(issuesSection).toContain("passScore=0.12");
    expect(issuesSection).not.toContain("REVIEW_MARKER_IMPACT_FIRST");
    expect(issuesSection).not.toContain("REVIEW_MARKER_NO_FLUFF");
    expect(issuesSection).not.toContain("0.55");
    expect(issuesSection).not.toContain("0.62");

    // Verify Turn 2 still has 1 review item yet converged early without Turn 3
    expect(turn2.evaluation.counts.decisionReview).toBe(1);
    expect(turn2.evaluation.autoRevisionNeeded).toBe(false);

    // Verify ordered SSE event lifecycle
    expect(events.map((e) => e.type)).toEqual([
      "run:start",
      "turn:drafting",
      "turn:drafted",
      "turn:evaluating",
      "turn:evaluated",
      "turn:drafting",
      "turn:drafted",
      "turn:evaluating",
      "turn:evaluated",
      "run:complete",
    ]);

    const completeEvent = events[events.length - 1];
    expect(completeEvent).toMatchObject({
      type: "run:complete",
      runId: "test-run-early-stop",
      status: "passed",
      bestTurnIndex: 2,
      totalTurns: 2,
    });
  });

  it("selects best turn on regression when maxTurns is reached", async () => {
    const { store, repo } = await createTempVault();
    const usageTracker = new UsageTracker({ store });

    const cvTurn1 = createValidCv({ summary: { text: "Turn 1 draft" } });
    const cvTurn2 = createValidCv({ summary: { text: "Turn 2 draft" } });

    let draftCall = 0;
    const draftModel = new MockLanguageModelV4({
      doGenerate: async () => {
        const output = draftCall === 0 ? cvTurn1 : cvTurn2;
        draftCall += 1;
        return {
          content: [{ type: "text", text: JSON.stringify(output) }],
          finishReason: { unified: "stop", raw: "end_turn" },
          usage: {
            inputTokens: {
              total: 800,
              noCache: 800,
              cacheRead: 0,
              cacheWrite: 0,
            },
            outputTokens: { total: 300, text: 300, reasoning: 0 },
          },
          warnings: [],
        };
      },
    });

    // Turn 1: 2 pages (passes maxPages=2); Turn 2: 3 pages (regresses maxPages!)
    let pdfCall = 0;
    const pdfRenderer: PdfRenderer = {
      async renderHtmlToPdf() {
        const pageCount = pdfCall === 0 ? 2 : 3;
        pdfCall += 1;
        return { pdf: new Uint8Array([37, 80, 68, 70]), pageCount };
      },
    };

    // Turn 1: 1 decision fail; Turn 2: 0 decision fails (but 1 deterministic fail!)
    const decisionModel: DecisionModel = {
      provider: "google-decisions",
      modelId: "gemini-decision-1",
      evaluatorKind: "decision-model",
      async evaluate(
        request: DecisionBatchRequest,
      ): Promise<DecisionBatchResult> {
        const isTurn1 = draftCall === 1;
        const answers: DecisionBatchResult["answers"] = {};
        for (const key of Object.keys(request.questions)) {
          if (isTurn1 && key === "fuzzy:tone-check") {
            answers[key] = { type: "noul", noul: 0.1 }; // fail
          } else if (key.startsWith("fidelity:no-")) {
            answers[key] = { type: "noul", noul: 0.05 };
          } else {
            answers[key] = { type: "noul", noul: 0.95 };
          }
        }
        return {
          answers,
          usage: { inputTokens: 400, outputTokens: 0, durationMs: 50 },
          evaluatorKind: "decision-model",
          provider: "google-decisions",
          modelId: "gemini-decision-1",
        };
      },
    };

    const ruleset = RulesetSchema.parse({
      name: "Regression Test",
      template: "generic",
      maxTurns: 2,
      directives: "Keep within 2 pages.",
      deterministicRules: {
        maxPages: 2,
        requiredSections: ["summary", "experience"],
        strictDateFidelity: true,
      },
      fuzzyRules: [
        {
          id: "tone-check",
          description: "Direct tone",
          criterion: "Is the tone direct?",
          polarity: "positive",
          scope: "cv",
        },
      ],
    });

    const result = await runGenerationLoop({
      rulesetId: "regression",
      ruleset,
      templateId: "generic",
      maxTurns: 2,
      request: "Principal Engineer",
      vaultRepo: repo,
      pdfRenderer,
      llmRegistry: createMockLlmRegistry(draftModel),
      decisionRegistry: createMockDecisionRegistry(decisionModel),
      usageTracker,
    });

    expect(result.status).toBe("max_turns_reached");
    expect(result.turns).toHaveLength(2);
    expect(result.turns[0]?.evaluation.counts.deterministicFailed).toBe(0);
    expect(result.turns[0]?.evaluation.counts.decisionFailed).toBe(1);
    expect(result.turns[1]?.evaluation.counts.deterministicFailed).toBe(1);
    expect(result.turns[1]?.evaluation.counts.decisionFailed).toBe(0);
    // Hard deterministic constraint wins over decision fail -> Turn 1 selected!
    expect(result.bestTurnIndex).toBe(1);
  });

  it("handles mid-run AbortController.abort() cleanly and emits run:complete with status aborted", async () => {
    const { store, repo } = await createTempVault();
    const usageTracker = new UsageTracker({ store });
    const abortController = new AbortController();

    const cvTurn1 = createValidCv();
    let draftCall = 0;

    const draftModel = new MockLanguageModelV4({
      doGenerate: async () => {
        draftCall += 1;
        if (draftCall === 2) {
          const err = new Error("Aborted");
          err.name = "AbortError";
          throw err;
        }
        return {
          content: [{ type: "text", text: JSON.stringify(cvTurn1) }],
          finishReason: { unified: "stop", raw: "end_turn" },
          usage: {
            inputTokens: {
              total: 500,
              noCache: 500,
              cacheRead: 0,
              cacheWrite: 0,
            },
            outputTokens: { total: 200, text: 200, reasoning: 0 },
          },
          warnings: [],
        };
      },
    });

    const pdfRenderer: PdfRenderer = {
      async renderHtmlToPdf() {
        return { pdf: new Uint8Array([37, 80, 68, 70]), pageCount: 3 }; // fail maxPages so loop continues to Turn 2
      },
    };

    const decisionModel: DecisionModel = {
      provider: "google-decisions",
      modelId: "gemini-decision-1",
      evaluatorKind: "decision-model",
      async evaluate(
        request: DecisionBatchRequest,
      ): Promise<DecisionBatchResult> {
        const answers: DecisionBatchResult["answers"] = {};
        for (const key of Object.keys(request.questions)) {
          answers[key] = {
            type: "noul",
            noul: key.startsWith("fidelity:no-") ? 0.05 : 0.95,
          };
        }
        return {
          answers,
          usage: { inputTokens: 300, outputTokens: 0, durationMs: 30 },
          evaluatorKind: "decision-model",
          provider: "google-decisions",
          modelId: "gemini-decision-1",
        };
      },
    };

    const ruleset = RulesetSchema.parse({
      name: "Abort Test",
      template: "generic",
      maxTurns: 3,
      directives: "Test abort.",
      deterministicRules: { maxPages: 2 },
    });

    const events: GenerateSseEvent[] = [];
    const result = await runGenerationLoop({
      rulesetId: "abort-test",
      ruleset,
      templateId: "generic",
      maxTurns: 3,
      request: "Principal Engineer",
      vaultRepo: repo,
      pdfRenderer,
      llmRegistry: createMockLlmRegistry(draftModel),
      decisionRegistry: createMockDecisionRegistry(decisionModel),
      usageTracker,
      signal: abortController.signal,
      onEvent: (event) => {
        events.push(event);
        if (event.type === "turn:evaluated" && event.turn.turnIndex === 1) {
          abortController.abort();
        }
      },
    });

    expect(result.status).toBe("aborted");
    expect(result.turns).toHaveLength(1);
    expect(result.bestTurnIndex).toBe(1);
    expect(events[events.length - 1]).toMatchObject({
      type: "run:complete",
      status: "aborted",
      bestTurnIndex: 1,
      totalTurns: 1,
    });
  });

  it("emits bestTurnIndex 0 when aborted before Turn 1 finishes", async () => {
    const { store, repo } = await createTempVault();
    const usageTracker = new UsageTracker({ store });
    const abortController = new AbortController();
    abortController.abort();

    const draftModel = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("Should not be called when already aborted");
      },
    });
    const pdfRenderer: PdfRenderer = {
      async renderHtmlToPdf() {
        return { pdf: new Uint8Array(), pageCount: 1 };
      },
    };
    const decisionModel: DecisionModel = {
      provider: "google-decisions",
      modelId: "gemini-decision-1",
      evaluatorKind: "decision-model",
      async evaluate() {
        throw new Error("Should not be called when already aborted");
      },
    };

    const ruleset = RulesetSchema.parse({
      name: "Pre-aborted",
      directives: "Test",
    });

    const events: GenerateSseEvent[] = [];
    const result = await runGenerationLoop({
      rulesetId: "pre-aborted",
      ruleset,
      templateId: "generic",
      maxTurns: 3,
      request: "Principal Engineer",
      vaultRepo: repo,
      pdfRenderer,
      llmRegistry: createMockLlmRegistry(draftModel),
      decisionRegistry: createMockDecisionRegistry(decisionModel),
      usageTracker,
      signal: abortController.signal,
      onEvent: (event) => {
        events.push(event);
      },
    });

    expect(result.status).toBe("aborted");
    expect(result.bestTurnIndex).toBe(0);
    expect(result.turns).toHaveLength(0);
    expect(events.map((e) => e.type)).toEqual(["run:start", "run:complete"]);
  });
});

describe("selectBestTurn 5-key lexicographic comparator", () => {
  function makeTurn(
    turnIndex: number,
    counts: {
      deterministicFailed: number;
      decisionFailed: number;
      decisionReview: number;
      decisionPassed: number;
    },
    passScores: number[],
  ): GenerationTurnSnapshot {
    return {
      turnIndex,
      cv: createValidCv(),
      evaluation: {
        pageCount: 1,
        deterministicChecks: [],
        decisionFindings: passScores.map((passScore, idx) => ({
          id: `f-${idx}`,
          category: "fidelity",
          ruleId: `r-${idx}`,
          question: "q",
          description: "d",
          polarity: "positive",
          sectionRef: { kind: "summary", label: "Summary" },
          sourcePaths: [],
          rawNoul: passScore,
          passScore,
          autoReviseThreshold: 0.25,
          passThreshold: 0.75,
          band:
            passScore < 0.25 ? "fail" : passScore < 0.75 ? "review" : "pass",
          evaluatorKind: "decision-model",
        })),
        counts,
        autoRevisionNeeded:
          counts.deterministicFailed > 0 || counts.decisionFailed > 0,
      },
      usage: {
        calls: 1,
        inputTokens: 10,
        outputTokens: 10,
        totalTokens: 20,
        estimatedCostUsd: 0.001,
        hasUnpricedCalls: false,
        durationMs: 10,
      },
      revisedFromIssues: [],
    };
  }

  it("ranks by deterministicFailed, decisionFailed, decisionReview, mean passScore, then turnIndex", () => {
    const t1 = makeTurn(
      1,
      {
        deterministicFailed: 0,
        decisionFailed: 1,
        decisionReview: 0,
        decisionPassed: 1,
      },
      [0.2, 0.9],
    );
    const t2 = makeTurn(
      2,
      {
        deterministicFailed: 1,
        decisionFailed: 0,
        decisionReview: 0,
        decisionPassed: 2,
      },
      [0.95, 0.95],
    );
    expect(selectBestTurn([t1, t2]).turnIndex).toBe(1);

    const t3 = makeTurn(
      1,
      {
        deterministicFailed: 0,
        decisionFailed: 0,
        decisionReview: 2,
        decisionPassed: 1,
      },
      [0.5, 0.6, 0.9],
    );
    const t4 = makeTurn(
      2,
      {
        deterministicFailed: 0,
        decisionFailed: 0,
        decisionReview: 1,
        decisionPassed: 2,
      },
      [0.5, 0.8, 0.85],
    );
    expect(selectBestTurn([t3, t4]).turnIndex).toBe(2);

    const t5 = makeTurn(
      1,
      {
        deterministicFailed: 0,
        decisionFailed: 0,
        decisionReview: 0,
        decisionPassed: 2,
      },
      [0.8, 0.8],
    );
    const t6 = makeTurn(
      2,
      {
        deterministicFailed: 0,
        decisionFailed: 0,
        decisionReview: 0,
        decisionPassed: 2,
      },
      [0.9, 0.9],
    );
    expect(selectBestTurn([t5, t6]).turnIndex).toBe(2);

    // Exact tie -> prefers highest turnIndex
    const t7 = makeTurn(
      1,
      {
        deterministicFailed: 0,
        decisionFailed: 0,
        decisionReview: 0,
        decisionPassed: 0,
      },
      [],
    );
    const t8 = makeTurn(
      3,
      {
        deterministicFailed: 0,
        decisionFailed: 0,
        decisionReview: 0,
        decisionPassed: 0,
      },
      [],
    );
    expect(selectBestTurn([t7, t8]).turnIndex).toBe(3);
  });
});
