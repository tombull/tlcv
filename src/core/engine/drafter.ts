import { generateText, Output } from "ai";
import {
  type CvDocument,
  CvDocumentSchema,
  type LlmUsageEvent,
  type Ruleset,
  type TurnEvaluation,
} from "../../shared/schemas";
import type { DecisionModel } from "../decision/types";
import type { LlmRegistry } from "../llm/types";
import type { UsageTracker } from "../llm/usage";
import type { PdfRenderer } from "../ports/pdf-renderer";
import { runDeterministicChecks } from "./deterministic";
import { runDecisionEvaluations } from "./fidelity";
import type { VaultSnapshotData } from "./source-matcher";

export interface RevisionItem {
  kind: "deterministic" | "decision";
  summary: string;
  details: string[];
}

export interface DraftCvParams {
  vaultContext: string;
  ruleset: Ruleset;
  request: string;
  adHocDirectives?: string;
  llmRegistry: LlmRegistry;
  usageTracker: UsageTracker;
  signal?: AbortSignal;
}

export interface DraftCvResult {
  cv: CvDocument;
  usage: LlmUsageEvent;
}

export interface ReviseCvParams {
  vaultContext: string;
  ruleset: Ruleset;
  request: string;
  adHocDirectives?: string;
  previousCv: CvDocument;
  revisionItems: RevisionItem[];
  customInstruction?: string;
  llmRegistry: LlmRegistry;
  usageTracker: UsageTracker;
  signal?: AbortSignal;
}

export interface ReviseCvResult {
  cv: CvDocument;
  usage: LlmUsageEvent;
}

export interface EvaluateCvParams {
  cv: CvDocument;
  ruleset: Ruleset;
  templateId: string;
  request: string;
  adHocDirectives?: string;
  vaultData: VaultSnapshotData;
  fullVaultContext: string;
  pdfRenderer: PdfRenderer;
  decisionModel: DecisionModel;
  usageTracker: UsageTracker;
  signal?: AbortSignal;
}

export interface EvaluateCvResult {
  evaluation: TurnEvaluation;
  usageEvents: LlmUsageEvent[];
}

const CV_SYSTEM_INSTRUCTIONS = `
## Task: Structured CV Generation & Refinement

You are drafting or revising a tailored CV as a strict JSON object conforming to \`CvDocumentSchema\`.

### Strict Factual Grounding Rules
- Use ONLY facts, dates, companies, roles, metrics, projects, education, certifications, and technologies that appear in the Career Vault above.
- NEVER invent, inflate, or alter employment dates (\`startDate\` / \`endDate\`), company names, job titles, leadership scope, metrics, degrees, certifications, or technologies.
- Copy \`header.fullName\` and \`header.contact.email\` faithfully from \`career/profile.yaml\` when present.
- Concise, impact-first phrasing is encouraged, but every concrete claim must remain verifiable against the Career Vault.

### Schema & Layout Guidance
- Use \`experience\` for the most relevant and recent roles, with concrete outcome-oriented \`achievements\` bullets.
- Use \`earlierCareer\` to compress older or less-relevant roles into compact 1-line entries when conserving page budget.
- Use optional clarifiers (\`dateNote\`, \`companyContext\`, \`note\`) only when grounded in the vault and helpful for the reader.
- Use \`customSections\` (\`prose\`, \`keyValue\`, \`cards\`, \`list\`) only when requested by the ruleset or target request, with unique lowercase kebab-case \`id\`s.
- Set \`sectionOrder\` to honor the ruleset's \`defaultSectionOrder\` unless directives explicitly call for a different order.
`.trim();

function buildCacheableSystemPrompt(vaultContext: string): string {
  // Static Career Vault context goes first to maximize provider prompt caching
  // across draftCv and all subsequent reviseCv turns.
  return `${vaultContext}\n\n${CV_SYSTEM_INSTRUCTIONS}`;
}

function buildRulesetExpectationsBlock(ruleset: Ruleset): string {
  const lines: string[] = [
    `## Ruleset: ${ruleset.name}`,
    ...(ruleset.description ? [`Description: ${ruleset.description}`] : []),
    "",
    "### Ruleset Directives",
    ruleset.directives.trim(),
  ];

  const constraints: string[] = [];
  if (ruleset.deterministicRules.maxPages !== undefined) {
    constraints.push(
      `- Target Page Budget: MUST fit cleanly within ${ruleset.deterministicRules.maxPages} A4 ${ruleset.deterministicRules.maxPages === 1 ? "page" : "pages"}.`,
    );
  }
  if (
    ruleset.deterministicRules.requiredSections &&
    ruleset.deterministicRules.requiredSections.length > 0
  ) {
    constraints.push(
      `- Required Sections: ${ruleset.deterministicRules.requiredSections.join(", ")}.`,
    );
  }
  if (ruleset.deterministicRules.strictDateFidelity) {
    constraints.push(
      "- Strict Date & Entity Fidelity: Enabled. Experience company names, startDate, endDate (including undefined for present), and header fullName/email MUST match the Career Vault exactly.",
    );
  }
  if (ruleset.defaultSectionOrder && ruleset.defaultSectionOrder.length > 0) {
    constraints.push(
      `- Default Section Order: ${ruleset.defaultSectionOrder.join(" -> ")}.`,
    );
  }

  if (constraints.length > 0) {
    lines.push(
      "",
      "### Structural & Deterministic Expectations",
      ...constraints,
    );
  }

  if (ruleset.fuzzyRules && ruleset.fuzzyRules.length > 0) {
    lines.push("", "### Qualitative Criteria");
    for (const rule of ruleset.fuzzyRules) {
      lines.push(`- ${rule.id}: ${rule.description} (${rule.criterion})`);
    }
  }

  return lines.join("\n");
}

function buildDraftUserPrompt(params: {
  ruleset: Ruleset;
  request: string;
  adHocDirectives?: string;
}): string {
  const parts: string[] = [
    buildRulesetExpectationsBlock(params.ruleset),
    `## Target Request\n${params.request.trim()}`,
  ];

  if (params.adHocDirectives?.trim()) {
    parts.push(`## Ad-hoc Directives\n${params.adHocDirectives.trim()}`);
  }

  parts.push(
    "Generate the complete `CvDocument` JSON object tailored to the target request while strictly adhering to the Career Vault and ruleset constraints.",
  );

  return parts.join("\n\n");
}

function buildReviseUserPrompt(params: {
  ruleset: Ruleset;
  request: string;
  adHocDirectives?: string;
  previousCv: CvDocument;
  revisionItems: RevisionItem[];
  customInstruction?: string;
}): string {
  const parts: string[] = [
    buildRulesetExpectationsBlock(params.ruleset),
    `## Target Request\n${params.request.trim()}`,
  ];

  if (params.adHocDirectives?.trim()) {
    parts.push(`## Ad-hoc Directives\n${params.adHocDirectives.trim()}`);
  }

  parts.push(
    `## Previous Draft CV (JSON)\n\`\`\`json\n${JSON.stringify(params.previousCv, null, 2)}\n\`\`\``,
  );

  if (params.revisionItems.length > 0) {
    const issueLines: string[] = [
      "## Issues to Fix",
      "Address EVERY item below carefully while preserving all other accurate content and respecting the page budget:",
    ];
    for (let i = 0; i < params.revisionItems.length; i++) {
      const item = params.revisionItems[i];
      if (!item) {
        continue;
      }
      issueLines.push(
        `\n${i + 1}. [${item.kind.toUpperCase()}] ${item.summary}`,
      );
      for (const detail of item.details) {
        issueLines.push(`   - ${detail}`);
      }
    }
    parts.push(issueLines.join("\n"));
  }

  if (params.customInstruction?.trim()) {
    parts.push(
      `## Additional User Instructions\n${params.customInstruction.trim()}`,
    );
  }

  parts.push(
    "Return the complete revised `CvDocument` JSON object fixing the listed issues without introducing new factual errors or exceeding page limits.",
  );

  return parts.join("\n\n");
}

/**
 * Extracts ONLY failed deterministic checks and high-confidence `fail`-band
 * decision findings for automated revision. Explicitly excludes `review` and
 * `pass` band findings so the reviser does not churn borderline content.
 */
export function buildAutoRevisionItems(
  evaluation: TurnEvaluation,
): RevisionItem[] {
  const items: RevisionItem[] = [];

  for (const check of evaluation.deterministicChecks) {
    if (check.passed) {
      continue;
    }
    items.push({
      kind: "deterministic",
      summary: `[${check.id}] ${check.message}`,
      details: [...check.details],
    });
  }

  for (const finding of evaluation.decisionFindings) {
    if (finding.band !== "fail") {
      continue;
    }
    const details: string[] = [
      `Section: ${finding.sectionRef.label}`,
      `Source files: ${finding.sourcePaths.length > 0 ? finding.sourcePaths.join(", ") : "(whole CV)"}`,
      `Question: ${finding.question}`,
      `Criterion: ${finding.description}`,
      `Score: rawNoul=${finding.rawNoul.toFixed(2)}, passScore=${finding.passScore.toFixed(2)} (polarity=${finding.polarity}, autoReviseThreshold=${finding.autoReviseThreshold.toFixed(2)})`,
    ];
    if (finding.rationale) {
      details.push(`Rationale: ${finding.rationale}`);
    }

    items.push({
      kind: "decision",
      summary: `[${finding.sectionRef.label}] ${finding.description} (passScore=${finding.passScore.toFixed(2)}, rawNoul=${finding.rawNoul.toFixed(2)})`,
      details,
    });
  }

  return items;
}

export async function draftCv(params: DraftCvParams): Promise<DraftCvResult> {
  const resolved = params.llmRegistry.getModel("draft");
  const system = buildCacheableSystemPrompt(params.vaultContext);
  const prompt = buildDraftUserPrompt({
    ruleset: params.ruleset,
    request: params.request,
    adHocDirectives: params.adHocDirectives,
  });

  const startedAt = Date.now();
  const result = await generateText({
    model: resolved.model,
    output: Output.object({ schema: CvDocumentSchema }),
    system,
    prompt,
    abortSignal: params.signal,
  });
  const durationMs = Date.now() - startedAt;

  const usage = await params.usageTracker.record({
    role: "draft",
    operation: "cv-draft",
    provider: resolved.provider,
    modelId: resolved.modelId,
    usage: result.totalUsage ?? result.usage,
    providerMetadata: result.providerMetadata,
    durationMs,
  });

  return {
    cv: result.output,
    usage,
  };
}

export async function reviseCv(
  params: ReviseCvParams,
): Promise<ReviseCvResult> {
  const resolved = params.llmRegistry.getModel("draft");
  const system = buildCacheableSystemPrompt(params.vaultContext);
  const prompt = buildReviseUserPrompt({
    ruleset: params.ruleset,
    request: params.request,
    adHocDirectives: params.adHocDirectives,
    previousCv: params.previousCv,
    revisionItems: params.revisionItems,
    customInstruction: params.customInstruction,
  });

  const startedAt = Date.now();
  const result = await generateText({
    model: resolved.model,
    output: Output.object({ schema: CvDocumentSchema }),
    system,
    prompt,
    abortSignal: params.signal,
  });
  const durationMs = Date.now() - startedAt;

  const usage = await params.usageTracker.record({
    role: "draft",
    operation: "cv-revise",
    provider: resolved.provider,
    modelId: resolved.modelId,
    usage: result.totalUsage ?? result.usage,
    providerMetadata: result.providerMetadata,
    durationMs,
  });

  return {
    cv: result.output,
    usage,
  };
}

export async function evaluateCv(
  params: EvaluateCvParams,
): Promise<EvaluateCvResult> {
  const [deterministicResult, decisionResult] = await Promise.all([
    runDeterministicChecks({
      cv: params.cv,
      ruleset: params.ruleset,
      templateId: params.templateId,
      vaultRoles: params.vaultData.roles,
      vaultProfile: params.vaultData.profile,
      pdfRenderer: params.pdfRenderer,
    }),
    runDecisionEvaluations({
      cv: params.cv,
      ruleset: params.ruleset,
      request: params.request,
      adHocDirectives: params.adHocDirectives,
      vaultData: params.vaultData,
      fullVaultContext: params.fullVaultContext,
      decisionModel: params.decisionModel,
      usageTracker: params.usageTracker,
      signal: params.signal,
    }),
  ]);

  let deterministicFailed = 0;
  for (const check of deterministicResult.checks) {
    if (!check.passed) {
      deterministicFailed += 1;
    }
  }

  let decisionFailed = 0;
  let decisionReview = 0;
  let decisionPassed = 0;
  for (const finding of decisionResult.findings) {
    if (finding.band === "fail") {
      decisionFailed += 1;
    } else if (finding.band === "review") {
      decisionReview += 1;
    } else {
      decisionPassed += 1;
    }
  }

  const evaluation: TurnEvaluation = {
    pageCount: deterministicResult.pageCount,
    deterministicChecks: deterministicResult.checks,
    decisionFindings: decisionResult.findings,
    counts: {
      deterministicFailed,
      decisionFailed,
      decisionReview,
      decisionPassed,
    },
    autoRevisionNeeded: deterministicFailed > 0 || decisionFailed > 0,
  };

  return {
    evaluation,
    usageEvents: decisionResult.usageEvents,
  };
}
