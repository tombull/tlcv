import { useEffect, useMemo, useState } from "react";
import type {
  DecisionFinding,
  GenerationTurnSnapshot,
  TurnUsageSummary,
} from "../../shared/schemas";
import { formatTurnCost, type RunStatus } from "./TurnTimeline";

export interface EvaluationPanelProps {
  turn: GenerationTurnSnapshot;
  runStatus: RunStatus;
  isBestTurn: boolean;
  maxPages?: number;
  totalUsage?: TurnUsageSummary | null;
}

interface GroupedFindings {
  sectionLabel: string;
  findings: DecisionFinding[];
}

function groupFindingsBySection(
  findings: DecisionFinding[],
): GroupedFindings[] {
  const map = new Map<string, DecisionFinding[]>();
  for (const finding of findings) {
    const label = finding.sectionRef.label;
    const existing = map.get(label);
    if (existing) {
      existing.push(finding);
    } else {
      map.set(label, [finding]);
    }
  }
  return Array.from(map.entries()).map(([sectionLabel, group]) => ({
    sectionLabel,
    findings: group,
  }));
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function formatTokens(tokens: number): string {
  return tokens.toLocaleString("en-US");
}

function FindingCard({ finding }: { finding: DecisionFinding }) {
  const passPct = Math.max(
    0,
    Math.min(100, Math.round(finding.passScore * 100)),
  );
  const autoRevisePct = Math.max(
    0,
    Math.min(100, Math.round(finding.autoReviseThreshold * 100)),
  );
  const passThresholdPct = Math.max(
    0,
    Math.min(100, Math.round(finding.passThreshold * 100)),
  );

  const barColor =
    finding.band === "pass"
      ? "bg-emerald-500"
      : finding.band === "review"
        ? "bg-amber-500"
        : "bg-red-500";

  const scoreTextColor =
    finding.band === "pass"
      ? "text-emerald-700"
      : finding.band === "review"
        ? "text-amber-800"
        : "text-red-700";

  return (
    <div className="rounded-md border border-slate-200/90 bg-white p-3 text-xs shadow-2xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="font-medium text-slate-900">{finding.question}</p>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
            {finding.category === "fidelity" ? "fidelity" : "fuzzy"}:{" "}
            {finding.ruleId}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
              finding.polarity === "positive"
                ? "bg-sky-50 text-sky-700 ring-1 ring-sky-200"
                : "bg-purple-50 text-purple-700 ring-1 ring-purple-200"
            }`}
            title={
              finding.polarity === "positive"
                ? "Positive polarity: higher noul = pass"
                : "Negative polarity: lower noul = pass (passScore = 1 - noul)"
            }
          >
            {finding.polarity}
          </span>
        </div>
      </div>

      <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
        {finding.description}
      </p>

      {/* Calibrated passScore visual progress bar with threshold tick markers */}
      <div className="mt-2.5">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className={`font-semibold ${scoreTextColor}`}>
            Pass score: {formatPercent(finding.passScore)}
          </span>
          <span className="font-mono text-[10px] text-slate-500">
            raw noul: {finding.rawNoul.toFixed(2)} · thresholds: {autoRevisePct}
            % / {passThresholdPct}%
          </span>
        </div>
        <div className="relative h-2.5 w-full rounded-full bg-slate-100 ring-1 ring-slate-200/80">
          <div
            className={`h-full rounded-full transition-all ${barColor}`}
            style={{ width: `${passPct}%` }}
          />
          <div
            className="pointer-events-none absolute -top-0.5 -bottom-0.5 w-0.5 bg-red-600/85"
            style={{ left: `${autoRevisePct}%` }}
            title={`Auto-revise threshold (${autoRevisePct}%)`}
          />
          <div
            className="pointer-events-none absolute -top-0.5 -bottom-0.5 w-0.5 bg-emerald-600/85"
            style={{ left: `${passThresholdPct}%` }}
            title={`Pass threshold (${passThresholdPct}%)`}
          />
        </div>
      </div>

      {finding.evaluatorKind === "judge-fallback" && finding.rationale && (
        <div className="mt-2 rounded bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700 ring-1 ring-slate-200/70">
          <span className="font-medium text-slate-600">Judge rationale: </span>
          {finding.rationale}
        </div>
      )}

      {finding.sourcePaths.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <span className="text-[10px] font-medium text-slate-500">
            Sources:
          </span>
          {finding.sourcePaths.map((srcPath) => (
            <span
              key={srcPath}
              className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 ring-1 ring-slate-200/80"
            >
              {srcPath}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function EvaluationPanel({
  turn,
  runStatus,
  isBestTurn,
  maxPages,
  totalUsage,
}: EvaluationPanelProps) {
  const { evaluation } = turn;
  const { counts, deterministicChecks, decisionFindings, pageCount } =
    evaluation;

  const reviewFindings = useMemo(
    () => decisionFindings.filter((f) => f.band === "review"),
    [decisionFindings],
  );
  const failFindings = useMemo(
    () => decisionFindings.filter((f) => f.band === "fail"),
    [decisionFindings],
  );
  const passFindings = useMemo(
    () => decisionFindings.filter((f) => f.band === "pass"),
    [decisionFindings],
  );

  const groupedReview = useMemo(
    () => groupFindingsBySection(reviewFindings),
    [reviewFindings],
  );
  const groupedFail = useMemo(
    () => groupFindingsBySection(failFindings),
    [failFindings],
  );
  const groupedPass = useMemo(
    () => groupFindingsBySection(passFindings),
    [passFindings],
  );

  const [reviewExpanded, setReviewExpanded] = useState(true);
  const [failExpanded, setFailExpanded] = useState(
    failFindings.length > 0 || turn.revisedFromIssues.length > 0,
  );
  const [passExpanded, setPassExpanded] = useState(false);

  // Sync fail card expansion when switching turns
  useEffect(() => {
    setFailExpanded(
      failFindings.length > 0 || turn.revisedFromIssues.length > 0,
    );
  }, [failFindings.length, turn.revisedFromIssues.length]);

  const effectiveUsage = totalUsage ?? turn.usage;
  const pageOverflow = maxPages !== undefined && pageCount > maxPages;

  let turnStatusBadge: { label: string; classes: string };
  if (evaluation.autoRevisionNeeded) {
    turnStatusBadge = {
      label: "Auto-Revise Needed",
      classes: "bg-red-50 text-red-700 ring-1 ring-red-200",
    };
  } else if (counts.decisionReview > 0) {
    turnStatusBadge = {
      label: "Passed · Needs Focus",
      classes: "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
    };
  } else {
    turnStatusBadge = {
      label: "Passed",
      classes: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
    };
  }

  return (
    <div className="space-y-3">
      {/* 1. Run Summary Bar */}
      <section className="rounded-lg border border-slate-200 bg-white p-3.5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Turn {turn.turnIndex} Evaluation
            </h3>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${turnStatusBadge.classes}`}
            >
              {turnStatusBadge.label}
            </span>
            {isBestTurn && (
              <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[11px] font-semibold text-white">
                Best Turn
              </span>
            )}
            {runStatus === "running" && (
              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 ring-1 ring-blue-200">
                Run in progress
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`rounded-md px-2 py-0.5 font-mono font-medium ${
                pageOverflow
                  ? "bg-red-50 text-red-700 ring-1 ring-red-200"
                  : "bg-slate-100 text-slate-700"
              }`}
            >
              {maxPages !== undefined
                ? `${pageCount} / ${maxPages} ${pageCount === 1 ? "page" : "pages"}`
                : `${pageCount} ${pageCount === 1 ? "page" : "pages"}`}
            </span>
            <span
              className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700"
              title={`Total run tokens: ${formatTokens(effectiveUsage.inputTokens)} in / ${formatTokens(effectiveUsage.outputTokens)} out`}
            >
              {formatTokens(effectiveUsage.totalTokens)} tok ·{" "}
              {formatTurnCost(effectiveUsage)}
            </span>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div
            className={`rounded-md border px-2.5 py-1.5 ${
              counts.deterministicFailed > 0
                ? "border-red-200 bg-red-50/70"
                : "border-slate-200 bg-slate-50"
            }`}
          >
            <div className="text-[10px] font-medium tracking-wide text-slate-500 uppercase">
              Det. Failed
            </div>
            <div
              className={`text-base font-bold ${
                counts.deterministicFailed > 0
                  ? "text-red-700"
                  : "text-slate-900"
              }`}
            >
              {counts.deterministicFailed}
            </div>
          </div>

          <div
            className={`rounded-md border px-2.5 py-1.5 ${
              counts.decisionFailed > 0
                ? "border-red-200 bg-red-50/70"
                : "border-slate-200 bg-slate-50"
            }`}
          >
            <div className="text-[10px] font-medium tracking-wide text-slate-500 uppercase">
              Auto-Revise
            </div>
            <div
              className={`text-base font-bold ${
                counts.decisionFailed > 0 ? "text-red-700" : "text-slate-900"
              }`}
            >
              {counts.decisionFailed}
            </div>
          </div>

          <div
            className={`rounded-md border px-2.5 py-1.5 ${
              counts.decisionReview > 0
                ? "border-amber-200 bg-amber-50/80"
                : "border-slate-200 bg-slate-50"
            }`}
          >
            <div className="text-[10px] font-medium tracking-wide text-amber-800 uppercase">
              Human Focus
            </div>
            <div
              className={`text-base font-bold ${
                counts.decisionReview > 0 ? "text-amber-800" : "text-slate-900"
              }`}
            >
              {counts.decisionReview}
            </div>
          </div>

          <div className="rounded-md border border-emerald-200/80 bg-emerald-50/50 px-2.5 py-1.5">
            <div className="text-[10px] font-medium tracking-wide text-emerald-800 uppercase">
              Passed
            </div>
            <div className="text-base font-bold text-emerald-700">
              {counts.decisionPassed}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Deterministic Checks Card */}
      <section className="rounded-lg border border-slate-200 bg-white p-3.5 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold tracking-wide text-slate-700 uppercase">
            Deterministic Checks
          </h4>
          <span className="text-[11px] text-slate-500">
            {deterministicChecks.filter((c) => c.passed).length}/
            {deterministicChecks.length} passed
          </span>
        </div>

        <div className="mt-2.5 space-y-2">
          {deterministicChecks.map((check) => (
            <div
              key={check.id}
              className={`rounded-md border px-3 py-2 text-xs ${
                check.passed
                  ? "border-slate-200 bg-slate-50/60"
                  : "border-red-200 bg-red-50/60"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      check.passed
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-red-100 text-red-800"
                    }`}
                  >
                    {check.passed ? "Pass" : "Fail"}
                  </span>
                  <span className="font-medium text-slate-900">
                    {check.label}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {check.id}
                  </span>
                </div>
                <span
                  className={`text-[11px] ${
                    check.passed ? "text-slate-600" : "font-medium text-red-800"
                  }`}
                >
                  {check.message}
                </span>
              </div>

              {!check.passed && check.details.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-[11px] text-red-800">
                  {check.details.map((detail) => (
                    <li key={`${check.id}-${detail}`}>{detail}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* 3. Areas Needing Human Focus (review band — amber highlighted, expanded by default) */}
      <section className="rounded-lg border border-amber-300 bg-amber-50/60 shadow-2xs">
        <button
          type="button"
          onClick={() => setReviewExpanded((prev) => !prev)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left"
        >
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold tracking-wide text-amber-950 uppercase">
              Areas Needing Human Focus
            </span>
            <span className="rounded-full bg-amber-200/80 px-2 py-0.5 text-[11px] font-semibold text-amber-950">
              {reviewFindings.length}
            </span>
          </div>
          <span className="text-xs text-amber-800">
            {reviewExpanded ? "Hide" : "Show"}
          </span>
        </button>

        {reviewExpanded && (
          <div className="space-y-3 border-t border-amber-200/80 px-3.5 py-3">
            {groupedReview.length === 0 ? (
              <p className="text-xs text-amber-900/80">
                No borderline findings in the human-focus band for this turn.
              </p>
            ) : (
              groupedReview.map((group) => (
                <div key={group.sectionLabel} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-950 ring-1 ring-amber-300/80">
                      {group.sectionLabel}
                    </span>
                    <span className="text-[11px] text-amber-800">
                      {group.findings.length}{" "}
                      {group.findings.length === 1 ? "item" : "items"}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {group.findings.map((finding) => (
                      <FindingCard key={finding.id} finding={finding} />
                    ))}
                  </div>
                </div>
              ))
            )}

            <p className="border-t border-amber-200/80 pt-2 text-[11px] text-amber-900/80">
              These items intentionally did not trigger auto-revision and will
              become selectively actionable in Phase 4 CV Studio.
            </p>
          </div>
        )}
      </section>

      {/* 4. Auto-Revise Violations (fail band — red card, expanded when non-empty) */}
      <section
        className={`rounded-lg border shadow-2xs ${
          failFindings.length > 0
            ? "border-red-300 bg-red-50/60"
            : "border-slate-200 bg-white"
        }`}
      >
        <button
          type="button"
          onClick={() => setFailExpanded((prev) => !prev)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left"
        >
          <div className="flex items-center gap-2">
            <span
              className={`text-xs font-semibold tracking-wide uppercase ${
                failFindings.length > 0 ? "text-red-950" : "text-slate-700"
              }`}
            >
              Auto-Revise Violations
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                failFindings.length > 0
                  ? "bg-red-200/80 text-red-950"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              {failFindings.length}
            </span>
          </div>
          <span
            className={`text-xs ${
              failFindings.length > 0 ? "text-red-800" : "text-slate-500"
            }`}
          >
            {failExpanded ? "Hide" : "Show"}
          </span>
        </button>

        {failExpanded && (
          <div
            className={`space-y-3 border-t px-3.5 py-3 ${
              failFindings.length > 0
                ? "border-red-200/80"
                : "border-slate-200/80"
            }`}
          >
            {groupedFail.length === 0 ? (
              <p className="text-xs text-slate-600">
                No high-confidence Decision Model violations on this turn.
              </p>
            ) : (
              groupedFail.map((group) => (
                <div key={group.sectionLabel} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-950 ring-1 ring-red-300/80">
                      {group.sectionLabel}
                    </span>
                    <span className="text-[11px] text-red-800">
                      {group.findings.length}{" "}
                      {group.findings.length === 1 ? "violation" : "violations"}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {group.findings.map((finding) => (
                      <FindingCard key={finding.id} finding={finding} />
                    ))}
                  </div>
                </div>
              ))
            )}

            {turn.revisedFromIssues.length > 0 && (
              <div className="rounded-md border border-slate-200 bg-white p-3 text-xs">
                <div className="font-semibold text-slate-800">
                  Revised in Turn {turn.turnIndex} from prior issues (
                  {turn.revisedFromIssues.length})
                </div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px] text-slate-600">
                  {turn.revisedFromIssues.map((issue) => (
                    <li key={`revised-${turn.turnIndex}-${issue}`}>{issue}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 5. Passing Checks (pass band — collapsed by default with count badge) */}
      <section className="rounded-lg border border-slate-200 bg-white shadow-2xs">
        <button
          type="button"
          onClick={() => setPassExpanded((prev) => !prev)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left"
        >
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold tracking-wide text-slate-700 uppercase">
              Passing Checks
            </span>
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
              {passFindings.length}
            </span>
          </div>
          <span className="text-xs text-slate-500">
            {passExpanded ? "Hide" : "Inspect"}
          </span>
        </button>

        {passExpanded && (
          <div className="space-y-3 border-t border-slate-200 px-3.5 py-3">
            {groupedPass.length === 0 ? (
              <p className="text-xs text-slate-500">
                No passing decision checks recorded on this turn.
              </p>
            ) : (
              groupedPass.map((group) => (
                <div key={group.sectionLabel} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-900 ring-1 ring-emerald-200">
                      {group.sectionLabel}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {group.findings.length}{" "}
                      {group.findings.length === 1 ? "check" : "checks"}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {group.findings.map((finding) => (
                      <FindingCard key={finding.id} finding={finding} />
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </section>
    </div>
  );
}
