import type {
  CvDocument,
  GenerationTurnSnapshot,
  TurnUsageSummary,
} from "../../shared/schemas";

export type LiveTurnPhase = "drafting" | "drafted" | "evaluating" | "evaluated";

export interface LiveTurnState {
  turnIndex: number;
  phase: LiveTurnPhase;
  mode?: "draft" | "revise";
  issueCount?: number;
  sectionCallCount?: number;
  fuzzyRuleCount?: number;
  cv?: CvDocument;
  draftUsage?: TurnUsageSummary;
  snapshot?: GenerationTurnSnapshot;
}

export type RunStatus =
  | "idle"
  | "running"
  | "passed"
  | "max_turns_reached"
  | "aborted"
  | "error";

export interface TurnTimelineProps {
  turns: LiveTurnState[];
  selectedTurnIndex: number | null;
  onSelectTurn: (turnIndex: number) => void;
  bestTurnIndex: number | null;
  runStatus: RunStatus;
  maxPages?: number;
}

export function formatTurnCost(usage: TurnUsageSummary): string {
  if (
    usage.estimatedCostUsd === null ||
    (usage.hasUnpricedCalls && usage.estimatedCostUsd === 0)
  ) {
    return "Unpriced";
  }
  const amount = usage.estimatedCostUsd;
  const formatted =
    amount > 0 && amount < 0.01 ? amount.toFixed(4) : amount.toFixed(3);
  return `~$${formatted}${usage.hasUnpricedCalls ? "+" : ""}`;
}

function SpinnerIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-3.5 w-3.5 animate-spin text-blue-600"
      viewBox="0 0 24 24"
      fill="none"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="3.5"
      />
      <path
        className="opacity-85"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
      />
    </svg>
  );
}

export function TurnTimeline({
  turns,
  selectedTurnIndex,
  onSelectTurn,
  bestTurnIndex,
  runStatus,
  maxPages,
}: TurnTimelineProps) {
  if (turns.length === 0) {
    return null;
  }

  const isRunComplete =
    runStatus === "passed" ||
    runStatus === "max_turns_reached" ||
    runStatus === "aborted";

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {turns.map((turn) => {
          const isSelected = selectedTurnIndex === turn.turnIndex;
          const isBest =
            isRunComplete &&
            bestTurnIndex !== null &&
            bestTurnIndex === turn.turnIndex;
          const snapshot = turn.snapshot;
          const isInFlight = turn.phase !== "evaluated";

          let statusLabel = "Pass";
          let statusClasses =
            "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200";
          if (snapshot) {
            if (snapshot.evaluation.autoRevisionNeeded) {
              statusLabel = "Auto-Revise";
              statusClasses = "bg-red-50 text-red-700 ring-1 ring-red-200";
            } else if (snapshot.evaluation.counts.decisionReview > 0) {
              statusLabel = "Needs Focus";
              statusClasses =
                "bg-amber-50 text-amber-800 ring-1 ring-amber-200";
            }
          }

          const pageCount = snapshot?.evaluation.pageCount ?? null;
          const pageOverflow =
            pageCount !== null &&
            maxPages !== undefined &&
            pageCount > maxPages;
          const pageLabel =
            pageCount !== null
              ? maxPages !== undefined
                ? `${pageCount}/${maxPages}p`
                : `${pageCount}p`
              : null;

          const phaseLabel =
            turn.phase === "drafting"
              ? turn.mode === "revise"
                ? "Revising…"
                : "Drafting…"
              : turn.phase === "drafted"
                ? "Drafted"
                : "Evaluating…";

          return (
            <button
              key={turn.turnIndex}
              type="button"
              onClick={() => onSelectTurn(turn.turnIndex)}
              className={`flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-all ${
                isSelected
                  ? "border-slate-900 bg-white shadow-xs ring-2 ring-slate-900/15"
                  : "border-slate-200 bg-white/80 hover:border-slate-300 hover:bg-white"
              }`}
            >
              <span className="font-semibold text-slate-900">
                Turn {turn.turnIndex}
              </span>

              {isInFlight ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2 py-0.5 font-medium text-blue-700 ring-1 ring-blue-200">
                  <SpinnerIcon />
                  {phaseLabel}
                </span>
              ) : (
                snapshot && (
                  <>
                    <span
                      className={`rounded-full px-2 py-0.5 font-medium ${statusClasses}`}
                    >
                      {statusLabel}
                    </span>

                    {pageLabel && (
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-medium ${
                          pageOverflow
                            ? "bg-red-50 text-red-700 ring-1 ring-red-200"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {pageLabel}
                      </span>
                    )}

                    <span className="font-mono text-[11px] text-slate-500">
                      {formatTurnCost(snapshot.usage)}
                    </span>
                  </>
                )
              )}

              {isBest && (
                <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[11px] font-semibold text-white">
                  Best
                </span>
              )}
            </button>
          );
        })}
      </div>

      {runStatus === "max_turns_reached" && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">
          <span className="font-semibold">Max turns reached.</span>{" "}
          {bestTurnIndex !== null && bestTurnIndex > 0 ? (
            <>
              Turn {bestTurnIndex} was automatically selected as the best turn
              (ranked by fewest deterministic failures, fewest auto-revise
              violations, fewest human-focus items, and highest average pass
              score).
            </>
          ) : (
            <>No completed turn was available to select.</>
          )}
        </div>
      )}

      {runStatus === "aborted" && (
        <div className="rounded-lg border border-slate-300 bg-slate-100 px-3.5 py-2 text-xs text-slate-800">
          <span className="font-semibold">Run stopped.</span>{" "}
          {bestTurnIndex !== null && bestTurnIndex > 0 ? (
            <>
              Generation was stopped early; Turn {bestTurnIndex} was selected as
              the best completed turn.
            </>
          ) : (
            <>Generation was stopped before any turn finished evaluating.</>
          )}
        </div>
      )}
    </div>
  );
}
