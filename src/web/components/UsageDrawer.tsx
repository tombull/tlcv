import { useEffect, useState } from "react";
import type {
  LlmUsageBucket,
  LlmUsageRange,
  LlmUsageSummary,
} from "../../shared/schemas";
import { fetchLlmUsage } from "../lib/api";

export interface UsageDrawerProps {
  open: boolean;
  onClose: () => void;
  refreshKey?: number;
}

const RANGE_TABS: ReadonlyArray<{ id: LlmUsageRange; label: string }> = [
  { id: "today", label: "Today" },
  { id: "month", label: "This Month" },
  { id: "all", label: "All Time" },
];

function formatNumber(n: number): string {
  return n.toLocaleString();
}

function formatUsd(amount: number | null): string {
  if (amount === null) {
    return "Unpriced";
  }
  if (amount > 0 && amount < 0.01) {
    return `$${amount.toFixed(4)}`;
  }
  return `$${amount.toFixed(2)}`;
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDuration(ms: number): string {
  if (ms < 1000) {
    return `${ms}ms`;
  }
  return `${(ms / 1000).toFixed(1)}s`;
}

function BreakdownTable({
  title,
  entries,
}: {
  title: string;
  entries: ReadonlyArray<[string, LlmUsageBucket]>;
}) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
        {title}
      </h3>
      {entries.length === 0 ? (
        <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
          No recorded calls in this range.
        </p>
      ) : (
        <div className="overflow-hidden rounded-md border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-2 py-2 text-right font-medium">Calls</th>
                <th className="px-2 py-2 text-right font-medium">Tokens</th>
                <th className="px-3 py-2 text-right font-medium">Est. Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {entries.map(([key, bucket]) => (
                <tr key={key}>
                  <td className="max-w-[200px] truncate px-3 py-2 font-mono text-slate-800">
                    {key}
                  </td>
                  <td className="px-2 py-2 text-right text-slate-600">
                    {formatNumber(bucket.calls)}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-slate-600">
                    {formatNumber(bucket.totalTokens)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-slate-800">
                    {formatUsd(bucket.estimatedCostUsd)}
                    {bucket.hasUnpricedCalls ? "+" : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function UsageDrawer({
  open,
  onClose,
  refreshKey = 0,
}: UsageDrawerProps) {
  const [range, setRange] = useState<LlmUsageRange>("month");
  const [summary, setSummary] = useState<LlmUsageSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || refreshKey < 0) {
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const data = await fetchLlmUsage(range, controller.signal);
        setSummary(data);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setError(
          err instanceof Error ? err.message : "Failed to load LLM usage",
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    })();

    return () => controller.abort();
  }, [open, range, refreshKey]);

  if (!open) {
    return null;
  }

  const budget = summary?.budget;
  const budgetPct = Math.min(100, Math.round(budget?.percentUsed ?? 0));

  let budgetBarClass = "bg-emerald-500";
  let budgetBadgeClass = "bg-emerald-50 text-emerald-700 ring-emerald-200";
  if (budget?.status === "warning") {
    budgetBarClass = "bg-amber-500";
    budgetBadgeClass = "bg-amber-50 text-amber-800 ring-amber-200";
  } else if (budget?.status === "exceeded") {
    budgetBarClass = "bg-red-500";
    budgetBadgeClass = "bg-red-50 text-red-800 ring-red-200";
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="LLM Token Usage and Spend"
    >
      <button
        type="button"
        aria-label="Close usage drawer"
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-slate-900/30 backdrop-blur-[1px]"
      />

      <div className="relative z-10 flex h-full w-full max-w-2xl flex-col bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              LLM Usage &amp; Spend
            </h2>
            <p className="text-xs text-slate-500">
              Local token counts and estimated costs recorded in your vault
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
          >
            Close
          </button>
        </div>

        <div className="border-b border-slate-200 bg-slate-50 px-5 py-2.5">
          <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
            {RANGE_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRange(tab.id)}
                className={`cursor-pointer rounded px-3 py-1 text-xs font-medium transition-colors ${
                  range === tab.id
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {loading && !summary ? (
            <p className="text-sm text-slate-500">Loading usage summary...</p>
          ) : error ? (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          ) : summary ? (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-medium text-slate-500">
                    Total Calls
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                    {formatNumber(summary.totalCalls)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-medium text-slate-500">
                    Total Tokens
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                    {formatNumber(summary.totalTokens)}
                  </div>
                </div>
                <div className="col-span-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:col-span-1">
                  <div className="text-[11px] font-medium text-slate-500">
                    Estimated Spend
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                    {formatUsd(summary.estimatedCostUsd)}
                    {summary.hasUnpricedCalls ? "+" : ""}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs">
                <div>
                  <span className="text-slate-500">Input: </span>
                  <span className="font-mono font-medium text-slate-800">
                    {formatNumber(summary.inputTokens)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Cached: </span>
                  <span className="font-mono font-medium text-slate-800">
                    {formatNumber(summary.cachedInputTokens)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Output: </span>
                  <span className="font-mono font-medium text-slate-800">
                    {formatNumber(summary.outputTokens)}
                  </span>
                </div>
              </div>

              {budget?.monthlyLimitUsd !== undefined && (
                <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700">
                      Monthly Soft Budget
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-slate-700">
                        {formatUsd(budget.monthSpendUsd)} /{" "}
                        {formatUsd(budget.monthlyLimitUsd)}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ring-1 ${budgetBadgeClass}`}
                      >
                        {budget.status}
                      </span>
                    </div>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full transition-all ${budgetBarClass}`}
                      style={{ width: `${budgetPct}%` }}
                    />
                  </div>
                </div>
              )}

              {summary.hasUnpricedCalls && (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  <strong className="font-semibold">
                    Unpriced model calls detected:
                  </strong>{" "}
                  One or more calls used a model without built-in pricing. Token
                  counts are still tracked; set{" "}
                  <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">
                    LLM_PRICING_OVERRIDES_JSON
                  </code>{" "}
                  in <code className="font-mono">.env</code> to estimate their
                  USD cost.
                </div>
              )}

              <BreakdownTable
                title="By Role"
                entries={Object.entries(summary.byRole)}
              />

              <BreakdownTable
                title="By Model"
                entries={Object.entries(summary.byModel)}
              />

              <section className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  Recent Calls
                </h3>
                {summary.recentEvents.length === 0 ? (
                  <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                    No recent LLM calls recorded.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-2.5 py-2 font-medium">Time</th>
                          <th className="px-2 py-2 font-medium">Role</th>
                          <th className="px-2 py-2 font-medium">Operation</th>
                          <th className="px-2 py-2 font-medium">Model</th>
                          <th className="px-2 py-2 text-right font-medium">
                            Tokens
                          </th>
                          <th className="px-2 py-2 text-right font-medium">
                            Cost
                          </th>
                          <th className="px-2.5 py-2 text-right font-medium">
                            Duration
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {summary.recentEvents.map((ev) => (
                          <tr key={ev.id}>
                            <td className="whitespace-nowrap px-2.5 py-2 text-slate-500">
                              {formatTimestamp(ev.timestamp)}
                            </td>
                            <td className="whitespace-nowrap px-2 py-2 font-medium text-slate-700">
                              {ev.role}
                            </td>
                            <td className="whitespace-nowrap px-2 py-2 font-mono text-slate-700">
                              {ev.operation}
                            </td>
                            <td className="max-w-[140px] truncate px-2 py-2 font-mono text-slate-600">
                              {ev.modelId}
                            </td>
                            <td className="whitespace-nowrap px-2 py-2 text-right font-mono text-slate-600">
                              {formatNumber(ev.totalTokens)}
                            </td>
                            <td className="whitespace-nowrap px-2 py-2 text-right font-mono text-slate-800">
                              {formatUsd(ev.estimatedCostUsd)}
                              <span className="ml-1 text-[10px] text-slate-400">
                                ({ev.costSource})
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-2.5 py-2 text-right font-mono text-slate-500">
                              {formatDuration(ev.durationMs)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
