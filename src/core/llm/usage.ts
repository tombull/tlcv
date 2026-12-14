import {
  type LlmBudgetStatus,
  type LlmProviderId,
  type LlmRole,
  type LlmUsageBucket,
  type LlmUsageEvent,
  LlmUsageEventSchema,
  type LlmUsageRange,
  type LlmUsageSummary,
} from "../../shared/schemas";
import type { VaultStore } from "../ports/vault-store";
import { parseMonthlyBudgetUsd, parsePricingOverrides } from "./config";
import { estimateCallCost, type ModelPricingRate } from "./pricing";
import type { LlmEnv } from "./types";

const USAGE_SHARD_PATTERN = /^usage\/\d{4}-\d{2}\.jsonl$/;
const RECENT_EVENTS_LIMIT = 50;

export interface NormalizedTokenUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  totalTokens: number;
}

export interface RecordUsageInput {
  role: LlmRole;
  operation: string;
  provider: LlmProviderId;
  modelId: string;
  usage?: unknown;
  providerMetadata?: unknown;
  durationMs: number;
  timestamp?: Date;
}

export interface UsageTrackerOptions {
  store: VaultStore;
  pricingOverrides?: Record<string, ModelPricingRate>;
  monthlyBudgetUsd?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toNonNegativeInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  return undefined;
}

/**
 * Normalizes AI SDK usage objects across versions (v5/v6/v7 `inputTokens`/`outputTokens`,
 * `inputTokenDetails.cacheReadTokens`, `cachedInputTokens`, and legacy `promptTokens`/`completionTokens`).
 */
export function normalizeTokenUsage(rawUsage: unknown): NormalizedTokenUsage {
  if (!isRecord(rawUsage)) {
    return { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  }

  const inputTokens =
    toNonNegativeInt(rawUsage.inputTokens) ??
    toNonNegativeInt(rawUsage.promptTokens) ??
    0;

  const outputTokens =
    toNonNegativeInt(rawUsage.outputTokens) ??
    toNonNegativeInt(rawUsage.completionTokens) ??
    0;

  const inputDetails = isRecord(rawUsage.inputTokenDetails)
    ? rawUsage.inputTokenDetails
    : undefined;

  const cachedInputTokens =
    toNonNegativeInt(rawUsage.cachedInputTokens) ??
    toNonNegativeInt(inputDetails?.cacheReadTokens);

  const totalTokens =
    toNonNegativeInt(rawUsage.totalTokens) ?? inputTokens + outputTokens;

  return {
    inputTokens,
    outputTokens,
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    totalTokens,
  };
}

function utcMonthKey(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function utcDayKey(date: Date): string {
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${utcMonthKey(date)}-${day}`;
}

function shardPathForMonth(monthKey: string): string {
  return `usage/${monthKey}.jsonl`;
}

function createEmptyBucket(): LlmUsageBucket {
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
    hasUnpricedCalls: false,
  };
}

function addEventToBucket(bucket: LlmUsageBucket, event: LlmUsageEvent): void {
  bucket.calls += 1;
  bucket.inputTokens += event.inputTokens;
  bucket.outputTokens += event.outputTokens;
  bucket.cachedInputTokens += event.cachedInputTokens ?? 0;
  bucket.totalTokens += event.totalTokens;
  if (event.estimatedCostUsd === null) {
    bucket.hasUnpricedCalls = true;
  } else {
    bucket.estimatedCostUsd += event.estimatedCostUsd;
  }
}

function parseJsonlEvents(content: string): LlmUsageEvent[] {
  const events: LlmUsageEvent[] = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }

    try {
      const raw: unknown = JSON.parse(trimmed);
      const parsed = LlmUsageEventSchema.safeParse(raw);
      if (parsed.success) {
        events.push(parsed.data);
      }
    } catch {
      // Defensively skip malformed JSONL lines.
    }
  }
  return events;
}

export class UsageTracker {
  private readonly store: VaultStore;
  private readonly pricingOverrides: Record<string, ModelPricingRate>;
  private readonly monthlyBudgetUsd: number | undefined;
  private appendQueue: Promise<void> = Promise.resolve();

  constructor(options: UsageTrackerOptions) {
    this.store = options.store;
    this.pricingOverrides = options.pricingOverrides ?? {};
    this.monthlyBudgetUsd =
      options.monthlyBudgetUsd !== undefined &&
      Number.isFinite(options.monthlyBudgetUsd) &&
      options.monthlyBudgetUsd > 0
        ? options.monthlyBudgetUsd
        : undefined;
  }

  buildEvent(input: RecordUsageInput): LlmUsageEvent {
    const tokens = normalizeTokenUsage(input.usage);
    const { estimatedCostUsd, costSource } = estimateCallCost({
      provider: input.provider,
      modelId: input.modelId,
      inputTokens: tokens.inputTokens,
      outputTokens: tokens.outputTokens,
      cachedInputTokens: tokens.cachedInputTokens,
      providerMetadata: input.providerMetadata,
      pricingOverrides: this.pricingOverrides,
    });

    const timestamp = (input.timestamp ?? new Date()).toISOString();
    const durationMs =
      Number.isFinite(input.durationMs) && input.durationMs >= 0
        ? Math.round(input.durationMs)
        : 0;

    return {
      id: crypto.randomUUID(),
      timestamp,
      role: input.role,
      operation: input.operation,
      provider: input.provider,
      modelId: input.modelId,
      inputTokens: tokens.inputTokens,
      outputTokens: tokens.outputTokens,
      ...(tokens.cachedInputTokens !== undefined
        ? { cachedInputTokens: tokens.cachedInputTokens }
        : {}),
      totalTokens: tokens.totalTokens,
      estimatedCostUsd,
      costSource,
      durationMs,
    };
  }

  appendEvent(event: LlmUsageEvent): Promise<void> {
    const task = this.appendQueue.then(() => this.appendEventDirect(event));
    // Ensure a failed write does not poison subsequent queued appends.
    this.appendQueue = task.catch(() => {});
    return task;
  }

  private async appendEventDirect(event: LlmUsageEvent): Promise<void> {
    const monthKey = event.timestamp.slice(0, 7);
    const shardPath = shardPathForMonth(monthKey);
    const existing = await this.store.read(shardPath);
    const serialized = `${JSON.stringify(event)}\n`;

    let nextContent: string;
    if (!existing) {
      nextContent = serialized;
    } else if (existing.endsWith("\n")) {
      nextContent = `${existing}${serialized}`;
    } else {
      nextContent = `${existing}\n${serialized}`;
    }

    await this.store.write(shardPath, nextContent);
  }

  async record(input: RecordUsageInput): Promise<LlmUsageEvent> {
    const event = this.buildEvent(input);
    await this.appendEvent(event);
    return event;
  }

  private async readShardEvents(shardPath: string): Promise<LlmUsageEvent[]> {
    const content = await this.store.read(shardPath);
    if (!content) {
      return [];
    }
    return parseJsonlEvents(content);
  }

  async getSummary(
    range: LlmUsageRange,
    now: Date = new Date(),
  ): Promise<LlmUsageSummary> {
    const currentMonthKey = utcMonthKey(now);
    const currentDayKey = utcDayKey(now);
    const currentMonthShard = shardPathForMonth(currentMonthKey);

    let loadedEvents: LlmUsageEvent[];
    if (range === "all") {
      const files = await this.store.list("usage");
      const shardPaths = files.filter((file) => USAGE_SHARD_PATTERN.test(file));
      const perShard = await Promise.all(
        shardPaths.map((shardPath) => this.readShardEvents(shardPath)),
      );
      loadedEvents = perShard.flat();
    } else {
      loadedEvents = await this.readShardEvents(currentMonthShard);
    }

    let monthSpendUsd = 0;
    for (const event of loadedEvents) {
      if (
        event.timestamp.slice(0, 7) === currentMonthKey &&
        event.estimatedCostUsd !== null
      ) {
        monthSpendUsd += event.estimatedCostUsd;
      }
    }

    const filteredEvents = loadedEvents.filter((event) => {
      if (range === "today") {
        return event.timestamp.slice(0, 10) === currentDayKey;
      }
      if (range === "month") {
        return event.timestamp.slice(0, 7) === currentMonthKey;
      }
      return true;
    });

    const totals = createEmptyBucket();
    const byRole: Record<string, LlmUsageBucket> = {};
    const byModel: Record<string, LlmUsageBucket> = {};
    const byOperation: Record<string, LlmUsageBucket> = {};

    for (const event of filteredEvents) {
      addEventToBucket(totals, event);

      const roleBucket = byRole[event.role] ?? createEmptyBucket();
      addEventToBucket(roleBucket, event);
      byRole[event.role] = roleBucket;

      const modelKey = `${event.provider}:${event.modelId}`;
      const modelBucket = byModel[modelKey] ?? createEmptyBucket();
      addEventToBucket(modelBucket, event);
      byModel[modelKey] = modelBucket;

      const opBucket = byOperation[event.operation] ?? createEmptyBucket();
      addEventToBucket(opBucket, event);
      byOperation[event.operation] = opBucket;
    }

    const recentEvents = [...filteredEvents]
      .sort((a, b) => {
        if (a.timestamp === b.timestamp) {
          return b.id.localeCompare(a.id);
        }
        return a.timestamp < b.timestamp ? 1 : -1;
      })
      .slice(0, RECENT_EVENTS_LIMIT);

    let budget: LlmBudgetStatus;
    if (this.monthlyBudgetUsd === undefined) {
      budget = {
        monthSpendUsd,
        status: "unset",
      };
    } else {
      const percentUsed = (monthSpendUsd / this.monthlyBudgetUsd) * 100;
      const status =
        percentUsed >= 100 ? "exceeded" : percentUsed >= 80 ? "warning" : "ok";
      budget = {
        monthlyLimitUsd: this.monthlyBudgetUsd,
        monthSpendUsd,
        percentUsed,
        status,
      };
    }

    return {
      range,
      totalCalls: totals.calls,
      inputTokens: totals.inputTokens,
      outputTokens: totals.outputTokens,
      cachedInputTokens: totals.cachedInputTokens,
      totalTokens: totals.totalTokens,
      estimatedCostUsd: totals.estimatedCostUsd,
      hasUnpricedCalls: totals.hasUnpricedCalls,
      byRole,
      byModel,
      byOperation,
      recentEvents,
      budget,
    };
  }
}

export function createUsageTracker(
  store: VaultStore,
  env: LlmEnv,
): UsageTracker {
  return new UsageTracker({
    store,
    pricingOverrides: parsePricingOverrides(env),
    monthlyBudgetUsd: parseMonthlyBudgetUsd(env),
  });
}
