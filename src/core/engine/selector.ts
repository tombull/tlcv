import type {
  GenerationTurnSnapshot,
  LlmUsageEvent,
  TurnUsageSummary,
} from "../../shared/schemas";

export function summarizeUsageEvents(
  events: LlmUsageEvent[],
  durationMs: number,
): TurnUsageSummary {
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let pricedSum = 0;
  let pricedCount = 0;
  let hasUnpricedCalls = false;

  for (const event of events) {
    inputTokens += event.inputTokens;
    outputTokens += event.outputTokens;
    totalTokens += event.totalTokens;
    if (event.estimatedCostUsd === null) {
      hasUnpricedCalls = true;
    } else {
      pricedSum += event.estimatedCostUsd;
      pricedCount += 1;
    }
  }

  const estimatedCostUsd =
    events.length === 0 ? 0 : pricedCount > 0 ? pricedSum : null;

  return {
    calls: events.length,
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd,
    hasUnpricedCalls,
    durationMs:
      Number.isFinite(durationMs) && durationMs >= 0
        ? Math.round(durationMs)
        : 0,
  };
}

function meanPassScore(turn: GenerationTurnSnapshot): number {
  const findings = turn.evaluation.decisionFindings;
  if (findings.length === 0) {
    return 1;
  }
  let sum = 0;
  for (const finding of findings) {
    sum += finding.passScore;
  }
  return sum / findings.length;
}

/**
 * Returns a positive number if `candidate` is strictly better than `current`,
 * negative if worse, or 0 if equal.
 *
 * Lexicographic 5-key comparator:
 * 1. Fewest `deterministicFailed`
 * 2. Fewest `decisionFailed`
 * 3. Fewest `decisionReview`
 * 4. Highest mean `passScore` across all `decisionFindings` (0 findings -> 1)
 * 5. Highest `turnIndex`
 */
function compareTurns(
  candidate: GenerationTurnSnapshot,
  current: GenerationTurnSnapshot,
): number {
  const cCounts = candidate.evaluation.counts;
  const curCounts = current.evaluation.counts;

  if (cCounts.deterministicFailed !== curCounts.deterministicFailed) {
    return curCounts.deterministicFailed - cCounts.deterministicFailed;
  }
  if (cCounts.decisionFailed !== curCounts.decisionFailed) {
    return curCounts.decisionFailed - cCounts.decisionFailed;
  }
  if (cCounts.decisionReview !== curCounts.decisionReview) {
    return curCounts.decisionReview - cCounts.decisionReview;
  }

  const candidateMean = meanPassScore(candidate);
  const currentMean = meanPassScore(current);
  if (candidateMean !== currentMean) {
    return candidateMean - currentMean;
  }

  return candidate.turnIndex - current.turnIndex;
}

export function selectBestTurn(
  turns: GenerationTurnSnapshot[],
): GenerationTurnSnapshot {
  const first = turns[0];
  if (!first) {
    throw new Error("Cannot select best turn from an empty turn list");
  }

  let best = first;
  for (let i = 1; i < turns.length; i++) {
    const candidate = turns[i];
    if (candidate && compareTurns(candidate, best) > 0) {
      best = candidate;
    }
  }
  return best;
}
