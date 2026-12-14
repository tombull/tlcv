import type {
  CvDocument,
  GenerateSseEvent,
  GenerationTurnSnapshot,
  LlmUsageEvent,
  Ruleset,
  TurnUsageSummary,
} from "../../shared/schemas";
import type { DecisionRegistry } from "../decision/types";
import { serializeCareerVaultContext } from "../intake/context";
import type { LlmRegistry } from "../llm/types";
import type { UsageTracker } from "../llm/usage";
import type { PdfRenderer } from "../ports/pdf-renderer";
import type { VaultRepository } from "../vault/repository";
import {
  buildAutoRevisionItems,
  draftCv,
  evaluateCv,
  type RevisionItem,
  reviseCv,
} from "./drafter";
import { countPlannedDecisionCalls } from "./fidelity";
import { selectBestTurn, summarizeUsageEvents } from "./selector";
import type { VaultSnapshotData } from "./source-matcher";

export interface RunGenerationLoopParams {
  runId?: string;
  rulesetId: string;
  ruleset: Ruleset;
  templateId: string;
  maxTurns: number;
  request: string;
  adHocDirectives?: string;
  vaultRepo: VaultRepository;
  pdfRenderer: PdfRenderer;
  llmRegistry: LlmRegistry;
  decisionRegistry: DecisionRegistry;
  usageTracker: UsageTracker;
  signal?: AbortSignal;
  onEvent?: (event: GenerateSseEvent) => void | Promise<void>;
}

export interface RunGenerationLoopResult {
  runId: string;
  status: "passed" | "max_turns_reached" | "aborted";
  bestTurnIndex: number;
  turns: GenerationTurnSnapshot[];
  totalUsage: TurnUsageSummary;
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const name = (error as { name?: unknown }).name;
  return name === "AbortError";
}

export async function runGenerationLoop(
  params: RunGenerationLoopParams,
): Promise<RunGenerationLoopResult> {
  const runStartedAt = Date.now();
  const runId = params.runId ?? crypto.randomUUID();
  const emit = async (event: GenerateSseEvent): Promise<void> => {
    await params.onEvent?.(event);
  };

  // Resolve models and load career vault snapshot once up front.
  const draftResolved = params.llmRegistry.getModel("draft");
  const decisionModel = params.decisionRegistry.getModel();

  const [profileResult, rolesResult, entriesResult, fullVaultContext] =
    await Promise.all([
      params.vaultRepo.getProfileSafe(),
      params.vaultRepo.listRolesSafe(),
      params.vaultRepo.listEntriesSafe(),
      serializeCareerVaultContext(params.vaultRepo),
    ]);

  const vaultData: VaultSnapshotData = {
    profile: profileResult.profile,
    roles: rolesResult.roles,
    entries: entriesResult.entries,
  };

  await emit({
    type: "run:start",
    runId,
    rulesetId: params.rulesetId,
    templateId: params.templateId,
    maxTurns: params.maxTurns,
    draftModel: `${draftResolved.provider}:${draftResolved.modelId}`,
    evaluatorMode: decisionModel.evaluatorKind,
    evaluatorModel: `${decisionModel.provider}:${decisionModel.modelId}`,
  });

  const turns: GenerationTurnSnapshot[] = [];
  const allUsageEvents: LlmUsageEvent[] = [];

  let status: "passed" | "max_turns_reached" | "aborted" = "max_turns_reached";
  let previousCv: CvDocument | null = null;
  let pendingRevisionItems: RevisionItem[] = [];
  let revisedFromIssues: string[] = [];

  for (let turnIndex = 1; turnIndex <= params.maxTurns; turnIndex++) {
    if (params.signal?.aborted) {
      status = "aborted";
      break;
    }

    const turnStartedAt = Date.now();
    const turnUsageEvents: LlmUsageEvent[] = [];
    const mode = turnIndex === 1 ? "draft" : "revise";

    await emit({
      type: "turn:drafting",
      turnIndex,
      mode,
      issueCount: mode === "revise" ? pendingRevisionItems.length : 0,
    });

    const draftStartedAt = Date.now();
    let cv: CvDocument;
    let draftUsageEvent: LlmUsageEvent;

    try {
      if (mode === "draft" || previousCv === null) {
        const drafted = await draftCv({
          vaultContext: fullVaultContext,
          ruleset: params.ruleset,
          request: params.request,
          adHocDirectives: params.adHocDirectives,
          llmRegistry: params.llmRegistry,
          usageTracker: params.usageTracker,
          signal: params.signal,
        });
        cv = drafted.cv;
        draftUsageEvent = drafted.usage;
      } else {
        const revised = await reviseCv({
          vaultContext: fullVaultContext,
          ruleset: params.ruleset,
          request: params.request,
          adHocDirectives: params.adHocDirectives,
          previousCv,
          revisionItems: pendingRevisionItems,
          llmRegistry: params.llmRegistry,
          usageTracker: params.usageTracker,
          signal: params.signal,
        });
        cv = revised.cv;
        draftUsageEvent = revised.usage;
      }
    } catch (error) {
      if (isAbortError(error) || params.signal?.aborted) {
        status = "aborted";
        break;
      }
      throw error;
    }

    const draftDurationMs = Date.now() - draftStartedAt;
    turnUsageEvents.push(draftUsageEvent);
    allUsageEvents.push(draftUsageEvent);

    await emit({
      type: "turn:drafted",
      turnIndex,
      cv,
      draftUsage: summarizeUsageEvents([draftUsageEvent], draftDurationMs),
    });

    if (params.signal?.aborted) {
      status = "aborted";
      break;
    }

    const plannedCounts = countPlannedDecisionCalls(
      cv,
      params.ruleset,
      vaultData,
      fullVaultContext,
    );

    await emit({
      type: "turn:evaluating",
      turnIndex,
      sectionCallCount: plannedCounts.sectionCallCount,
      fuzzyRuleCount: plannedCounts.fuzzyRuleCount,
    });

    let evalResult: Awaited<ReturnType<typeof evaluateCv>>;
    try {
      evalResult = await evaluateCv({
        cv,
        ruleset: params.ruleset,
        templateId: params.templateId,
        request: params.request,
        adHocDirectives: params.adHocDirectives,
        vaultData,
        fullVaultContext,
        pdfRenderer: params.pdfRenderer,
        decisionModel,
        usageTracker: params.usageTracker,
        signal: params.signal,
      });
    } catch (error) {
      if (isAbortError(error) || params.signal?.aborted) {
        status = "aborted";
        break;
      }
      throw error;
    }

    turnUsageEvents.push(...evalResult.usageEvents);
    allUsageEvents.push(...evalResult.usageEvents);

    const turnSnapshot: GenerationTurnSnapshot = {
      turnIndex,
      cv,
      evaluation: evalResult.evaluation,
      usage: summarizeUsageEvents(turnUsageEvents, Date.now() - turnStartedAt),
      revisedFromIssues: [...revisedFromIssues],
    };

    turns.push(turnSnapshot);

    await emit({
      type: "turn:evaluated",
      turn: turnSnapshot,
    });

    if (!evalResult.evaluation.autoRevisionNeeded) {
      status = "passed";
      break;
    }

    if (params.signal?.aborted) {
      status = "aborted";
      break;
    }

    previousCv = cv;
    pendingRevisionItems = buildAutoRevisionItems(evalResult.evaluation);
    revisedFromIssues = pendingRevisionItems.map((item) => item.summary);
  }

  const bestTurnIndex =
    turns.length === 0
      ? 0
      : status === "passed"
        ? (turns[turns.length - 1]?.turnIndex ?? 0)
        : selectBestTurn(turns).turnIndex;

  const totalUsage = summarizeUsageEvents(
    allUsageEvents,
    Date.now() - runStartedAt,
  );

  await emit({
    type: "run:complete",
    runId,
    status,
    bestTurnIndex,
    totalTurns: turns.length,
    totalUsage,
  });

  return {
    runId,
    status,
    bestTurnIndex,
    turns,
    totalUsage,
  };
}
