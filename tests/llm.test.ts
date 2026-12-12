import { describe, expect, it } from "vitest";
import {
  BUILTIN_MODEL_PRICING,
  createLlmRegistry,
  createUsageTracker,
  estimateCallCost,
  extractProviderReportedCostUsd,
  findBuiltinPricingRate,
  LlmNotConfiguredError,
  normalizeTokenUsage,
  parseModelSpec,
  parseMonthlyBudgetUsd,
  parsePricingOverrides,
  resolveRoleModelSpec,
  UsageTracker,
} from "../src/core/llm";
import type { VaultStore } from "../src/core/ports/vault-store";
import {
  LlmUsageEventSchema,
  LlmUsageSummarySchema,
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
    return matches.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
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

describe("LLM config parsing", () => {
  it("parseModelSpec parses valid specs and preserves colons inside model IDs", () => {
    expect(parseModelSpec("anthropic:claude-sonnet-4-5")).toEqual({
      provider: "anthropic",
      modelId: "claude-sonnet-4-5",
      raw: "anthropic:claude-sonnet-4-5",
    });

    expect(parseModelSpec("openai:gpt-5-mini")).toEqual({
      provider: "openai",
      modelId: "gpt-5-mini",
      raw: "openai:gpt-5-mini",
    });

    expect(parseModelSpec("google:gemini-2.5-flash")).toEqual({
      provider: "google",
      modelId: "gemini-2.5-flash",
      raw: "google:gemini-2.5-flash",
    });

    expect(parseModelSpec("  openai-compatible:llama3.2:latest  ")).toEqual({
      provider: "openai-compatible",
      modelId: "llama3.2:latest",
      raw: "openai-compatible:llama3.2:latest",
    });

    expect(
      parseModelSpec("openai-compatible:anthropic/claude-sonnet-4:free"),
    ).toEqual({
      provider: "openai-compatible",
      modelId: "anthropic/claude-sonnet-4:free",
      raw: "openai-compatible:anthropic/claude-sonnet-4:free",
    });
  });

  it("parseModelSpec rejects malformed specs and unknown providers", () => {
    expect(() => parseModelSpec("")).toThrow();
    expect(() => parseModelSpec("claude-sonnet-4-5")).toThrow();
    expect(() => parseModelSpec(":claude-sonnet-4-5")).toThrow();
    expect(() => parseModelSpec("anthropic:")).toThrow();
    expect(() => parseModelSpec("anthropic:   ")).toThrow();
    expect(() => parseModelSpec("bedrock:claude-3")).toThrow(/Unsupported/);
  });

  it("resolveRoleModelSpec prefers per-role override and falls back to LLM_MODEL_DEFAULT", () => {
    const env = {
      LLM_MODEL_DEFAULT: "anthropic:claude-sonnet-4-5",
      LLM_MODEL_INTAKE: "anthropic:claude-haiku-4-5",
      LLM_MODEL_JUDGE: "openai:gpt-5-mini",
    };

    expect(resolveRoleModelSpec("intake", env).spec).toEqual({
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
      raw: "anthropic:claude-haiku-4-5",
    });
    expect(resolveRoleModelSpec("draft", env).spec).toEqual({
      provider: "anthropic",
      modelId: "claude-sonnet-4-5",
      raw: "anthropic:claude-sonnet-4-5",
    });
    expect(resolveRoleModelSpec("judge", env).spec).toEqual({
      provider: "openai",
      modelId: "gpt-5-mini",
      raw: "openai:gpt-5-mini",
    });

    const missing = resolveRoleModelSpec("intake", {});
    expect(missing.spec).toBeUndefined();
    expect(missing.error).toContain("LLM_MODEL_INTAKE");
    expect(missing.error).toContain("LLM_MODEL_DEFAULT");

    const invalid = resolveRoleModelSpec("draft", {
      LLM_MODEL_DEFAULT: "invalid-no-colon",
    });
    expect(invalid.spec).toBeUndefined();
    expect(invalid.error).toBeDefined();
  });

  it("parsePricingOverrides parses valid entries and ignores malformed JSON safely", () => {
    expect(parsePricingOverrides({})).toEqual({});
    expect(
      parsePricingOverrides({ LLM_PRICING_OVERRIDES_JSON: "{not valid json" }),
    ).toEqual({});
    expect(
      parsePricingOverrides({ LLM_PRICING_OVERRIDES_JSON: "[1, 2, 3]" }),
    ).toEqual({});

    const parsed = parsePricingOverrides({
      LLM_PRICING_OVERRIDES_JSON: JSON.stringify({
        "openai-compatible:llama3.2:latest": {
          inputPer1M: 0,
          outputPer1M: 0,
        },
        "custom-model": {
          inputPer1M: 2.5,
          outputPer1M: 7.5,
          cachedInputPer1M: 0.25,
        },
        "invalid-negative": {
          inputPer1M: -1,
          outputPer1M: 2,
        },
        "invalid-missing-output": {
          inputPer1M: 1,
        },
        "invalid-cached": {
          inputPer1M: 1,
          outputPer1M: 2,
          cachedInputPer1M: "bad",
        },
      }),
    });

    expect(parsed).toEqual({
      "openai-compatible:llama3.2:latest": {
        inputPer1M: 0,
        outputPer1M: 0,
      },
      "custom-model": {
        inputPer1M: 2.5,
        outputPer1M: 7.5,
        cachedInputPer1M: 0.25,
      },
    });
  });

  it("parseMonthlyBudgetUsd parses positive finite numbers only", () => {
    expect(parseMonthlyBudgetUsd({})).toBeUndefined();
    expect(
      parseMonthlyBudgetUsd({ LLM_MONTHLY_BUDGET_USD: "" }),
    ).toBeUndefined();
    expect(
      parseMonthlyBudgetUsd({ LLM_MONTHLY_BUDGET_USD: "0" }),
    ).toBeUndefined();
    expect(
      parseMonthlyBudgetUsd({ LLM_MONTHLY_BUDGET_USD: "-5" }),
    ).toBeUndefined();
    expect(
      parseMonthlyBudgetUsd({ LLM_MONTHLY_BUDGET_USD: "abc" }),
    ).toBeUndefined();
    expect(
      parseMonthlyBudgetUsd({ LLM_MONTHLY_BUDGET_USD: "Infinity" }),
    ).toBeUndefined();
    expect(parseMonthlyBudgetUsd({ LLM_MONTHLY_BUDGET_USD: "25.5" })).toBe(
      25.5,
    );
  });
});

describe("LLM registry", () => {
  it("reports unconfigured status cleanly, never exposes secrets, and throws LlmNotConfiguredError", () => {
    const emptyRegistry = createLlmRegistry({});
    const emptyStatus = emptyRegistry.getStatus();

    expect(emptyStatus.roles.intake.configured).toBe(false);
    expect(emptyStatus.roles.draft.configured).toBe(false);
    expect(emptyStatus.roles.judge.configured).toBe(false);
    expect(emptyStatus.roles.intake.reason).toContain("LLM_MODEL_INTAKE");

    expect(() => emptyRegistry.getModel("intake")).toThrow(
      LlmNotConfiguredError,
    );
    try {
      emptyRegistry.getModel("intake");
    } catch (err) {
      expect(err).toBeInstanceOf(LlmNotConfiguredError);
      const typed = err as LlmNotConfiguredError;
      expect(typed.role).toBe("intake");
      expect(typed.reason).toContain("LLM_MODEL_INTAKE");
    }

    // Configured model spec but missing API key for anthropic, while another secret is present in env
    const missingKeyRegistry = createLlmRegistry({
      LLM_MODEL_INTAKE: "anthropic:claude-haiku-4-5",
      LLM_MODEL_DRAFT: "openai:gpt-5",
      LLM_MODEL_JUDGE: "openai-compatible:llama3.2:latest",
      OPENAI_API_KEY: "sk-super-secret-openai-key-12345",
      GOOGLE_GENERATIVE_AI_API_KEY: "AIza-super-secret-google-key",
    });

    const status = missingKeyRegistry.getStatus();
    expect(status.roles.intake).toEqual({
      role: "intake",
      configured: false,
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
      reason: "Missing ANTHROPIC_API_KEY",
    });
    expect(status.roles.draft).toEqual({
      role: "draft",
      configured: true,
      provider: "openai",
      modelId: "gpt-5",
    });
    expect(status.roles.judge).toEqual({
      role: "judge",
      configured: false,
      provider: "openai-compatible",
      modelId: "llama3.2:latest",
      reason: "Missing OPENAI_COMPATIBLE_BASE_URL",
    });

    const serializedStatus = JSON.stringify(status);
    expect(serializedStatus).not.toContain("sk-super-secret-openai-key-12345");
    expect(serializedStatus).not.toContain("AIza-super-secret-google-key");

    expect(() => missingKeyRegistry.getModel("intake")).toThrow(
      LlmNotConfiguredError,
    );
    expect(() => missingKeyRegistry.getModel("judge")).toThrow(
      LlmNotConfiguredError,
    );
  });

  it("instantiates all 4 supported providers with mock env vars", () => {
    const anthropicRegistry = createLlmRegistry({
      LLM_MODEL_DEFAULT: "anthropic:claude-sonnet-4-5",
      ANTHROPIC_API_KEY: "test-anthropic-key",
    });
    const anthropicModel = anthropicRegistry.getModel("intake");
    expect(anthropicModel.provider).toBe("anthropic");
    expect(anthropicModel.modelId).toBe("claude-sonnet-4-5");
    expect(anthropicModel.role).toBe("intake");
    expect(anthropicModel.model).toBeDefined();
    // Cached instance returned on repeated calls
    expect(anthropicRegistry.getModel("intake")).toBe(anthropicModel);

    const openaiRegistry = createLlmRegistry({
      LLM_MODEL_DRAFT: "openai:gpt-5",
      OPENAI_API_KEY: "test-openai-key",
    });
    const openaiModel = openaiRegistry.getModel("draft");
    expect(openaiModel.provider).toBe("openai");
    expect(openaiModel.modelId).toBe("gpt-5");
    expect(openaiModel.model).toBeDefined();

    const googleRegistry = createLlmRegistry({
      LLM_MODEL_JUDGE: "google:gemini-2.5-flash",
      GOOGLE_GENERATIVE_AI_API_KEY: "test-google-key",
    });
    const googleModel = googleRegistry.getModel("judge");
    expect(googleModel.provider).toBe("google");
    expect(googleModel.modelId).toBe("gemini-2.5-flash");
    expect(googleModel.model).toBeDefined();

    // OpenAI-compatible without API key (e.g. local Ollama)
    const ollamaRegistry = createLlmRegistry({
      LLM_MODEL_INTAKE: "openai-compatible:llama3.2:latest",
      OPENAI_COMPATIBLE_BASE_URL: "http://localhost:11434/v1",
    });
    expect(ollamaRegistry.getStatus().roles.intake.configured).toBe(true);
    const ollamaModel = ollamaRegistry.getModel("intake");
    expect(ollamaModel.provider).toBe("openai-compatible");
    expect(ollamaModel.modelId).toBe("llama3.2:latest");
    expect(ollamaModel.model).toBeDefined();

    // OpenAI-compatible with API key and custom name (e.g. OpenRouter)
    const openRouterRegistry = createLlmRegistry({
      LLM_MODEL_INTAKE: "openai-compatible:anthropic/claude-sonnet-4:free",
      OPENAI_COMPATIBLE_BASE_URL: "https://openrouter.ai/api/v1",
      OPENAI_COMPATIBLE_API_KEY: "test-openrouter-key",
      OPENAI_COMPATIBLE_NAME: "openrouter",
    });
    const openRouterModel = openRouterRegistry.getModel("intake");
    expect(openRouterModel.provider).toBe("openai-compatible");
    expect(openRouterModel.modelId).toBe("anthropic/claude-sonnet-4:free");
    expect(openRouterModel.model).toBeDefined();
  });
});

describe("Pricing and cost estimation", () => {
  it("extractProviderReportedCostUsd extracts cost from common metadata shapes", () => {
    expect(extractProviderReportedCostUsd(undefined)).toBeNull();
    expect(extractProviderReportedCostUsd(null)).toBeNull();
    expect(extractProviderReportedCostUsd({})).toBeNull();
    expect(
      extractProviderReportedCostUsd({
        openrouter: { usage: { cost: 0.015 } },
      }),
    ).toBe(0.015);
    expect(extractProviderReportedCostUsd({ gateway: { cost: 0.0042 } })).toBe(
      0.0042,
    );
    expect(extractProviderReportedCostUsd({ provider: { cost: 0 } })).toBe(0);
    expect(extractProviderReportedCostUsd({ cost: 0.123 })).toBe(0.123);
    expect(extractProviderReportedCostUsd({ cost: -1 })).toBeNull();
    expect(
      extractProviderReportedCostUsd({
        openrouter: { usage: { cost: "0.01" } },
      }),
    ).toBeNull();
  });

  it("findBuiltinPricingRate matches exact IDs and longest versioned prefixes", () => {
    expect(findBuiltinPricingRate("claude-sonnet-4-5")).toEqual(
      BUILTIN_MODEL_PRICING["claude-sonnet-4-5"],
    );
    expect(findBuiltinPricingRate("claude-sonnet-4-5-20250929")).toEqual(
      BUILTIN_MODEL_PRICING["claude-sonnet-4-5"],
    );
    expect(findBuiltinPricingRate("claude-sonnet-4-20250514")).toEqual(
      BUILTIN_MODEL_PRICING["claude-sonnet-4"],
    );
    expect(findBuiltinPricingRate("gpt-4o-mini-2024-07-18")).toEqual(
      BUILTIN_MODEL_PRICING["gpt-4o-mini"],
    );
    expect(
      findBuiltinPricingRate("gemini-2.5-flash-lite-preview-06-17"),
    ).toEqual(BUILTIN_MODEL_PRICING["gemini-2.5-flash-lite"]);
    expect(findBuiltinPricingRate("llama3.2:latest")).toBeNull();
  });

  it("estimateCallCost enforces 4-tier precedence and cached input token math", () => {
    const overrides = {
      "anthropic:claude-sonnet-4-5": {
        inputPer1M: 10,
        outputPer1M: 20,
        cachedInputPer1M: 1,
      },
      "claude-sonnet-4-5": {
        inputPer1M: 99,
        outputPer1M: 99,
      },
      "openai-compatible:llama3.2:latest": {
        inputPer1M: 0,
        outputPer1M: 0,
      },
    };

    // Tier 1: provider-reported cost overrides everything
    const tier1 = estimateCallCost({
      provider: "anthropic",
      modelId: "claude-sonnet-4-5",
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      providerMetadata: { openrouter: { usage: { cost: 0.42 } } },
      pricingOverrides: overrides,
    });
    expect(tier1).toEqual({
      estimatedCostUsd: 0.42,
      costSource: "provider",
    });

    // Tier 2a: <provider>:<modelId> override beats <modelId> override and built-in table
    const tier2Qualified = estimateCallCost({
      provider: "anthropic",
      modelId: "claude-sonnet-4-5",
      inputTokens: 1_000_000,
      cachedInputTokens: 400_000,
      outputTokens: 500_000,
      pricingOverrides: overrides,
    });
    // (600k * 10 + 400k * 1 + 500k * 20) / 1M = 6 + 0.4 + 10 = 16.4
    expect(tier2Qualified.costSource).toBe("estimated");
    expect(tier2Qualified.estimatedCostUsd).toBeCloseTo(16.4, 8);

    // Tier 2b: unqualified <modelId> override when qualified key absent
    const tier2Unqualified = estimateCallCost({
      provider: "openai-compatible",
      modelId: "claude-sonnet-4-5",
      inputTokens: 1_000_000,
      outputTokens: 0,
      pricingOverrides: overrides,
    });
    expect(tier2Unqualified.costSource).toBe("estimated");
    expect(tier2Unqualified.estimatedCostUsd).toBeCloseTo(99, 8);

    // Tier 2c: local model priced explicitly at $0
    const tier2Zero = estimateCallCost({
      provider: "openai-compatible",
      modelId: "llama3.2:latest",
      inputTokens: 50_000,
      outputTokens: 10_000,
      pricingOverrides: overrides,
    });
    expect(tier2Zero).toEqual({
      estimatedCostUsd: 0,
      costSource: "estimated",
    });

    // Tier 3: built-in pricing table with cached input tokens
    // claude-sonnet-4-5: input=3, cached=0.3, output=15
    const tier3 = estimateCallCost({
      provider: "anthropic",
      modelId: "claude-sonnet-4-5-20250929",
      inputTokens: 1_000_000,
      cachedInputTokens: 500_000,
      outputTokens: 200_000,
    });
    // (500k * 3 + 500k * 0.3 + 200k * 15) / 1M = 1.5 + 0.15 + 3.0 = 4.65
    expect(tier3.costSource).toBe("estimated");
    expect(tier3.estimatedCostUsd).toBeCloseTo(4.65, 8);

    // Tier 4: unknown model -> null + "unknown"
    const tier4 = estimateCallCost({
      provider: "openai-compatible",
      modelId: "my-local-finetune-v1",
      inputTokens: 10_000,
      outputTokens: 2_000,
    });
    expect(tier4).toEqual({
      estimatedCostUsd: null,
      costSource: "unknown",
    });
  });
});

describe("UsageTracker and token normalization", () => {
  it("normalizeTokenUsage handles AI SDK v7 nested details, flat fields, and legacy fields", () => {
    expect(
      normalizeTokenUsage({
        inputTokens: 1200,
        outputTokens: 300,
        inputTokenDetails: {
          noCacheTokens: 800,
          cacheReadTokens: 400,
          cacheWriteTokens: 0,
        },
        totalTokens: 1500,
      }),
    ).toEqual({
      inputTokens: 1200,
      outputTokens: 300,
      cachedInputTokens: 400,
      totalTokens: 1500,
    });

    expect(
      normalizeTokenUsage({
        promptTokens: 500,
        completionTokens: 100,
        cachedInputTokens: 50,
      }),
    ).toEqual({
      inputTokens: 500,
      outputTokens: 100,
      cachedInputTokens: 50,
      totalTokens: 600,
    });

    expect(normalizeTokenUsage(undefined)).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    });
  });

  it("persists monthly JSONL shards, skips malformed lines, and aggregates today/month/all summaries", async () => {
    const store = new MemoryVaultStore();
    const tracker = new UsageTracker({
      store,
      monthlyBudgetUsd: 10,
    });

    // Previous month event (2026-11)
    const novEvent = await tracker.record({
      role: "draft",
      operation: "cv-draft",
      provider: "openai",
      modelId: "gpt-4o",
      usage: { inputTokens: 1_000_000, outputTokens: 100_000 },
      durationMs: 1200,
      timestamp: new Date("2026-11-20T10:00:00.000Z"),
    });
    expect(LlmUsageEventSchema.safeParse(novEvent).success).toBe(true);

    // Current month, earlier day (2026-12-05) -> $4.65 (claude-sonnet-4-5)
    await tracker.record({
      role: "intake",
      operation: "brain-dump",
      provider: "anthropic",
      modelId: "claude-sonnet-4-5",
      usage: {
        inputTokens: 1_000_000,
        outputTokens: 200_000,
        inputTokenDetails: { cacheReadTokens: 500_000 },
      },
      durationMs: 2400,
      timestamp: new Date("2026-12-05T09:00:00.000Z"),
    });

    // Current month, today (2026-12-12) -> $3.50 via provider cost
    await tracker.record({
      role: "intake",
      operation: "interviewer-turn",
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
      usage: { inputTokens: 10_000, outputTokens: 2_000 },
      providerMetadata: { openrouter: { usage: { cost: 3.5 } } },
      durationMs: 850,
      timestamp: new Date("2026-12-12T14:30:00.000Z"),
    });

    // Current month, today (2026-12-12) -> unpriced model
    await tracker.record({
      role: "judge",
      operation: "cv-judge",
      provider: "openai-compatible",
      modelId: "custom-unpriced-model",
      usage: { inputTokens: 5_000, outputTokens: 1_000 },
      durationMs: 600,
      timestamp: new Date("2026-12-12T15:00:00.000Z"),
    });

    // Verify shard paths written
    expect(await store.list("usage")).toEqual([
      "usage/2026-11.jsonl",
      "usage/2026-12.jsonl",
    ]);

    // Inject malformed JSON and schema-invalid lines into December shard
    const decContent = (await store.read("usage/2026-12.jsonl")) ?? "";
    await store.write(
      "usage/2026-12.jsonl",
      `${decContent}{broken json line\n{"id":"missing-fields"}\n`,
    );

    const now = new Date("2026-12-12T18:00:00.000Z");

    // Today summary: 2 events (3.50 + unpriced), but budget.monthSpendUsd reflects full month (4.65 + 3.50 = 8.15 -> 81.5% -> warning)
    const todaySummary = await tracker.getSummary("today", now);
    expect(LlmUsageSummarySchema.safeParse(todaySummary).success).toBe(true);
    expect(todaySummary.totalCalls).toBe(2);
    expect(todaySummary.inputTokens).toBe(15_000);
    expect(todaySummary.outputTokens).toBe(3_000);
    expect(todaySummary.totalTokens).toBe(18_000);
    expect(todaySummary.estimatedCostUsd).toBeCloseTo(3.5, 6);
    expect(todaySummary.hasUnpricedCalls).toBe(true);
    expect(todaySummary.recentEvents[0]?.operation).toBe("cv-judge");
    expect(todaySummary.recentEvents[1]?.operation).toBe("interviewer-turn");
    expect(todaySummary.budget.monthSpendUsd).toBeCloseTo(8.15, 6);
    expect(todaySummary.budget.percentUsed).toBeCloseTo(81.5, 4);
    expect(todaySummary.budget.status).toBe("warning");

    // Month summary: 3 events in Dec
    const monthSummary = await tracker.getSummary("month", now);
    expect(monthSummary.totalCalls).toBe(3);
    expect(monthSummary.cachedInputTokens).toBe(500_000);
    expect(monthSummary.estimatedCostUsd).toBeCloseTo(8.15, 6);
    expect(monthSummary.hasUnpricedCalls).toBe(true);
    expect(monthSummary.byRole.intake?.calls).toBe(2);
    expect(monthSummary.byRole.judge?.calls).toBe(1);
    expect(monthSummary.byModel["anthropic:claude-sonnet-4-5"]?.calls).toBe(1);
    expect(monthSummary.byModel["anthropic:claude-haiku-4-5"]?.calls).toBe(1);
    expect(
      monthSummary.byModel["openai-compatible:custom-unpriced-model"]
        ?.hasUnpricedCalls,
    ).toBe(true);
    expect(monthSummary.byOperation["brain-dump"]?.calls).toBe(1);
    expect(monthSummary.byOperation["interviewer-turn"]?.calls).toBe(1);
    expect(monthSummary.byOperation["cv-judge"]?.calls).toBe(1);

    // All-time summary: 4 events across Nov + Dec; budget.monthSpendUsd stays Dec-only (8.15)
    const allSummary = await tracker.getSummary("all", now);
    expect(allSummary.totalCalls).toBe(4);
    // Nov gpt-4o: (1M * 2.5 + 100k * 10) / 1M = 3.5; total = 8.15 + 3.5 = 11.65
    expect(allSummary.estimatedCostUsd).toBeCloseTo(11.65, 6);
    expect(allSummary.byRole.draft?.calls).toBe(1);
    expect(allSummary.budget.monthSpendUsd).toBeCloseTo(8.15, 6);
    expect(allSummary.budget.status).toBe("warning");
  });

  it("computes budget statuses unset, ok, warning, and exceeded accurately", async () => {
    const store = new MemoryVaultStore();
    const now = new Date("2026-12-12T12:00:00.000Z");

    // Unset budget
    const unsetTracker = createUsageTracker(store, {});
    await unsetTracker.record({
      role: "intake",
      operation: "brain-dump",
      provider: "openai",
      modelId: "gpt-4o",
      usage: { inputTokens: 1000, outputTokens: 500 },
      providerMetadata: { cost: 5 },
      durationMs: 100,
      timestamp: now,
    });
    const unsetSummary = await unsetTracker.getSummary("month", now);
    expect(unsetSummary.budget).toEqual({
      monthSpendUsd: 5,
      status: "unset",
    });

    // Ok (< 80%): 5 / 10 = 50%
    const okTracker = createUsageTracker(store, {
      LLM_MONTHLY_BUDGET_USD: "10",
    });
    const okSummary = await okTracker.getSummary("month", now);
    expect(okSummary.budget.status).toBe("ok");
    expect(okSummary.budget.percentUsed).toBeCloseTo(50, 6);

    // Warning (exact 80%): 5 / 6.25 = 80%
    const warnTracker = createUsageTracker(store, {
      LLM_MONTHLY_BUDGET_USD: "6.25",
    });
    const warnSummary = await warnTracker.getSummary("month", now);
    expect(warnSummary.budget.status).toBe("warning");
    expect(warnSummary.budget.percentUsed).toBeCloseTo(80, 6);

    // Exceeded (>= 100%): 5 / 5 = 100%
    const exceededTracker = createUsageTracker(store, {
      LLM_MONTHLY_BUDGET_USD: "5",
    });
    const exceededSummary = await exceededTracker.getSummary("month", now);
    expect(exceededSummary.budget.status).toBe("exceeded");
    expect(exceededSummary.budget.percentUsed).toBeCloseTo(100, 6);
  });

  it("caps recentEvents to the latest 50 events sorted newest-first", async () => {
    const store = new MemoryVaultStore();
    const tracker = new UsageTracker({ store });
    const baseMs = Date.parse("2026-12-12T00:00:00.000Z");

    for (let i = 0; i < 60; i += 1) {
      await tracker.record({
        role: "intake",
        operation: `op-${i}`,
        provider: "openai",
        modelId: "gpt-5-nano",
        usage: { inputTokens: 100, outputTokens: 50 },
        durationMs: 50,
        timestamp: new Date(baseMs + i * 1000),
      });
    }

    const summary = await tracker.getSummary(
      "month",
      new Date("2026-12-12T12:00:00.000Z"),
    );
    expect(summary.totalCalls).toBe(60);
    expect(summary.recentEvents).toHaveLength(50);
    expect(summary.recentEvents[0]?.operation).toBe("op-59");
    expect(summary.recentEvents[49]?.operation).toBe("op-10");
  });
});
