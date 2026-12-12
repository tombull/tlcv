import {
  convertToModelMessages,
  stepCountIs,
  streamText,
  tool,
  type UIMessage,
} from "ai";
import { z } from "zod";
import {
  type EntryRecord,
  type LlmUsageEvent,
  type RoleRecord,
  type VaultChangeSet,
  VaultChangeSetSchema,
} from "../../shared/schemas";
import type { LlmRegistry, UsageTracker } from "../llm";
import type { VaultRepository } from "../vault/repository";
import { serializeCareerVaultManifest } from "./context";
import { normalizeChangeSet } from "./normalize";

export interface InterviewTarget {
  kind: "role" | "entry";
  id: string;
}

export interface InterviewStreamInput {
  messages: UIMessage[];
  target?: InterviewTarget;
  currentProposal?: VaultChangeSet;
  vaultRepo: VaultRepository;
  llmRegistry: LlmRegistry;
  usageTracker: UsageTracker;
}

const INTERVIEWER_INSTRUCTIONS = `
## Task: Conversational Career Vault Interviewer

You are interviewing the user to capture, clarify, or refine career experiences for their Career Vault.

### Conversation Rules
- Ask **1–2 concise, high-signal follow-up questions per turn** (e.g., rough dates, linked role, team/scope, measurable outcome, or lessons learned). Never overwhelm the user with a long questionnaire.
- NEVER invent dates, metrics, titles, employers, or outcomes not provided by the user or existing vault records.

### Tool Use & Staging Rules
- You have two read-only / staging tools (neither writes to disk):
  1. \`read_vault_item\`: fetch the full frontmatter and Markdown body of any existing \`profile\`, \`role\`, or \`entry\`.
  2. \`stage_vault_changes\`: stage proposed creates or updates into the user's live review/diff panel.
- ALWAYS call \`read_vault_item\` before proposing a \`bodyMode: "replace"\` update on an existing record whose full body is not already shown in this prompt.
- Prefer \`bodyMode: "append"\` when purely adding net-new details or bullets to an existing role/entry so existing prose is preserved verbatim.
- Call \`stage_vault_changes\` as soon as enough concrete detail exists to form a useful draft, and update the staged draft incrementally as the user answers follow-ups or requests tweaks.
- When refining a \`needsRefinement: true\` entry and all gaps have been answered, propose setting \`needsRefinement: false\` and clean up any resolved \`## Notes to Refine\` bullets using \`bodyMode: "replace"\`.
`.trim();

function formatTargetSection(
  target: InterviewTarget,
  record: RoleRecord | EntryRecord | null,
): string {
  if (!record) {
    return `## Refinement Target\nRequested ${target.kind} \`${target.id}\` was not found in the vault (or is currently malformed).`;
  }

  if (target.kind === "role") {
    const role = record as RoleRecord;
    const fm = role.frontmatter;
    const lines = [
      `## Refinement Target (Role: \`${role.id}\`)`,
      `- Company: ${fm.company}`,
      `- Title: ${fm.title}`,
      `- Dates: ${fm.startDate}–${fm.endDate ?? "present"}`,
      ...(fm.dateNote ? [`- Date Note: ${fm.dateNote}`] : []),
      ...(fm.location ? [`- Location: ${fm.location}`] : []),
      ...(fm.companyContext ? [`- Company Context: ${fm.companyContext}`] : []),
      ...(fm.note ? [`- Note: ${fm.note}`] : []),
      ...(fm.skills?.length ? [`- Skills: ${fm.skills.join(", ")}`] : []),
      ...(fm.tags?.length ? [`- Tags: ${fm.tags.join(", ")}`] : []),
      "",
      role.body.trim() || "(empty body)",
    ];
    return lines.join("\n");
  }

  const entry = record as EntryRecord;
  const fm = entry.frontmatter;
  const lines = [
    `## Refinement Target (Entry: \`${entry.id}\`)`,
    `- Title: ${fm.title}`,
    `- Needs Refinement: ${fm.needsRefinement ? "true" : "false"}`,
    ...(fm.kind ? [`- Kind: ${fm.kind}`] : []),
    ...(fm.roleIds?.length ? [`- Role IDs: ${fm.roleIds.join(", ")}`] : []),
    ...(fm.dateFuzzy ? [`- Date (Fuzzy): ${fm.dateFuzzy}`] : []),
    ...(fm.url ? [`- URL: ${fm.url}`] : []),
    ...(fm.tags?.length ? [`- Tags: ${fm.tags.join(", ")}`] : []),
    "",
    entry.body.trim() || "(empty body)",
  ];
  return lines.join("\n");
}

function formatCurrentProposalSummary(proposal: VaultChangeSet): string {
  const lines: string[] = ["## Currently Staged Proposal"];

  if (proposal.profileUpdate) {
    lines.push(`- Profile update: ${proposal.profileUpdate.summary}`);
  }
  for (const role of proposal.roles) {
    lines.push(
      `- Role \`${role.id}\` (${role.action}, bodyMode=${role.bodyMode}): ${role.frontmatter.title} at ${role.frontmatter.company}`,
    );
  }
  for (const entry of proposal.entries) {
    lines.push(
      `- Entry \`${entry.id}\` (${entry.action}, bodyMode=${entry.bodyMode}, needsRefinement=${entry.frontmatter.needsRefinement}): "${entry.frontmatter.title}"`,
    );
  }
  if (proposal.notes) {
    lines.push(`- Notes: ${proposal.notes}`);
  }
  if (lines.length === 1) {
    lines.push("(empty)");
  }

  return lines.join("\n");
}

async function loadTargetRecord(
  repo: VaultRepository,
  target: InterviewTarget,
): Promise<RoleRecord | EntryRecord | null> {
  try {
    if (target.kind === "role") {
      return await repo.getRole(target.id);
    }
    return await repo.getEntry(target.id);
  } catch {
    return null;
  }
}

export async function runInterviewStream(
  input: InterviewStreamInput,
): Promise<Response> {
  const resolved = input.llmRegistry.getModel("intake");

  const [manifest, targetRecord] = await Promise.all([
    serializeCareerVaultManifest(input.vaultRepo),
    input.target
      ? loadTargetRecord(input.vaultRepo, input.target)
      : Promise.resolve(null),
  ]);

  // Static compact manifest goes first for prompt-cache efficiency.
  const systemSections: string[] = [manifest];
  if (input.target) {
    systemSections.push(formatTargetSection(input.target, targetRecord));
  }
  if (input.currentProposal) {
    systemSections.push(formatCurrentProposalSummary(input.currentProposal));
  }
  systemSections.push(INTERVIEWER_INSTRUCTIONS);
  const system = systemSections.join("\n\n");

  const tools = {
    read_vault_item: tool({
      description:
        "Read the full frontmatter and Markdown body of an existing vault item (profile, role, or entry) without modifying disk.",
      inputSchema: z.object({
        kind: z.enum(["profile", "role", "entry"]),
        id: z.string().optional(),
      }),
      execute: async ({ kind, id }) => {
        if (kind === "profile") {
          const { profile, warning } = await input.vaultRepo.getProfileSafe();
          if (!profile) {
            return {
              found: false as const,
              ...(warning ? { error: warning.message } : {}),
            };
          }
          return { found: true as const, kind: "profile" as const, profile };
        }

        if (!id || id.trim().length === 0) {
          return { found: false as const, error: `Missing id for ${kind}` };
        }

        try {
          if (kind === "role") {
            const role = await input.vaultRepo.getRole(id);
            if (!role) {
              return {
                found: false as const,
                error: `Role "${id}" not found`,
              };
            }
            return { found: true as const, kind: "role" as const, role };
          }
          const entry = await input.vaultRepo.getEntry(id);
          if (!entry) {
            return {
              found: false as const,
              error: `Entry "${id}" not found`,
            };
          }
          return { found: true as const, kind: "entry" as const, entry };
        } catch (err) {
          return {
            found: false as const,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      },
    }),

    stage_vault_changes: tool({
      description:
        "Stage proposed career vault additions or updates for user review and diffing. Never writes to disk.",
      inputSchema: VaultChangeSetSchema,
      execute: async (rawChangeSet) => {
        const [rolesResult, entriesResult] = await Promise.all([
          input.vaultRepo.listRolesSafe(),
          input.vaultRepo.listEntriesSafe(),
        ]);

        return normalizeChangeSet(rawChangeSet, {
          roleIds: new Set(rolesResult.roles.map((role) => role.id)),
          entryIds: new Set(entriesResult.entries.map((entry) => entry.id)),
        });
      },
    }),
  };

  const startedAt = Date.now();
  let lastProviderMetadata: unknown;
  let recordedEvent: LlmUsageEvent | null = null;
  let persistPromise: Promise<void> | null = null;

  const ensureUsageEvent = (
    totalUsage: unknown,
    providerMetadata?: unknown,
  ): LlmUsageEvent => {
    if (!recordedEvent) {
      recordedEvent = input.usageTracker.buildEvent({
        role: "intake",
        operation: "interviewer-turn",
        provider: resolved.provider,
        modelId: resolved.modelId,
        usage: totalUsage,
        providerMetadata: providerMetadata ?? lastProviderMetadata,
        durationMs: Date.now() - startedAt,
      });
    }
    if (!persistPromise) {
      persistPromise = input.usageTracker
        .appendEvent(recordedEvent)
        .catch(() => {
          // Usage logging must never break the response stream.
        });
    }
    return recordedEvent;
  };

  const modelMessages = await convertToModelMessages(input.messages, { tools });

  const result = streamText({
    model: resolved.model,
    system,
    messages: modelMessages,
    tools,
    stopWhen: stepCountIs(6),
    onStepFinish: ({ providerMetadata }) => {
      if (providerMetadata !== undefined) {
        lastProviderMetadata = providerMetadata;
      }
    },
    onFinish: async ({ totalUsage, providerMetadata }) => {
      ensureUsageEvent(totalUsage, providerMetadata);
      if (persistPromise) {
        await persistPromise;
      }
    },
  });

  return result.toUIMessageStreamResponse({
    messageMetadata: ({ part }) => {
      if (part.type === "finish") {
        const usage = ensureUsageEvent(part.totalUsage);
        return { usage };
      }
      return undefined;
    },
    onEnd: async () => {
      if (persistPromise) {
        await persistPromise;
      }
    },
  });
}
