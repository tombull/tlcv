import type { VaultSummary } from "../../core/vault/repository";
import type { LlmUsageSummary } from "../../shared/schemas";

export interface NavBarProps {
  pathname: string;
  onNavigate: (to: string) => void;
  dataDir: string | null;
  vaultSummary: VaultSummary | null;
  monthUsage: LlmUsageSummary | null;
  onOpenUsage: () => void;
}

function formatDataDirLabel(dataDir: string): string {
  const normalized = dataDir.replaceAll("\\", "/").replace(/\/+$/, "");
  const parts = normalized.split("/");
  return parts[parts.length - 1] || dataDir;
}

function formatUsd(amount: number): string {
  if (amount > 0 && amount < 0.01) {
    return `$${amount.toFixed(4)}`;
  }
  return `$${amount.toFixed(2)}`;
}

const NAV_ITEMS = [
  {
    label: "Vault",
    to: "/vault",
    match: (p: string) => p === "/" || p.startsWith("/vault"),
  },
  {
    label: "Brain-Dump",
    to: "/intake/brain-dump",
    match: (p: string) => p.startsWith("/intake/brain-dump"),
  },
  {
    label: "Interviewer",
    to: "/intake/interviewer",
    match: (p: string) => p.startsWith("/intake/interviewer"),
  },
  {
    label: "Rulesets",
    to: "/rulesets",
    match: (p: string) => p.startsWith("/rulesets"),
  },
  {
    label: "Generate",
    to: "/generate",
    match: (p: string) => p.startsWith("/generate"),
  },
  {
    label: "Preview",
    to: "/preview",
    match: (p: string) => p.startsWith("/preview"),
  },
] as const;

export function NavBar({
  pathname,
  onNavigate,
  dataDir,
  vaultSummary,
  monthUsage,
  onOpenUsage,
}: NavBarProps) {
  const needsRefinementCount = vaultSummary?.needsRefinementCount ?? 0;
  const warnings = vaultSummary?.warnings ?? [];
  const careerWarningsCount = warnings.filter((w) =>
    w.path.startsWith("career/"),
  ).length;
  const rulesetWarningsCount = warnings.filter((w) =>
    w.path.startsWith("rulesets/"),
  ).length;
  const vaultBadgeCount = needsRefinementCount + careerWarningsCount;

  const budgetStatus = monthUsage?.budget.status ?? "unset";
  const monthSpendUsd =
    monthUsage?.budget.monthSpendUsd ?? monthUsage?.estimatedCostUsd ?? 0;

  let spendPillClasses =
    "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100";
  let spendDotClasses = "bg-emerald-500";
  if (budgetStatus === "warning") {
    spendPillClasses =
      "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100";
    spendDotClasses = "bg-amber-500";
  } else if (budgetStatus === "exceeded") {
    spendPillClasses = "border-red-300 bg-red-50 text-red-900 hover:bg-red-100";
    spendDotClasses = "bg-red-500";
  } else if (monthUsage?.hasUnpricedCalls) {
    spendDotClasses = "bg-slate-400";
  }

  return (
    <header className="shrink-0 border-b border-slate-200 bg-white px-4 py-2.5 shadow-2xs">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate("/vault")}
              className="cursor-pointer text-lg font-bold tracking-tight text-slate-900 hover:text-slate-700"
            >
              tl;cv
            </button>
            {dataDir && (
              <span
                title={dataDir}
                className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-xs text-slate-600 ring-1 ring-slate-200"
              >
                {formatDataDirLabel(dataDir)}
              </span>
            )}
          </div>

          <nav
            aria-label="Primary"
            className="flex flex-wrap items-center gap-1"
          >
            {NAV_ITEMS.map((item) => {
              const active = item.match(pathname);
              const showVaultBadge =
                item.to === "/vault" && vaultBadgeCount > 0;
              const showRulesetsBadge =
                item.to === "/rulesets" && rulesetWarningsCount > 0;
              return (
                <button
                  key={item.to}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => onNavigate(item.to)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    active
                      ? "bg-slate-900 text-white shadow-2xs"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  <span>{item.label}</span>
                  {showVaultBadge && (
                    <span
                      title={`${needsRefinementCount} needing refinement, ${careerWarningsCount} career warnings`}
                      className={`inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none ${
                        active
                          ? "bg-amber-400 text-slate-950"
                          : "bg-amber-100 text-amber-800 ring-1 ring-amber-300"
                      }`}
                    >
                      {vaultBadgeCount}
                    </span>
                  )}
                  {showRulesetsBadge && (
                    <span
                      title={`${rulesetWarningsCount} malformed ruleset file${rulesetWarningsCount === 1 ? "" : "s"}`}
                      className={`inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none ${
                        active
                          ? "bg-amber-400 text-slate-950"
                          : "bg-amber-100 text-amber-800 ring-1 ring-amber-300"
                      }`}
                    >
                      {rulesetWarningsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <button
          type="button"
          onClick={onOpenUsage}
          title="Inspect LLM token usage and estimated spend"
          className={`inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${spendPillClasses}`}
        >
          <span
            className={`inline-block h-2 w-2 rounded-full ${spendDotClasses}`}
          />
          <span>
            Month: <span className="font-mono">{formatUsd(monthSpendUsd)}</span>
            {monthUsage?.budget.monthlyLimitUsd !== undefined && (
              <span className="ml-1 opacity-75">
                / {formatUsd(monthUsage.budget.monthlyLimitUsd)}
              </span>
            )}
          </span>
        </button>
      </div>
    </header>
  );
}
