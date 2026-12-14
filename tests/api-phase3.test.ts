import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, it } from "vitest";
import { LocalFsVaultStore } from "../src/adapters/local-fs-vault-store";
import { createApp } from "../src/api/app";
import {
  createDecisionRegistry,
  type DecisionBatchRequest,
  type DecisionBatchResult,
  type DecisionModel,
  type DecisionRegistry,
} from "../src/core/decision";
import {
  createLlmRegistry,
  type GenerativeLlmRole,
  type LlmRegistry,
  UsageTracker,
} from "../src/core/llm";
import type { PdfRenderer } from "../src/core/ports/pdf-renderer";
import { VaultRepository } from "../src/core/vault/repository";
import {
  type CvDocument,
  type GenerateSseEvent,
  GenerateSseEventSchema,
  RulesetSchema,
} from "../src/shared/schemas";

const EXAMPLE_DATA_DIR = path.resolve(process.cwd(), "data.example");
const MOCK_PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n%mock\n%%EOF\n");
const tempDirs: string[] = [];

const mockPdfRenderer: PdfRenderer = {
  async renderHtmlToPdf() {
    return { pdf: MOCK_PDF_BYTES, pageCount: 1 };
  },
};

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

function createValidCv(): CvDocument {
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
  };
}

async function createTempApp(options?: {
  llmRegistry?: LlmRegistry;
  decisionRegistry?: DecisionRegistry;
  pdfRenderer?: PdfRenderer;
  emptyVault?: boolean;
}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tlcv-api-phase3-"));
  tempDirs.push(dir);
  if (!options?.emptyVault) {
    await cp(EXAMPLE_DATA_DIR, dir, { recursive: true });
  }

  const store = new LocalFsVaultStore(dir);
  const vaultRepo = new VaultRepository(store);
  const usageTracker = new UsageTracker({ store, monthlyBudgetUsd: 5 });
  const app = createApp({
    vaultRepo,
    pdfRenderer: options?.pdfRenderer ?? mockPdfRenderer,
    llmRegistry: options?.llmRegistry,
    decisionRegistry: options?.decisionRegistry,
    usageTracker,
    dataDir: dir,
  });

  return { dir, store, vaultRepo, usageTracker, app };
}

interface ParsedSseFrame {
  event: string;
  data: GenerateSseEvent;
}

function parseSseFrames(raw: string): ParsedSseFrame[] {
  const frames: ParsedSseFrame[] = [];
  const blocks = raw.split(/\r?\n\r?\n/);

  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) {
      continue;
    }

    let eventName = "";
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        eventName = line.slice("event:".length).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice("data:".length).trim());
      }
    }

    if (dataLines.length === 0) {
      continue;
    }

    const parsedJson = JSON.parse(dataLines.join("\n")) as unknown;
    const validated = GenerateSseEventSchema.parse(parsedJson);
    frames.push({ event: eventName, data: validated });
  }

  return frames;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Phase 3 Rulesets API", () => {
  it("supports full CRUD lifecycle, duplicate 409, unknown template 400, and missing 404", async () => {
    const { app } = await createTempApp();

    // List existing rulesets from data.example
    const listRes = await app.request("/api/rulesets");
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      rulesets: Array<{ id: string; data: { name: string } }>;
      warnings: Array<{ path: string; message: string }>;
    };
    expect(listBody.warnings).toEqual([]);
    expect(listBody.rulesets.length).toBeGreaterThanOrEqual(1);

    const newRulesetPayload = {
      id: "staff-backend-2p",
      data: {
        name: "Staff Backend (2-Page)",
        description: "Focused backend systems ruleset",
        template: "generic",
        maxTurns: 3,
        directives: "Focus on distributed systems and reliability.",
        deterministicRules: {
          maxPages: 2,
          requiredSections: ["summary", "experience"],
          strictDateFidelity: true,
        },
      },
    };

    // Create -> 201
    const createRes = await app.request("/api/rulesets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newRulesetPayload),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      data: { name: string; template: string; maxTurns: number };
    };
    expect(created.id).toBe("staff-backend-2p");
    expect(created.data.name).toBe("Staff Backend (2-Page)");

    // Duplicate slug -> 409
    const dupRes = await app.request("/api/rulesets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newRulesetPayload),
    });
    expect(dupRes.status).toBe(409);

    // Unknown template -> 400
    const badTemplateRes = await app.request("/api/rulesets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "bad-template-ruleset",
        data: {
          ...newRulesetPayload.data,
          template: "nonexistent-template",
        },
      }),
    });
    expect(badTemplateRes.status).toBe(400);

    // GET by id -> 200
    const getRes = await app.request("/api/rulesets/staff-backend-2p");
    expect(getRes.status).toBe(200);
    const fetched = (await getRes.json()) as {
      id: string;
      data: { name: string };
    };
    expect(fetched.id).toBe("staff-backend-2p");
    expect(fetched.data.name).toBe("Staff Backend (2-Page)");

    // GET missing -> 404
    const missingGetRes = await app.request("/api/rulesets/does-not-exist");
    expect(missingGetRes.status).toBe(404);

    // PUT update -> 200
    const putRes = await app.request("/api/rulesets/staff-backend-2p", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...newRulesetPayload.data,
        name: "Staff Backend Updated",
        template: "executive-navy",
      }),
    });
    expect(putRes.status).toBe(200);
    const updated = (await putRes.json()) as {
      id: string;
      data: { name: string; template: string };
    };
    expect(updated.data.name).toBe("Staff Backend Updated");
    expect(updated.data.template).toBe("executive-navy");

    // PUT unknown template -> 400
    const badPutTemplateRes = await app.request(
      "/api/rulesets/staff-backend-2p",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...newRulesetPayload.data,
          template: "missing-tpl",
        }),
      },
    );
    expect(badPutTemplateRes.status).toBe(400);

    // PUT missing -> 404
    const missingPutRes = await app.request("/api/rulesets/does-not-exist", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newRulesetPayload.data),
    });
    expect(missingPutRes.status).toBe(404);

    // DELETE -> 200
    const delRes = await app.request("/api/rulesets/staff-backend-2p", {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true });

    // DELETE missing -> 404
    const delMissingRes = await app.request("/api/rulesets/staff-backend-2p", {
      method: "DELETE",
    });
    expect(delMissingRes.status).toBe(404);
  });

  it("supports raw ruleset inspection & repair on malformed YAML and surfaces warnings", async () => {
    const { dir, app } = await createTempApp();
    const brokenPath = path.join(dir, "rulesets", "broken-ruleset.yaml");
    await writeFile(brokenPath, "name: [unclosed yaml\n", "utf8");

    // GET /api/rulesets surfaces warning
    const listRes = await app.request("/api/rulesets");
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      rulesets: Array<{ id: string }>;
      warnings: Array<{ path: string; message: string }>;
    };
    expect(
      listBody.warnings.some((w) => w.path === "rulesets/broken-ruleset.yaml"),
    ).toBe(true);

    // GET /api/vault/summary surfaces warning
    const summaryRes = await app.request("/api/vault/summary");
    expect(summaryRes.status).toBe(200);
    const summaryBody = (await summaryRes.json()) as {
      warnings: Array<{ path: string; message: string }>;
    };
    expect(
      summaryBody.warnings.some(
        (w) => w.path === "rulesets/broken-ruleset.yaml",
      ),
    ).toBe(true);

    // GET /api/rulesets/:id returns 400 with helpful message mentioning /raw
    const getBrokenRes = await app.request("/api/rulesets/broken-ruleset");
    expect(getBrokenRes.status).toBe(400);
    const brokenBody = (await getBrokenRes.json()) as { error: string };
    expect(brokenBody.error).toContain("/raw");

    // GET /api/rulesets/:id/raw returns raw broken YAML
    const getRawRes = await app.request("/api/rulesets/broken-ruleset/raw");
    expect(getRawRes.status).toBe(200);
    const rawBody = (await getRawRes.json()) as {
      id: string;
      path: string;
      raw: string;
    };
    expect(rawBody.id).toBe("broken-ruleset");
    expect(rawBody.path).toBe("rulesets/broken-ruleset.yaml");
    expect(rawBody.raw).toContain("[unclosed yaml");

    // PUT /api/rulesets/:id/raw with still-invalid YAML returns valid: false
    const stillBrokenRes = await app.request(
      "/api/rulesets/broken-ruleset/raw",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ raw: "name: Missing Directives Only\n" }),
      },
    );
    expect(stillBrokenRes.status).toBe(200);
    const stillBrokenBody = (await stillBrokenRes.json()) as {
      valid: boolean;
      error?: string;
    };
    expect(stillBrokenBody.valid).toBe(false);
    expect(stillBrokenBody.error).toBeTruthy();

    // PUT /api/rulesets/:id/raw with valid YAML repairs the file
    const repairedYaml = [
      "name: Repaired Ruleset",
      "template: generic",
      "maxTurns: 2",
      "directives: Keep it accurate and concise.",
    ].join("\n");

    const repairRes = await app.request("/api/rulesets/broken-ruleset/raw", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw: repairedYaml }),
    });
    expect(repairRes.status).toBe(200);
    const repairBody = (await repairRes.json()) as {
      id: string;
      path: string;
      valid: boolean;
      ruleset?: { id: string; data: { name: string } };
    };
    expect(repairBody.valid).toBe(true);
    expect(repairBody.ruleset?.id).toBe("broken-ruleset");
    expect(repairBody.ruleset?.data.name).toBe("Repaired Ruleset");

    // Warnings are now cleared
    const listAfterRes = await app.request("/api/rulesets");
    const listAfterBody = (await listAfterRes.json()) as {
      warnings: Array<{ path: string }>;
    };
    expect(listAfterBody.warnings).toEqual([]);
  });

  it("returns all 3 validated starter presets from GET /api/rulesets/presets", async () => {
    const { app } = await createTempApp();

    const res = await app.request("/api/rulesets/presets");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      presets: Array<{ id: string; data: unknown }>;
    };
    expect(body.presets).toHaveLength(3);
    for (const preset of body.presets) {
      expect(preset.id).toBeTruthy();
      expect(() => RulesetSchema.parse(preset.data)).not.toThrow();
    }
  });
});

describe("Phase 3 LLM & Evaluator Status API", () => {
  it("reports decision-model, judge-fallback, and unconfigured modes without leaking API keys", async () => {
    const secretAnthropic = "sk-ant-super-secret-value";
    const secretGoogle = "AIza-super-secret-google-key";

    // 1. decision-model mode
    {
      const env = {
        LLM_MODEL_DRAFT: "anthropic:claude-sonnet-4-5",
        LLM_MODEL_DECISION: "google-decisions:gemini-decision-1",
        ANTHROPIC_API_KEY: secretAnthropic,
        GOOGLE_GENERATIVE_AI_API_KEY: secretGoogle,
      };
      const llmRegistry = createLlmRegistry(env);
      const decisionRegistry = createDecisionRegistry(env, llmRegistry);
      const { app } = await createTempApp({ llmRegistry, decisionRegistry });

      const res = await app.request("/api/llm/status");
      expect(res.status).toBe(200);
      const rawText = await res.text();
      expect(rawText).not.toContain(secretAnthropic);
      expect(rawText).not.toContain(secretGoogle);

      const body = JSON.parse(rawText) as {
        roles: {
          draft: { configured: boolean };
          decision: { configured: boolean; provider?: string };
        };
        evaluator: { mode: string; provider?: string; modelId?: string };
      };
      expect(body.roles.draft.configured).toBe(true);
      expect(body.roles.decision.configured).toBe(true);
      expect(body.roles.decision.provider).toBe("google-decisions");
      expect(body.evaluator).toEqual({
        mode: "decision-model",
        provider: "google-decisions",
        modelId: "gemini-decision-1",
      });
    }

    // 2. judge-fallback mode
    {
      const env = {
        LLM_MODEL_DRAFT: "anthropic:claude-sonnet-4-5",
        LLM_MODEL_JUDGE: "anthropic:claude-haiku-4-5",
        ANTHROPIC_API_KEY: secretAnthropic,
      };
      const llmRegistry = createLlmRegistry(env);
      const decisionRegistry = createDecisionRegistry(env, llmRegistry);
      const { app } = await createTempApp({ llmRegistry, decisionRegistry });

      const res = await app.request("/api/llm/status");
      expect(res.status).toBe(200);
      const rawText = await res.text();
      expect(rawText).not.toContain(secretAnthropic);

      const body = JSON.parse(rawText) as {
        roles: { decision: { configured: boolean } };
        evaluator: { mode: string; provider?: string; modelId?: string };
      };
      expect(body.roles.decision.configured).toBe(false);
      expect(body.evaluator).toEqual({
        mode: "judge-fallback",
        provider: "anthropic",
        modelId: "claude-haiku-4-5",
      });
    }

    // 3. unconfigured mode
    {
      const llmRegistry = createLlmRegistry({});
      const decisionRegistry = createDecisionRegistry({}, llmRegistry);
      const { app } = await createTempApp({ llmRegistry, decisionRegistry });

      const res = await app.request("/api/llm/status");
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        roles: { decision: { configured: boolean } };
        evaluator: { mode: string; reason?: string };
      };
      expect(body.roles.decision.configured).toBe(false);
      expect(body.evaluator.mode).toBe("unconfigured");
      expect(body.evaluator.reason).toBeTruthy();
    }
  });
});

describe("Phase 3 Generation SSE API", () => {
  it("returns 503 when draft or evaluator is unconfigured", async () => {
    // Both unconfigured
    const { app } = await createTempApp();
    const res = await app.request("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rulesetId: "principal-2p",
        request: "Principal Platform Engineer role",
      }),
    });
    expect(res.status).toBe(503);
    const body = (await res.json()) as {
      error: string;
      missingRoles: string[];
      details: { draft: unknown; evaluator: unknown };
    };
    expect(body.missingRoles).toEqual(["draft", "decision"]);
    expect(body.details.draft).toBeDefined();
    expect(body.details.evaluator).toBeDefined();

    // Draft configured, evaluator unconfigured
    const envOnlyDraft = {
      LLM_MODEL_DRAFT: "anthropic:claude-sonnet-4-5",
      ANTHROPIC_API_KEY: "sk-ant-test",
    };
    const llmOnlyDraft = createLlmRegistry(envOnlyDraft);
    const decUnconfigured = createDecisionRegistry(envOnlyDraft, llmOnlyDraft);
    const { app: appOnlyDraft } = await createTempApp({
      llmRegistry: llmOnlyDraft,
      decisionRegistry: decUnconfigured,
    });
    const res2 = await appOnlyDraft.request("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rulesetId: "principal-2p",
        request: "Principal Platform Engineer role",
      }),
    });
    expect(res2.status).toBe(503);
    const body2 = (await res2.json()) as { missingRoles: string[] };
    expect(body2.missingRoles).toEqual(["decision"]);
  });

  it("returns 400 on invalid payload or empty vault, and 404 on unknown ruleset", async () => {
    const draftModel = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify(createValidCv()) }],
        finishReason: { unified: "stop", raw: "end_turn" },
        usage: {
          inputTokens: {
            total: 100,
            noCache: 100,
            cacheRead: 0,
            cacheWrite: 0,
          },
          outputTokens: { total: 50, text: 50, reasoning: 0 },
        },
        warnings: [],
      }),
    });
    const decisionModel: DecisionModel = {
      provider: "google-decisions",
      modelId: "gemini-decision-1",
      evaluatorKind: "decision-model",
      async evaluate(req: DecisionBatchRequest): Promise<DecisionBatchResult> {
        const answers: DecisionBatchResult["answers"] = {};
        for (const key of Object.keys(req.questions)) {
          answers[key] = { type: "noul", noul: 0.95 };
        }
        return {
          answers,
          usage: { inputTokens: 50, outputTokens: 0, durationMs: 5 },
          evaluatorKind: "decision-model",
          provider: "google-decisions",
          modelId: "gemini-decision-1",
        };
      },
    };

    const llmRegistry = createMockLlmRegistry(draftModel);
    const decisionRegistry = createMockDecisionRegistry(decisionModel);
    const { app } = await createTempApp({ llmRegistry, decisionRegistry });

    // Invalid payload -> 400
    const badPayloadRes = await app.request("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rulesetId: "principal-2p", request: "" }),
    });
    expect(badPayloadRes.status).toBe(400);

    // Unknown ruleset -> 404
    const unknownRulesetRes = await app.request("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rulesetId: "missing-ruleset",
        request: "Principal Engineer",
      }),
    });
    expect(unknownRulesetRes.status).toBe(404);

    // Empty vault (zero roles) -> 400
    const { app: emptyApp, vaultRepo: emptyRepo } = await createTempApp({
      llmRegistry,
      decisionRegistry,
      emptyVault: true,
    });
    await emptyRepo.saveRuleset("test-ruleset", {
      name: "Test Ruleset",
      template: "generic",
      maxTurns: 2,
      directives: "Be accurate.",
    });

    const emptyVaultRes = await emptyApp.request("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rulesetId: "test-ruleset",
        request: "Principal Engineer",
      }),
    });
    expect(emptyVaultRes.status).toBe(400);
    const emptyBody = (await emptyVaultRes.json()) as { error: string };
    expect(emptyBody.error.toLowerCase()).toContain("no roles");
  });

  it("streams ordered SSE frames for a full mocked generation run", async () => {
    const draftModel = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify(createValidCv()) }],
        finishReason: { unified: "stop", raw: "end_turn" },
        usage: {
          inputTokens: {
            total: 1000,
            noCache: 1000,
            cacheRead: 0,
            cacheWrite: 0,
          },
          outputTokens: { total: 350, text: 350, reasoning: 0 },
        },
        warnings: [],
      }),
    });

    const decisionModel: DecisionModel = {
      provider: "google-decisions",
      modelId: "gemini-decision-1",
      evaluatorKind: "decision-model",
      async evaluate(req: DecisionBatchRequest): Promise<DecisionBatchResult> {
        const answers: DecisionBatchResult["answers"] = {};
        for (const key of Object.keys(req.questions)) {
          // Positive rules want high noul, negative rules want low noul.
          const isNegative =
            key.includes("no-invented-facts") ||
            key.includes("no-job-function-exaggeration");
          answers[key] = {
            type: "noul",
            noul: isNegative ? 0.05 : 0.95,
            confidence: 0.92,
          };
        }
        return {
          answers,
          usage: { inputTokens: 200, outputTokens: 0, durationMs: 12 },
          evaluatorKind: "decision-model",
          provider: "google-decisions",
          modelId: "gemini-decision-1",
        };
      },
    };

    const { app } = await createTempApp({
      llmRegistry: createMockLlmRegistry(draftModel),
      decisionRegistry: createMockDecisionRegistry(decisionModel),
    });

    const res = await app.request("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rulesetId: "principal-2p",
        request: "Principal Platform Engineer at Example Corp",
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");

    const rawBody = await res.text();
    const frames = parseSseFrames(rawBody);
    const eventTypes = frames.map((f) => f.event);

    expect(eventTypes).toEqual([
      "run:start",
      "turn:drafting",
      "turn:drafted",
      "turn:evaluating",
      "turn:evaluated",
      "run:complete",
    ]);

    for (const frame of frames) {
      expect(frame.event).toBe(frame.data.type);
    }

    const completeFrame = frames[frames.length - 1]?.data;
    expect(completeFrame?.type).toBe("run:complete");
    if (completeFrame?.type === "run:complete") {
      expect(completeFrame.status).toBe("passed");
      expect(completeFrame.bestTurnIndex).toBe(1);
      expect(completeFrame.totalTurns).toBe(1);
    }
  });
});
