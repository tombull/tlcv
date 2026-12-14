import type { LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import {
  createDecisionRegistry,
  DEFAULT_GOOGLE_DECISIONS_BASE_URL,
  DEFAULT_TYPESAFE_BASE_URL,
  DecisionNotConfiguredError,
  DecisionProviderError,
  type FetchLike,
  GenerativeJudgeFallbackAdapter,
  GoogleDecisionsAdapter,
  parseDecisionModelSpec,
  TypeSafeJevAdapter,
} from "../src/core/decision";
import {
  createLlmRegistry,
  findBuiltinPricingRate,
  type GenerativeLlmRole,
  type LlmRegistry,
  UsageTracker,
} from "../src/core/llm";
import type { VaultStore } from "../src/core/ports/vault-store";

class MemoryVaultStore implements VaultStore {
  readonly files = new Map<string, string>();
  private readonly delayMs: number;

  constructor(delayMs = 0) {
    this.delayMs = delayMs;
  }

  private async maybeDelay(): Promise<void> {
    if (this.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    }
  }

  async list(prefix: string): Promise<string[]> {
    await this.maybeDelay();
    const normalized = prefix.endsWith("/") ? prefix : `${prefix}/`;
    const matches: string[] = [];
    for (const key of this.files.keys()) {
      if (key === prefix || key.startsWith(normalized)) {
        matches.push(key);
      }
    }
    return matches.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  async read(path: string): Promise<string | null> {
    await this.maybeDelay();
    return this.files.get(path) ?? null;
  }

  async write(path: string, content: string): Promise<void> {
    await this.maybeDelay();
    this.files.set(path, content);
  }

  async delete(path: string): Promise<void> {
    await this.maybeDelay();
    this.files.delete(path);
  }
}

function createMockLlmRegistry(
  model: LanguageModel,
  provider: "anthropic" | "openai" = "anthropic",
  modelId = "claude-haiku-4-5",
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

describe("Decision model config parsing & registry resolution", () => {
  it("parseDecisionModelSpec parses valid specs and preserves slashes/colons in model IDs", () => {
    expect(
      parseDecisionModelSpec("google-decisions:gemini-decision-1"),
    ).toEqual({
      provider: "google-decisions",
      modelId: "gemini-decision-1",
      raw: "google-decisions:gemini-decision-1",
    });

    expect(parseDecisionModelSpec("  typesafe:typesafe/jev-1.14  ")).toEqual({
      provider: "typesafe",
      modelId: "typesafe/jev-1.14",
      raw: "typesafe:typesafe/jev-1.14",
    });

    expect(parseDecisionModelSpec("typesafe:typesafe/jev:canary")).toEqual({
      provider: "typesafe",
      modelId: "typesafe/jev:canary",
      raw: "typesafe:typesafe/jev:canary",
    });
  });

  it("parseDecisionModelSpec rejects malformed specs and unsupported providers", () => {
    expect(() => parseDecisionModelSpec("")).toThrow();
    expect(() => parseDecisionModelSpec("gemini-decision-1")).toThrow();
    expect(() => parseDecisionModelSpec(":gemini-decision-1")).toThrow();
    expect(() => parseDecisionModelSpec("google-decisions:")).toThrow();
    expect(() => parseDecisionModelSpec("google-decisions:   ")).toThrow();
    expect(() => parseDecisionModelSpec("anthropic:claude-haiku-4-5")).toThrow(
      /Unsupported decision provider/,
    );
  });

  it("fails loudly without falling back to judge when LLM_MODEL_DECISION is invalid or missing its API key", () => {
    const configuredJudgeLlm = createLlmRegistry({
      LLM_MODEL_JUDGE: "anthropic:claude-haiku-4-5",
      ANTHROPIC_API_KEY: "sk-ant-test-secret",
    });

    const invalidSpecReg = createDecisionRegistry(
      {
        LLM_MODEL_DECISION: "unknown-provider:foo",
        ANTHROPIC_API_KEY: "sk-ant-test-secret",
      },
      configuredJudgeLlm,
    );
    expect(invalidSpecReg.getStatus()).toEqual({
      roleStatus: {
        role: "decision",
        configured: false,
        reason: expect.stringContaining("Unsupported decision provider"),
      },
      evaluator: {
        mode: "unconfigured",
        reason: expect.stringContaining("Unsupported decision provider"),
      },
    });
    expect(() => invalidSpecReg.getModel()).toThrow(DecisionNotConfiguredError);

    const missingGoogleKeyReg = createDecisionRegistry(
      {
        LLM_MODEL_DECISION: "google-decisions:gemini-decision-1",
      },
      configuredJudgeLlm,
    );
    expect(missingGoogleKeyReg.getStatus()).toEqual({
      roleStatus: {
        role: "decision",
        configured: false,
        provider: "google-decisions",
        modelId: "gemini-decision-1",
        reason: "Missing GOOGLE_GENERATIVE_AI_API_KEY",
      },
      evaluator: {
        mode: "unconfigured",
        provider: "google-decisions",
        modelId: "gemini-decision-1",
        reason: "Missing GOOGLE_GENERATIVE_AI_API_KEY",
      },
    });
    expect(() => missingGoogleKeyReg.getModel()).toThrow(
      DecisionNotConfiguredError,
    );

    const missingTypeSafeKeyReg = createDecisionRegistry(
      {
        LLM_MODEL_DECISION: "typesafe:typesafe/jev-1.14",
      },
      configuredJudgeLlm,
    );
    expect(missingTypeSafeKeyReg.getStatus()).toEqual({
      roleStatus: {
        role: "decision",
        configured: false,
        provider: "typesafe",
        modelId: "typesafe/jev-1.14",
        reason: "Missing TYPESAFE_API_KEY",
      },
      evaluator: {
        mode: "unconfigured",
        provider: "typesafe",
        modelId: "typesafe/jev-1.14",
        reason: "Missing TYPESAFE_API_KEY",
      },
    });
    expect(() => missingTypeSafeKeyReg.getModel()).toThrow(
      DecisionNotConfiguredError,
    );
  });

  it("automatically falls back to judge when LLM_MODEL_DECISION is unset, and reports unconfigured when neither is set", () => {
    const mockModel = new MockLanguageModelV4({
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
    });
    const mockLlmRegistry = createMockLlmRegistry(mockModel);

    const fallbackRegistry = createDecisionRegistry({}, mockLlmRegistry);
    expect(fallbackRegistry.getStatus()).toEqual({
      roleStatus: {
        role: "decision",
        configured: false,
        reason: "LLM_MODEL_DECISION not set; falling back to judge role",
      },
      evaluator: {
        mode: "judge-fallback",
        provider: "anthropic",
        modelId: "claude-haiku-4-5",
      },
    });

    const model1 = fallbackRegistry.getModel();
    const model2 = fallbackRegistry.getModel();
    expect(model1).toBe(model2);
    expect(model1).toBeInstanceOf(GenerativeJudgeFallbackAdapter);
    expect(model1.evaluatorKind).toBe("judge-fallback");
    expect(model1.provider).toBe("anthropic");
    expect(model1.modelId).toBe("claude-haiku-4-5");

    const emptyLlmRegistry = createLlmRegistry({});
    const unconfiguredRegistry = createDecisionRegistry({}, emptyLlmRegistry);
    const unconfiguredStatus = unconfiguredRegistry.getStatus();
    expect(unconfiguredStatus.roleStatus.configured).toBe(false);
    expect(unconfiguredStatus.evaluator.mode).toBe("unconfigured");
    expect(unconfiguredStatus.evaluator.reason).toContain("LLM_MODEL_DECISION");
    expect(() => unconfiguredRegistry.getModel()).toThrow(
      DecisionNotConfiguredError,
    );
  });

  it("configures GoogleDecisionsAdapter and TypeSafeJevAdapter without leaking API keys in status", () => {
    const emptyLlm = createLlmRegistry({});
    const googleSecret = "AIza-super-secret-google-key";
    const typesafeSecret = "ts-super-secret-key";

    const googleReg = createDecisionRegistry(
      {
        LLM_MODEL_DECISION: "google-decisions:gemini-decision-1",
        GOOGLE_GENERATIVE_AI_API_KEY: googleSecret,
      },
      emptyLlm,
    );
    expect(googleReg.getStatus()).toEqual({
      roleStatus: {
        role: "decision",
        configured: true,
        provider: "google-decisions",
        modelId: "gemini-decision-1",
      },
      evaluator: {
        mode: "decision-model",
        provider: "google-decisions",
        modelId: "gemini-decision-1",
      },
    });
    expect(JSON.stringify(googleReg.getStatus())).not.toContain(googleSecret);
    expect(googleReg.getModel()).toBeInstanceOf(GoogleDecisionsAdapter);

    const typesafeReg = createDecisionRegistry(
      {
        LLM_MODEL_DECISION: "typesafe:typesafe/jev-1.14",
        TYPESAFE_API_KEY: typesafeSecret,
      },
      emptyLlm,
    );
    expect(typesafeReg.getStatus()).toEqual({
      roleStatus: {
        role: "decision",
        configured: true,
        provider: "typesafe",
        modelId: "typesafe/jev-1.14",
      },
      evaluator: {
        mode: "decision-model",
        provider: "typesafe",
        modelId: "typesafe/jev-1.14",
      },
    });
    expect(JSON.stringify(typesafeReg.getStatus())).not.toContain(
      typesafeSecret,
    );
    expect(typesafeReg.getModel()).toBeInstanceOf(TypeSafeJevAdapter);
  });
});

describe("GoogleDecisionsAdapter", () => {
  it("sends expected endpoint, headers, noul payload with/without criteria, and parses response", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mockFetch: FetchLike = vi.fn(async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          answers: {
            accurateDates: { type: "noul", noul: 0.94, confidence: 0.88 },
            noFluff: { noul: 0.81 },
          },
          usageMetadata: {
            inputTokenCount: 1450,
            outputTokenCount: 0,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const adapter = new GoogleDecisionsAdapter({
      modelId: "gemini-decision-1",
      apiKey: "goog-key-123",
      fetchImpl: mockFetch,
    });

    const controller = new AbortController();
    const result = await adapter.evaluate({
      context:
        "Source: Worked 2021-03 to 2024-05. CV: Worked 2021-03 to 2024-05.",
      questions: {
        accurateDates: {
          type: "noul",
          instructions: "Are all dates consistent with the source?",
          trueDescription: "All dates match.",
          falseDescription: "Any date contradicts source.",
        },
        noFluff: {
          type: "noul",
          instructions: "Is the tone concise and concrete?",
        },
      },
      signal: controller.signal,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(DEFAULT_GOOGLE_DECISIONS_BASE_URL);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.signal).toBe(controller.signal);
    expect(calls[0]?.init?.headers).toEqual({
      "Content-Type": "application/json",
      "x-goog-api-key": "goog-key-123",
    });

    const sentBody = JSON.parse(String(calls[0]?.init?.body)) as Record<
      string,
      unknown
    >;
    expect(sentBody).toEqual({
      model: "gemini-decision-1",
      input:
        "Source: Worked 2021-03 to 2024-05. CV: Worked 2021-03 to 2024-05.",
      questions: {
        accurateDates: {
          type: "noul",
          instructions: "Are all dates consistent with the source?",
          criteria: {
            true_description: "All dates match.",
            false_description: "Any date contradicts source.",
          },
        },
        noFluff: {
          type: "noul",
          instructions: "Is the tone concise and concrete?",
        },
      },
    });
    const noFluffQuestion = (
      sentBody.questions as Record<string, Record<string, unknown>>
    ).noFluff;
    expect(noFluffQuestion).toBeDefined();
    expect(noFluffQuestion ? "criteria" in noFluffQuestion : true).toBe(false);

    expect(result.evaluatorKind).toBe("decision-model");
    expect(result.provider).toBe("google-decisions");
    expect(result.modelId).toBe("gemini-decision-1");
    expect(result.answers).toEqual({
      accurateDates: { type: "noul", noul: 0.94, confidence: 0.88 },
      noFluff: { type: "noul", noul: 0.81 },
    });
    expect(result.usage.inputTokens).toBe(1450);
    expect(result.usage.outputTokens).toBe(0);
    expect(result.usage.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("redacts echoed API keys and truncates long HTTP error bodies", async () => {
    const secretKey = "AIza-VERY-SECRET-TOKEN-999";
    const longError = `Invalid key ${secretKey}: ${"x".repeat(500)}`;
    const mockFetch: FetchLike = vi.fn(
      async () => new Response(longError, { status: 403 }),
    );

    const adapter = new GoogleDecisionsAdapter({
      modelId: "gemini-decision-1",
      apiKey: secretKey,
      baseUrl: "https://proxy.example.com/decisions",
      fetchImpl: mockFetch,
    });

    let caught: unknown;
    try {
      await adapter.evaluate({
        context: "ctx",
        questions: { q1: { type: "noul", instructions: "True?" } },
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(DecisionProviderError);
    const providerErr = caught as DecisionProviderError;
    expect(providerErr.provider).toBe("google-decisions");
    expect(providerErr.status).toBe(403);
    expect(providerErr.message).not.toContain(secretKey);
    expect(providerErr.message).toContain("[REDACTED]");
    expect(providerErr.message.length).toBeLessThan(400);
  });

  it("throws DecisionProviderError when a requested question key is missing from response", async () => {
    const mockFetch: FetchLike = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            answers: { q1: { noul: 0.9 } },
            usageMetadata: { promptTokenCount: 200 },
          }),
          { status: 200 },
        ),
    );

    const adapter = new GoogleDecisionsAdapter({
      modelId: "gemini-decision-1",
      apiKey: "key",
      fetchImpl: mockFetch,
    });

    await expect(
      adapter.evaluate({
        context: "ctx",
        questions: {
          q1: { type: "noul", instructions: "Q1?" },
          q2: { type: "noul", instructions: "Q2?" },
        },
      }),
    ).rejects.toThrow(/missing answers for keys: q2/);
  });
});

describe("TypeSafeJevAdapter", () => {
  it("sends Bearer auth, folds criteria into instructions, and maps usage.cost to providerReportedCostUsd", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mockFetch: FetchLike = vi.fn(async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          answers: {
            supportedMetrics: { type: "noul", noul: 0.89, confidence: 0.91 },
            plainCheck: { noul: 0.72 },
          },
          usage: {
            input_tokens: 2400,
            output_tokens: 0,
            cost: 0.0001008,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const adapter = new TypeSafeJevAdapter({
      modelId: "typesafe/jev-1.14",
      apiKey: "ts-secret-token",
      fetchImpl: mockFetch,
    });

    const result = await adapter.evaluate({
      context: "Vault + CV text",
      questions: {
        supportedMetrics: {
          type: "noul",
          instructions: "Are all metrics supported by source files?",
          trueDescription: "Every number appears in source.",
          falseDescription: "Any metric is invented.",
        },
        plainCheck: {
          type: "noul",
          instructions: "Is the writing clear?",
        },
      },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(DEFAULT_TYPESAFE_BASE_URL);
    expect(calls[0]?.init?.headers).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer ts-secret-token",
    });

    const sentBody = JSON.parse(String(calls[0]?.init?.body)) as Record<
      string,
      unknown
    >;
    expect(sentBody).toEqual({
      model: "typesafe/jev-1.14",
      state: "Vault + CV text",
      questions: {
        supportedMetrics: {
          type: "noul",
          instructions:
            "Are all metrics supported by source files?\nTrue: Every number appears in source.\nFalse: Any metric is invented.",
        },
        plainCheck: {
          type: "noul",
          instructions: "Is the writing clear?",
        },
      },
    });

    expect(result.evaluatorKind).toBe("decision-model");
    expect(result.provider).toBe("typesafe");
    expect(result.modelId).toBe("typesafe/jev-1.14");
    expect(result.answers).toEqual({
      supportedMetrics: { type: "noul", noul: 0.89, confidence: 0.91 },
      plainCheck: { type: "noul", noul: 0.72 },
    });
    expect(result.usage.inputTokens).toBe(2400);
    expect(result.usage.outputTokens).toBe(0);
    expect(result.usage.providerReportedCostUsd).toBeCloseTo(0.0001008, 10);
  });

  it("redacts API keys on HTTP 500 errors", async () => {
    const secretKey = "ts-live-key-abc123";
    const mockFetch: FetchLike = vi.fn(
      async () =>
        new Response(`Upstream error for token ${secretKey}`, { status: 500 }),
    );

    const adapter = new TypeSafeJevAdapter({
      modelId: "typesafe/jev-1.14",
      apiKey: secretKey,
      fetchImpl: mockFetch,
    });

    let caught: unknown;
    try {
      await adapter.evaluate({
        context: "ctx",
        questions: { q1: { type: "noul", instructions: "Q1?" } },
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(DecisionProviderError);
    const providerErr = caught as DecisionProviderError;
    expect(providerErr.provider).toBe("typesafe");
    expect(providerErr.status).toBe(500);
    expect(providerErr.message).not.toContain(secretKey);
    expect(providerErr.message).toContain("[REDACTED]");
  });
});

describe("GenerativeJudgeFallbackAdapter", () => {
  it("maps structured array output to DecisionBatchResult with probability, rationale, and usage", async () => {
    const mockModel = new MockLanguageModelV4({
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
      doGenerate: async () => ({
        content: [
          {
            type: "text",
            text: JSON.stringify({
              answers: [
                {
                  key: "accurate-dates",
                  probability: 0.95,
                  rationale:
                    "Start and end dates match the vault role exactly.",
                },
                {
                  key: "no-exaggeration",
                  probability: 0.15,
                  rationale: "Title was inflated from Senior to VP.",
                },
              ],
            }),
          },
        ],
        finishReason: { unified: "stop", raw: "end_turn" },
        usage: {
          inputTokens: {
            total: 900,
            noCache: 900,
            cacheRead: 0,
            cacheWrite: 0,
          },
          outputTokens: {
            total: 120,
            text: 120,
            reasoning: 0,
          },
        },
        warnings: [],
      }),
    });

    const adapter = new GenerativeJudgeFallbackAdapter({
      role: "judge",
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
      model: mockModel,
    });

    const result = await adapter.evaluate({
      context:
        "Vault role: Senior Engineer (2021-03). CV: VP Engineering (2021-03).",
      questions: {
        "accurate-dates": {
          type: "noul",
          instructions: "Are all dates consistent with the source?",
        },
        "no-exaggeration": {
          type: "noul",
          instructions: "Is the job title free of exaggeration?",
        },
      },
    });

    expect(result.evaluatorKind).toBe("judge-fallback");
    expect(result.provider).toBe("anthropic");
    expect(result.modelId).toBe("claude-haiku-4-5");
    expect(result.answers).toEqual({
      "accurate-dates": {
        type: "noul",
        noul: 0.95,
        rationale: "Start and end dates match the vault role exactly.",
      },
      "no-exaggeration": {
        type: "noul",
        noul: 0.15,
        rationale: "Title was inflated from Senior to VP.",
      },
    });
    expect(result.usage.inputTokens).toBe(900);
    expect(result.usage.outputTokens).toBe(120);
    expect(result.usage.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("throws DecisionProviderError if judge omits a requested question key", async () => {
    const mockModel = new MockLanguageModelV4({
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
      doGenerate: async () => ({
        content: [
          {
            type: "text",
            text: JSON.stringify({
              answers: [
                {
                  key: "q1",
                  probability: 0.8,
                  rationale: "Looks supported.",
                },
              ],
            }),
          },
        ],
        finishReason: { unified: "stop", raw: "end_turn" },
        usage: {
          inputTokens: {
            total: 100,
            noCache: 100,
            cacheRead: 0,
            cacheWrite: 0,
          },
          outputTokens: { total: 20, text: 20, reasoning: 0 },
        },
        warnings: [],
      }),
    });

    const adapter = new GenerativeJudgeFallbackAdapter({
      role: "judge",
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
      model: mockModel,
    });

    await expect(
      adapter.evaluate({
        context: "ctx",
        questions: {
          q1: { type: "noul", instructions: "Q1?" },
          q2: { type: "noul", instructions: "Q2?" },
        },
      }),
    ).rejects.toThrow(DecisionProviderError);
  });
});

describe("Decision model pricing & UsageTracker integration", () => {
  it("resolves built-in pricing for gemini-decision-1 and versioned typesafe/jev-1.14", () => {
    expect(findBuiltinPricingRate("gemini-decision-1")).toEqual({
      inputPer1M: 0.1,
      outputPer1M: 0,
    });
    expect(findBuiltinPricingRate("typesafe/jev-1.14")).toEqual({
      inputPer1M: 0.042,
      outputPer1M: 0,
    });
  });

  it("records decision model usage with both estimated and provider-reported costs", async () => {
    const store = new MemoryVaultStore();
    const tracker = new UsageTracker({ store });
    const now = new Date("2026-04-15T12:00:00.000Z");

    const geminiEvent = await tracker.record({
      role: "decision",
      operation: "cv-fidelity-check",
      provider: "google-decisions",
      modelId: "gemini-decision-1",
      usage: { inputTokens: 500_000, outputTokens: 0 },
      durationMs: 140,
      timestamp: now,
    });
    expect(geminiEvent.costSource).toBe("estimated");
    expect(geminiEvent.estimatedCostUsd).toBeCloseTo(0.05, 8);

    const jevEstimatedEvent = await tracker.record({
      role: "decision",
      operation: "cv-fidelity-check",
      provider: "typesafe",
      modelId: "typesafe/jev-1.14",
      usage: { inputTokens: 1_000_000, outputTokens: 0 },
      durationMs: 110,
      timestamp: now,
    });
    expect(jevEstimatedEvent.costSource).toBe("estimated");
    expect(jevEstimatedEvent.estimatedCostUsd).toBeCloseTo(0.042, 8);

    const jevProviderEvent = await tracker.record({
      role: "decision",
      operation: "cv-fuzzy-check",
      provider: "typesafe",
      modelId: "typesafe/jev-1.14",
      usage: { inputTokens: 250_000, outputTokens: 0 },
      providerMetadata: { cost: 0.0115 },
      durationMs: 95,
      timestamp: now,
    });
    expect(jevProviderEvent.costSource).toBe("provider");
    expect(jevProviderEvent.estimatedCostUsd).toBeCloseTo(0.0115, 8);

    const summary = await tracker.getSummary("month", now);
    expect(summary.totalCalls).toBe(3);
    expect(summary.byRole.decision?.calls).toBe(3);
    expect(summary.estimatedCostUsd).toBeCloseTo(0.05 + 0.042 + 0.0115, 8);
  });

  it("serializes concurrent Promise.all UsageTracker.record calls with zero lost events", async () => {
    const store = new MemoryVaultStore(5);
    const tracker = new UsageTracker({ store });
    const now = new Date("2026-04-15T12:00:00.000Z");
    const count = 20;

    await Promise.all(
      Array.from({ length: count }, (_, idx) =>
        tracker.record({
          role: "decision",
          operation: `cv-fidelity-check-${idx}`,
          provider: "google-decisions",
          modelId: "gemini-decision-1",
          usage: { inputTokens: 1000, outputTokens: 0 },
          durationMs: 50,
          timestamp: now,
        }),
      ),
    );

    const summary = await tracker.getSummary("month", now);
    expect(summary.totalCalls).toBe(count);
    expect(summary.inputTokens).toBe(count * 1000);
    expect(summary.outputTokens).toBe(0);
    expect(summary.recentEvents).toHaveLength(count);
  });
});
