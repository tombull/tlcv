import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { LlmStatus } from "../../core/llm/types";
import { listTemplates } from "../../core/templates";
import { renderCvToHtml } from "../../core/templates/render";
import type {
  EvaluatorKind,
  GenerateSseEvent,
  RulesetRecord,
  TurnUsageSummary,
} from "../../shared/schemas";
import { EvaluationPanel } from "../components/EvaluationPanel";
import { LlmStatusBanner } from "../components/LlmStatusBanner";
import {
  type LiveTurnState,
  type RunStatus,
  TurnTimeline,
} from "../components/TurnTimeline";
import { ApiError, fetchRulesets, streamGenerateCv } from "../lib/api";

export interface GeneratePageProps {
  llmStatus: LlmStatus | null;
  onNavigate: (to: string) => void;
  onUsageRecorded: () => void;
}

interface ActiveRunMeta {
  runId: string;
  rulesetId: string;
  templateId: string;
  maxTurns: number;
  draftModel: string;
  evaluatorMode: EvaluatorKind;
  evaluatorModel: string;
}

function accumulateTurnUsage(turns: LiveTurnState[]): TurnUsageSummary | null {
  const evaluated = turns.filter((t) => t.snapshot);
  if (evaluated.length === 0) {
    return null;
  }
  let calls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let durationMs = 0;
  let hasUnpricedCalls = false;
  let pricedCost = 0;
  let hasAnyPriced = false;

  for (const turn of evaluated) {
    const u = turn.snapshot?.usage;
    if (!u) {
      continue;
    }
    calls += u.calls;
    inputTokens += u.inputTokens;
    outputTokens += u.outputTokens;
    totalTokens += u.totalTokens;
    durationMs += u.durationMs;
    if (u.hasUnpricedCalls) {
      hasUnpricedCalls = true;
    }
    if (u.estimatedCostUsd !== null) {
      pricedCost += u.estimatedCostUsd;
      hasAnyPriced = true;
    }
  }

  return {
    calls,
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd: hasAnyPriced ? pricedCost : null,
    hasUnpricedCalls,
    durationMs,
  };
}

export function GeneratePage({
  llmStatus,
  onNavigate,
  onUsageRecorded,
}: GeneratePageProps) {
  const templates = useMemo(() => listTemplates(), []);
  const defaultTemplateId = templates[0]?.id ?? "generic";

  const rulesetSelectId = useId();
  const requestTextareaId = useId();
  const adHocTextareaId = useId();
  const templateOverrideId = useId();
  const maxTurnsOverrideId = useId();

  // Ruleset list
  const [rulesets, setRulesets] = useState<RulesetRecord[]>([]);
  const [loadingRulesets, setLoadingRulesets] = useState(true);
  const [rulesetsError, setRulesetsError] = useState<string | null>(null);

  // Composer form state
  const [selectedRulesetId, setSelectedRulesetId] = useState("");
  const [requestText, setRequestText] = useState("");
  const [adHocDirectives, setAdHocDirectives] = useState("");
  const [showAdHoc, setShowAdHoc] = useState(false);
  const [showOverrides, setShowOverrides] = useState(false);
  const [templateOverride, setTemplateOverride] = useState("");
  const [maxTurnsOverride, setMaxTurnsOverride] = useState("");

  // Generation run state
  const [runStatus, setRunStatus] = useState<RunStatus>("idle");
  const [runMeta, setRunMeta] = useState<ActiveRunMeta | null>(null);
  const [turns, setTurns] = useState<LiveTurnState[]>([]);
  const [selectedTurnIndex, setSelectedTurnIndex] = useState<number | null>(
    null,
  );
  const [bestTurnIndex, setBestTurnIndex] = useState<number | null>(null);
  const [totalUsage, setTotalUsage] = useState<TurnUsageSummary | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  // Live preview & PDF download state
  const [previewTemplateId, setPreviewTemplateId] = useState(defaultTemplateId);
  const [showSchema, setShowSchema] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfPageCount, setPdfPageCount] = useState<number | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const userPinnedTurnRef = useRef(false);

  // Load rulesets on mount
  useEffect(() => {
    const controller = new AbortController();

    async function loadRulesets() {
      setLoadingRulesets(true);
      setRulesetsError(null);
      try {
        const res = await fetchRulesets(controller.signal);
        setRulesets(res.rulesets);
        if (res.rulesets.length > 0) {
          const first = res.rulesets[0];
          if (first) {
            setSelectedRulesetId((prev) => prev || first.id);
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setRulesetsError(
          err instanceof Error ? err.message : "Failed to load rulesets",
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoadingRulesets(false);
        }
      }
    }

    void loadRulesets();
    return () => controller.abort();
  }, []);

  // Clean up any active SSE stream on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  const selectedRuleset = useMemo(
    () => rulesets.find((r) => r.id === selectedRulesetId) ?? null,
    [rulesets, selectedRulesetId],
  );

  // Ruleset used for the currently displayed run (falls back to selected ruleset)
  const activeRunRuleset = useMemo(() => {
    if (runMeta) {
      return (
        rulesets.find((r) => r.id === runMeta.rulesetId) ?? selectedRuleset
      );
    }
    return selectedRuleset;
  }, [runMeta, rulesets, selectedRuleset]);

  const isDraftUnconfigured = llmStatus?.roles.draft.configured === false;
  const isEvaluatorUnconfigured = llmStatus?.evaluator?.mode === "unconfigured";
  const isUnconfigured = isDraftUnconfigured || isEvaluatorUnconfigured;
  const isRunning = runStatus === "running";

  const canGenerate =
    !isRunning &&
    !isUnconfigured &&
    selectedRulesetId.length > 0 &&
    requestText.trim().length > 0;

  const handleSelectTurn = useCallback((turnIndex: number) => {
    userPinnedTurnRef.current = true;
    setSelectedTurnIndex(turnIndex);
    setPdfPageCount(null);
    setPdfError(null);
  }, []);

  const handleSseEvent = useCallback(
    (event: GenerateSseEvent) => {
      switch (event.type) {
        case "run:start": {
          setRunMeta({
            runId: event.runId,
            rulesetId: event.rulesetId,
            templateId: event.templateId,
            maxTurns: event.maxTurns,
            draftModel: event.draftModel,
            evaluatorMode: event.evaluatorMode,
            evaluatorModel: event.evaluatorModel,
          });
          setPreviewTemplateId(event.templateId);
          break;
        }
        case "turn:drafting": {
          setTurns((prev) => {
            const exists = prev.some((t) => t.turnIndex === event.turnIndex);
            if (exists) {
              return prev.map((t) =>
                t.turnIndex === event.turnIndex
                  ? {
                      ...t,
                      phase: "drafting",
                      mode: event.mode,
                      issueCount: event.issueCount,
                    }
                  : t,
              );
            }
            return [
              ...prev,
              {
                turnIndex: event.turnIndex,
                phase: "drafting",
                mode: event.mode,
                issueCount: event.issueCount,
              },
            ];
          });
          if (!userPinnedTurnRef.current) {
            setSelectedTurnIndex(event.turnIndex);
          }
          break;
        }
        case "turn:drafted": {
          setTurns((prev) =>
            prev.map((t) =>
              t.turnIndex === event.turnIndex
                ? {
                    ...t,
                    phase: "drafted",
                    cv: event.cv,
                    draftUsage: event.draftUsage,
                  }
                : t,
            ),
          );
          if (!userPinnedTurnRef.current) {
            setSelectedTurnIndex(event.turnIndex);
          }
          break;
        }
        case "turn:evaluating": {
          setTurns((prev) =>
            prev.map((t) =>
              t.turnIndex === event.turnIndex
                ? {
                    ...t,
                    phase: "evaluating",
                    sectionCallCount: event.sectionCallCount,
                    fuzzyRuleCount: event.fuzzyRuleCount,
                  }
                : t,
            ),
          );
          break;
        }
        case "turn:evaluated": {
          const snapshot = event.turn;
          setTurns((prev) =>
            prev.map((t) =>
              t.turnIndex === snapshot.turnIndex
                ? {
                    ...t,
                    phase: "evaluated",
                    cv: snapshot.cv,
                    snapshot,
                  }
                : t,
            ),
          );
          onUsageRecorded();
          break;
        }
        case "run:complete": {
          setRunStatus(event.status);
          const nextBest = event.bestTurnIndex > 0 ? event.bestTurnIndex : null;
          setBestTurnIndex(nextBest);
          setTotalUsage(event.totalUsage);
          if (nextBest !== null) {
            setSelectedTurnIndex(nextBest);
          }
          onUsageRecorded();
          break;
        }
        case "run:error": {
          setRunError(event.message);
          setRunStatus("error");
          break;
        }
      }
    },
    [onUsageRecorded],
  );

  async function handleStartRun() {
    if (!canGenerate) {
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    userPinnedTurnRef.current = false;

    const initialTemplate =
      templateOverride || selectedRuleset?.data.template || defaultTemplateId;

    setRunStatus("running");
    setRunMeta(null);
    setTurns([]);
    setSelectedTurnIndex(null);
    setBestTurnIndex(null);
    setTotalUsage(null);
    setRunError(null);
    setPdfPageCount(null);
    setPdfError(null);
    setPreviewTemplateId(initialTemplate);

    const parsedMaxTurns = maxTurnsOverride
      ? Number.parseInt(maxTurnsOverride, 10)
      : undefined;

    try {
      await streamGenerateCv(
        {
          rulesetId: selectedRulesetId,
          request: requestText.trim(),
          adHocDirectives: adHocDirectives.trim() || undefined,
          templateId: templateOverride || undefined,
          maxTurns:
            parsedMaxTurns !== undefined && !Number.isNaN(parsedMaxTurns)
              ? parsedMaxTurns
              : undefined,
        },
        {
          signal: controller.signal,
          onEvent: handleSseEvent,
        },
      );

      // If stream closed cleanly without a terminal status event
      setRunStatus((prev) => (prev === "running" ? "aborted" : prev));
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === "AbortError") ||
        controller.signal.aborted
      ) {
        setRunStatus((prev) => (prev === "running" ? "aborted" : prev));
      } else if (err instanceof ApiError) {
        setRunError(err.message);
        setRunStatus("error");
      } else {
        setRunError(
          err instanceof Error ? err.message : "Failed to generate CV",
        );
        setRunStatus("error");
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
    }
  }

  function handleStopRun() {
    abortControllerRef.current?.abort();
  }

  const selectedTurn = useMemo(
    () => turns.find((t) => t.turnIndex === selectedTurnIndex) ?? null,
    [turns, selectedTurnIndex],
  );

  const activeCv = selectedTurn?.snapshot?.cv ?? selectedTurn?.cv ?? null;

  const previewHtml = useMemo(() => {
    if (!activeCv) {
      return "";
    }
    return renderCvToHtml(activeCv, previewTemplateId, { showSchema });
  }, [activeCv, previewTemplateId, showSchema]);

  const accumulatedUsage = useMemo(() => accumulateTurnUsage(turns), [turns]);

  async function handleDownloadPdf() {
    if (!activeCv) {
      return;
    }

    setDownloadingPdf(true);
    setPdfError(null);

    try {
      const res = await fetch("/api/render/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cv: activeCv,
          templateId: previewTemplateId,
        }),
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          errBody?.error ?? `PDF rendering failed (HTTP ${res.status})`,
        );
      }

      const pageCountHeader = res.headers.get("X-Page-Count");
      const parsedPageCount = pageCountHeader
        ? Number.parseInt(pageCountHeader, 10)
        : Number.NaN;
      setPdfPageCount(Number.isNaN(parsedPageCount) ? null : parsedPageCount);

      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const turnSuffix =
        selectedTurnIndex !== null ? `-turn-${selectedTurnIndex}` : "";
      const filename = `${activeRunRuleset?.id ?? "generated-cv"}${turnSuffix}-${previewTemplateId}.pdf`;

      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    } catch (err) {
      setPdfError(
        err instanceof Error ? err.message : "Failed to download PDF",
      );
    } finally {
      setDownloadingPdf(false);
    }
  }

  const maxPages = activeRunRuleset?.data.deterministicRules?.maxPages;
  const activeTemplate = templates.find((t) => t.id === previewTemplateId);

  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-slate-100">
      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 p-4">
        {/* Top Status & Request Composer */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-base font-semibold text-slate-900">
                Generate CV
              </h1>
              <p className="text-xs text-slate-500">
                Draft a tailored CV from your Career Vault and iteratively
                verify factual fidelity and ruleset constraints.
              </p>
            </div>

            {llmStatus && !isUnconfigured && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="rounded-full bg-slate-100 px-2.5 py-1 font-mono text-slate-700 ring-1 ring-slate-200">
                  Draft: {llmStatus.roles.draft.provider}/
                  {llmStatus.roles.draft.modelId}
                </span>
                {llmStatus.evaluator && (
                  <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-mono text-emerald-800 ring-1 ring-emerald-200">
                    Evaluator: {llmStatus.evaluator.mode} (
                    {llmStatus.evaluator.provider}/{llmStatus.evaluator.modelId}
                    )
                  </span>
                )}
              </div>
            )}
          </div>

          {isUnconfigured && (
            <div className="mt-3">
              <LlmStatusBanner
                status={llmStatus?.roles.draft ?? null}
                evaluator={llmStatus?.evaluator ?? null}
              />
            </div>
          )}

          {rulesetsError && (
            <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              {rulesetsError}
            </div>
          )}

          {/* Ruleset selector row */}
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="space-y-1.5 lg:col-span-5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={rulesetSelectId}
                  className="text-xs font-semibold text-slate-700"
                >
                  Ruleset
                </label>
                <button
                  type="button"
                  onClick={() => onNavigate("/rulesets")}
                  className="cursor-pointer text-xs font-medium text-blue-600 hover:text-blue-700 hover:underline"
                >
                  Edit Rulesets
                </button>
              </div>

              {loadingRulesets ? (
                <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                  Loading rulesets…
                </div>
              ) : rulesets.length === 0 ? (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  No rulesets found.{" "}
                  <button
                    type="button"
                    onClick={() => onNavigate("/rulesets")}
                    className="cursor-pointer font-semibold underline"
                  >
                    Create a ruleset
                  </button>{" "}
                  first.
                </div>
              ) : (
                <>
                  <select
                    id={rulesetSelectId}
                    value={selectedRulesetId}
                    disabled={isRunning}
                    onChange={(e) => setSelectedRulesetId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-900 shadow-2xs focus:border-blue-500 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
                  >
                    {rulesets.map((rs) => (
                      <option key={rs.id} value={rs.id}>
                        {rs.data.name} ({rs.id})
                      </option>
                    ))}
                  </select>

                  {selectedRuleset && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px] text-slate-600">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700">
                        {selectedRuleset.data.template}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                        {selectedRuleset.data.deterministicRules?.maxPages
                          ? `Max ${selectedRuleset.data.deterministicRules.maxPages}p`
                          : "No page cap"}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                        Up to {selectedRuleset.data.maxTurns} turns
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                        Fidelity:{" "}
                        {selectedRuleset.data.fidelityChecks.enabled
                          ? "On"
                          : "Off"}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                        {selectedRuleset.data.fuzzyRules?.length ?? 0} fuzzy{" "}
                        {(selectedRuleset.data.fuzzyRules?.length ?? 0) === 1
                          ? "rule"
                          : "rules"}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Target Request textarea */}
            <div className="space-y-1.5 lg:col-span-7">
              <label
                htmlFor={requestTextareaId}
                className="block text-xs font-semibold text-slate-700"
              >
                Target Request (Job Description, Role Title, or Prompt)
              </label>
              <textarea
                id={requestTextareaId}
                rows={4}
                value={requestText}
                disabled={isRunning}
                onChange={(e) => setRequestText(e.target.value)}
                placeholder="Paste a job description, target role title (e.g. 'Principal Distributed Systems Engineer at Acme'), or tailoring goals..."
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs leading-relaxed text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-blue-500 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
              />
            </div>
          </div>

          {/* Collapsible Ad-hoc Directives & Run Overrides + Action Button */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAdHoc((prev) => !prev)}
                className="cursor-pointer rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {showAdHoc ? "▾" : "▸"} Ad-hoc Directives
                {adHocDirectives.trim() ? " (active)" : ""}
              </button>
              <button
                type="button"
                onClick={() => setShowOverrides((prev) => !prev)}
                className="cursor-pointer rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {showOverrides ? "▾" : "▸"} Run Overrides
                {templateOverride || maxTurnsOverride ? " (active)" : ""}
              </button>
            </div>

            <div className="flex items-center gap-2">
              {isRunning ? (
                <button
                  type="button"
                  onClick={handleStopRun}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-red-700"
                >
                  Stop Run
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canGenerate}
                  onClick={() => void handleStartRun()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Generate CV
                </button>
              )}
            </div>
          </div>

          {showAdHoc && (
            <div className="mt-3 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <label
                htmlFor={adHocTextareaId}
                className="block text-xs font-semibold text-slate-700"
              >
                Ad-hoc Directives (Optional one-off instructions for this run)
              </label>
              <textarea
                id={adHocTextareaId}
                rows={2}
                value={adHocDirectives}
                disabled={isRunning}
                onChange={(e) => setAdHocDirectives(e.target.value)}
                placeholder="e.g., Emphasize Kubernetes migrations, de-emphasize early frontend work, keep summary to 2 sentences..."
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-blue-500 focus:outline-none disabled:bg-slate-100"
              />
            </div>
          )}

          {showOverrides && (
            <div className="mt-3 flex flex-wrap items-end gap-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="min-w-[200px] space-y-1">
                <label
                  htmlFor={templateOverrideId}
                  className="block text-xs font-semibold text-slate-700"
                >
                  Template Override
                </label>
                <select
                  id={templateOverrideId}
                  value={templateOverride}
                  disabled={isRunning}
                  onChange={(e) => setTemplateOverride(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 shadow-2xs focus:border-blue-500 focus:outline-none disabled:bg-slate-100"
                >
                  <option value="">
                    Use ruleset default (
                    {selectedRuleset?.data.template ?? defaultTemplateId})
                  </option>
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name} ({tpl.id})
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-[160px] space-y-1">
                <label
                  htmlFor={maxTurnsOverrideId}
                  className="block text-xs font-semibold text-slate-700"
                >
                  Max Turns Override (1–6)
                </label>
                <select
                  id={maxTurnsOverrideId}
                  value={maxTurnsOverride}
                  disabled={isRunning}
                  onChange={(e) => setMaxTurnsOverride(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 shadow-2xs focus:border-blue-500 focus:outline-none disabled:bg-slate-100"
                >
                  <option value="">
                    Use ruleset default ({selectedRuleset?.data.maxTurns ?? 3})
                  </option>
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={String(n)}>
                      {n} {n === 1 ? "turn" : "turns"}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {runError && (
            <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              <span className="font-semibold">Generation Error: </span>
              {runError}
            </div>
          )}
        </section>

        {/* Live Turn Timeline */}
        {turns.length > 0 && (
          <TurnTimeline
            turns={turns}
            selectedTurnIndex={selectedTurnIndex}
            onSelectTurn={handleSelectTurn}
            bestTurnIndex={bestTurnIndex}
            runStatus={runStatus}
            maxPages={maxPages}
          />
        )}

        {/* Split Results Workspace */}
        {turns.length > 0 && (
          <div className="grid min-h-[680px] flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left Pane: Evaluation Panel or Live Progress Card */}
            <div className="flex flex-col lg:col-span-5">
              {selectedTurn?.snapshot ? (
                <EvaluationPanel
                  turn={selectedTurn.snapshot}
                  runStatus={runStatus}
                  isBestTurn={
                    runStatus !== "running" &&
                    bestTurnIndex !== null &&
                    bestTurnIndex === selectedTurn.turnIndex
                  }
                  maxPages={maxPages}
                  totalUsage={totalUsage ?? accumulatedUsage}
                />
              ) : selectedTurn ? (
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-block h-3 w-3 animate-pulse rounded-full bg-blue-500" />
                    <h3 className="text-sm font-semibold text-slate-900">
                      Turn {selectedTurn.turnIndex}:{" "}
                      {selectedTurn.phase === "drafting"
                        ? selectedTurn.mode === "revise"
                          ? "Revising CV…"
                          : "Drafting CV…"
                        : selectedTurn.phase === "drafted"
                          ? "Draft complete — starting evaluation…"
                          : "Evaluating CV…"}
                    </h3>
                  </div>

                  <p className="mt-2 text-xs leading-relaxed text-slate-600">
                    {selectedTurn.phase === "drafting" &&
                    selectedTurn.mode === "revise" ? (
                      <>
                        Revising the CV to address{" "}
                        {selectedTurn.issueCount ?? 0} high-confidence{" "}
                        {selectedTurn.issueCount === 1 ? "issue" : "issues"}{" "}
                        from the prior turn.
                      </>
                    ) : selectedTurn.phase === "drafting" ? (
                      <>
                        Drafting a tailored CV from your Career Vault. The live
                        preview on the right will render as soon as drafting
                        completes.
                      </>
                    ) : (
                      <>
                        Running deterministic checks (schema, PDF page count,
                        required sections, strict date fidelity) in parallel
                        with{" "}
                        {selectedTurn.sectionCallCount !== undefined
                          ? `${selectedTurn.sectionCallCount} section fidelity check${selectedTurn.sectionCallCount === 1 ? "" : "s"}`
                          : "section fidelity checks"}
                        {selectedTurn.fuzzyRuleCount
                          ? ` and ${selectedTurn.fuzzyRuleCount} qualitative rule${selectedTurn.fuzzyRuleCount === 1 ? "" : "s"}`
                          : ""}
                        .
                      </>
                    )}
                  </p>

                  {runMeta && (
                    <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-slate-500">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono">
                        Draft: {runMeta.draftModel}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono">
                        Evaluator: {runMeta.evaluatorMode} (
                        {runMeta.evaluatorModel})
                      </span>
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            {/* Right Pane: Live Deterministic Preview */}
            <div className="flex min-h-[680px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs lg:col-span-7">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Live Preview
                  </span>
                  {selectedTurnIndex !== null && (
                    <span className="rounded-full bg-slate-200/80 px-2 py-0.5 font-mono text-[11px] text-slate-700">
                      Turn {selectedTurnIndex}
                    </span>
                  )}
                  {pdfPageCount !== null && (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                      {pdfPageCount} {pdfPageCount === 1 ? "page" : "pages"}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <span>Template</span>
                    <select
                      value={previewTemplateId}
                      title={activeTemplate?.description}
                      onChange={(e) => {
                        setPreviewTemplateId(e.target.value);
                        setPdfPageCount(null);
                        setPdfError(null);
                      }}
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 shadow-2xs focus:border-blue-500 focus:outline-none"
                    >
                      {templates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <button
                    type="button"
                    aria-pressed={showSchema}
                    onClick={() => setShowSchema((prev) => !prev)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      showSchema
                        ? "border-amber-300 bg-amber-50 text-amber-900"
                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span
                      className={`inline-block h-2 w-2 rounded-full ${
                        showSchema ? "bg-amber-500" : "bg-slate-300"
                      }`}
                    />
                    Schema Overlay
                  </button>

                  <button
                    type="button"
                    disabled={!activeCv || downloadingPdf}
                    onClick={() => void handleDownloadPdf()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1 text-xs font-medium text-white shadow-2xs transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {downloadingPdf ? "Rendering PDF…" : "Download PDF"}
                  </button>
                </div>
              </div>

              {pdfError && (
                <div className="shrink-0 border-b border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-800">
                  PDF Error: {pdfError}
                </div>
              )}

              {activeCv ? (
                <iframe
                  srcDoc={previewHtml}
                  title="Generated CV Preview"
                  className="min-h-[620px] w-full flex-1 border-0 bg-white"
                />
              ) : (
                <div className="flex flex-1 items-center justify-center p-8 text-center text-xs text-slate-500">
                  Waiting for drafted CV to render live preview…
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
