import { cp, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LanguageModel, UIMessage } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { afterEach, describe, expect, it } from "vitest";
import { LocalFsVaultStore } from "../src/adapters/local-fs-vault-store";
import {
  BrainDumpInputError,
  MAX_BRAIN_DUMP_CHARS,
  normalizeChangeSet,
  runBrainDump,
  runInterviewStream,
  serializeCareerVaultContext,
  serializeCareerVaultManifest,
} from "../src/core/intake";
import { type LlmRegistry, type LlmRole, UsageTracker } from "../src/core/llm";
import { VaultRepository } from "../src/core/vault/repository";
import { ENTRY_KINDS, type VaultChangeSet } from "../src/shared/schemas";

const EXAMPLE_DATA_DIR = path.resolve(process.cwd(), "data.example");
const tempDirs: string[] = [];

async function createTempExampleVault(): Promise<{
  dir: string;
  store: LocalFsVaultStore;
  repo: VaultRepository;
}> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tlcv-intake-test-"));
  tempDirs.push(dir);
  await cp(EXAMPLE_DATA_DIR, dir, { recursive: true });
  const store = new LocalFsVaultStore(dir);
  const repo = new VaultRepository(store);
  return { dir, store, repo };
}

function createMockRegistry(
  model: LanguageModel,
  provider: "anthropic" | "openai" = "anthropic",
  modelId = "claude-haiku-4-5",
): LlmRegistry {
  return {
    getModel(role: LlmRole) {
      return { role, provider, modelId, model };
    },
    getStatus() {
      const configured = { configured: true, provider, modelId };
      return {
        roles: {
          intake: { role: "intake", ...configured },
          draft: { role: "draft", ...configured },
          judge: { role: "judge", ...configured },
        },
      };
    },
  };
}

function parseSseJsonChunks(raw: string): Array<Record<string, unknown>> {
  const chunks: Array<Record<string, unknown>> = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith("data: ")) {
      continue;
    }
    const payload = line.slice("data: ".length).trim();
    if (!payload || payload === "[DONE]") {
      continue;
    }
    chunks.push(JSON.parse(payload) as Record<string, unknown>);
  }
  return chunks;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Career Vault context serializers", () => {
  it("deterministically serializes data.example/ with full bodies in context and without bodies in manifest", async () => {
    const store = new LocalFsVaultStore(EXAMPLE_DATA_DIR);
    const repo = new VaultRepository(store);

    const [ctx1, ctx2, manifest1, manifest2] = await Promise.all([
      serializeCareerVaultContext(repo),
      serializeCareerVaultContext(repo),
      serializeCareerVaultManifest(repo),
      serializeCareerVaultManifest(repo),
    ]);

    expect(ctx1).toBe(ctx2);
    expect(manifest1).toBe(manifest2);

    // Reference lists & key metadata appear in both serializers
    for (const output of [ctx1, manifest1]) {
      expect(output).toContain("2021-example-widgets");
      expect(output).toContain("2015-pretend-media");
      for (const kind of ENTRY_KINDS) {
        expect(output).toContain(kind);
      }
      expect(output).toContain("multi-region-failure");
      expect(output).toContain("widget-migration");
      expect(output).toContain("Samantha Example");
    }

    // Full context includes Markdown body prose, while manifest omits it
    const failureEntry = await repo.getEntry("multi-region-failure");
    expect(failureEntry).not.toBeNull();
    const bodySnippet = failureEntry?.body.trim().split("\n")[0] ?? "";
    expect(bodySnippet.length).toBeGreaterThan(10);
    expect(ctx1).toContain(bodySnippet);
    expect(manifest1).not.toContain(bodySnippet);
    expect(manifest1).toContain("needsRefinement=true");
  });

  it("includes malformed file warnings in both context and manifest without throwing", async () => {
    const { store, repo } = await createTempExampleVault();
    await store.write(
      "career/entries/broken-entry.md",
      "---\ntitle: [unterminated\n---\nBody",
    );

    const [ctx, manifest] = await Promise.all([
      serializeCareerVaultContext(repo),
      serializeCareerVaultManifest(repo),
    ]);

    expect(ctx).toContain("career/entries/broken-entry.md");
    expect(manifest).toContain("career/entries/broken-entry.md");
    expect(ctx).toContain("Malformed Files");
    expect(manifest).toContain("Malformed Files");
  });
});

describe("normalizeChangeSet", () => {
  it("sanitizes slugs, disambiguates create collisions, remaps same-batch roleIds, downgrades missing updates, forces replace on creates, and flags ambiguities", () => {
    const existing = {
      roleIds: new Set(["2021-example-widgets"]),
      entryIds: new Set(["widget-migration"]),
    };

    const raw: VaultChangeSet = {
      roles: [
        {
          // Create colliding with existing role -> becomes 2021-example-widgets-2
          action: "create",
          id: "2021 Example Widgets!",
          frontmatter: {
            company: "Example Widgets",
            title: "Principal Engineer",
            startDate: "2021-06",
          },
          bodyMode: "append", // must be forced to "replace" on create
          body: "Led core platform.",
          rationale: "New role",
        },
        {
          // Update on non-existent role -> downgraded to create + fallback slug from startDate/company
          action: "update",
          id: "!!!",
          frontmatter: {
            company: "Acme Labs",
            title: "Engineer",
            startDate: "2019-01",
          },
          bodyMode: "append", // must become "replace" after downgrade to create
          body: "Built APIs.",
          rationale: "Missing update target",
        },
        {
          // Valid update on existing role -> preserves update + append
          action: "update",
          id: "2021-example-widgets",
          frontmatter: {
            company: "Example Widget Corp",
            title: "Staff Engineer",
            startDate: "2021-03",
          },
          bodyMode: "append",
          body: "Additional bullet.",
          rationale: "Append new achievement",
        },
      ],
      entries: [
        {
          // Create colliding with existing entry -> widget-migration-2
          // References remapped role ("2021 Example Widgets!") + valid existing + invalid roleId
          action: "create",
          id: "widget-migration",
          frontmatter: {
            title: "Second Widget Migration",
            kind: "project",
            roleIds: [
              "2021 Example Widgets!",
              "2021-example-widgets",
              "nonexistent-role",
            ],
            needsRefinement: false,
          },
          bodyMode: "append", // must be forced to "replace"
          body: "Migrated v2.",
          rationale: "New project",
        },
        {
          // Update on missing entry with punctuation-only id -> downgraded to create + suggestEntrySlug
          action: "update",
          id: "   ",
          frontmatter: {
            title: "Cache Stampede Postmortem",
            kind: "failure",
            roleIds: ["ghost-role"],
            needsRefinement: false,
          },
          bodyMode: "append",
          body: "What went wrong.",
          rationale: "Capture lesson",
        },
      ],
    };

    const normalized = normalizeChangeSet(raw, existing);

    expect(normalized.roles[0]?.action).toBe("create");
    expect(normalized.roles[0]?.id).toBe("2021-example-widgets-2");
    expect(normalized.roles[0]?.bodyMode).toBe("replace");

    expect(normalized.roles[1]?.action).toBe("create");
    expect(normalized.roles[1]?.id).toBe("2019-acme-labs");
    expect(normalized.roles[1]?.bodyMode).toBe("replace");

    expect(normalized.roles[2]?.action).toBe("update");
    expect(normalized.roles[2]?.id).toBe("2021-example-widgets");
    expect(normalized.roles[2]?.bodyMode).toBe("append");

    // Entry 0: collision disambiguated, remapped role kept, invalid dropped + ambiguity added + needsRefinement=true
    const entry0 = normalized.entries[0];
    expect(entry0?.action).toBe("create");
    expect(entry0?.id).toBe("widget-migration-2");
    expect(entry0?.bodyMode).toBe("replace");
    expect(entry0?.frontmatter.roleIds).toEqual([
      "2021-example-widgets-2",
      "2021-example-widgets",
    ]);
    expect(
      entry0?.ambiguities?.some((a) => a.includes("nonexistent-role")),
    ).toBe(true);
    expect(entry0?.frontmatter.needsRefinement).toBe(true);

    // Entry 1: downgraded to create, fallback slug, all roleIds dropped (field omitted), needsRefinement=true
    const entry1 = normalized.entries[1];
    expect(entry1?.action).toBe("create");
    expect(entry1?.id).toBe("cache-stampede-postmortem");
    expect(entry1?.bodyMode).toBe("replace");
    expect(entry1?.frontmatter.roleIds).toBeUndefined();
    expect(entry1?.ambiguities?.some((a) => a.includes("ghost-role"))).toBe(
      true,
    );
    expect(entry1?.frontmatter.needsRefinement).toBe(true);
  });
});

describe("runBrainDump", () => {
  it("validates empty and oversized text inputs", async () => {
    const { store, repo } = await createTempExampleVault();
    const usageTracker = new UsageTracker({ store });
    const mockModel = new MockLanguageModelV4({
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
    });
    const llmRegistry = createMockRegistry(mockModel);

    await expect(
      runBrainDump({
        text: "   \n  ",
        vaultRepo: repo,
        llmRegistry,
        usageTracker,
      }),
    ).rejects.toThrow(BrainDumpInputError);

    await expect(
      runBrainDump({
        text: "a".repeat(MAX_BRAIN_DUMP_CHARS + 1),
        vaultRepo: repo,
        llmRegistry,
        usageTracker,
      }),
    ).rejects.toThrow(BrainDumpInputError);
  });

  it("returns validated normalized VaultChangeSet with append/replace updates and records usage", async () => {
    const { store, repo } = await createTempExampleVault();
    const usageTracker = new UsageTracker({ store });

    const mockPayload: VaultChangeSet = {
      roles: [
        {
          action: "update",
          id: "2021-example-widgets",
          frontmatter: {
            company: "Example Widget Corp",
            title: "Staff Software Engineer",
            startDate: "2021-03",
            skills: ["TypeScript", "Distributed Systems"],
          },
          bodyMode: "append",
          body: "- Mentored 4 senior engineers on incident response.",
          rationale: "Adds mentoring achievement to existing role",
        },
      ],
      entries: [
        {
          action: "update",
          id: "multi-region-failure",
          frontmatter: {
            title: "Multi-Region Failover Postmortem",
            kind: "failure",
            roleIds: ["2021-example-widgets"],
            dateFuzzy: "Q3 2022",
            needsRefinement: false,
          },
          bodyMode: "replace",
          body: "Resolved split-brain DNS failover in 18 minutes and added automated chaos drills.",
          rationale: "Fills in date and outcome for existing failure entry",
        },
        {
          action: "create",
          id: "search-indexing-overhaul",
          frontmatter: {
            title: "Search Indexing Overhaul",
            kind: "project",
            roleIds: ["2021-example-widgets", "unknown-role-id"],
            needsRefinement: false,
          },
          bodyMode: "append", // normalizer forces replace on create
          body: "Cut indexing latency by 60%.",
          rationale: "New project from brain dump",
        },
      ],
      notes: "Extracted 1 role update, 1 entry refinement, and 1 new entry.",
    };

    const mockModel = new MockLanguageModelV4({
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify(mockPayload) }],
        finishReason: { unified: "stop", raw: "end_turn" },
        usage: {
          inputTokens: {
            total: 1200,
            noCache: 1000,
            cacheRead: 200,
            cacheWrite: 0,
          },
          outputTokens: {
            total: 350,
            text: 350,
            reasoning: 0,
          },
        },
        warnings: [],
      }),
    });

    const llmRegistry = createMockRegistry(
      mockModel,
      "anthropic",
      "claude-haiku-4-5",
    );

    const result = await runBrainDump({
      text: "In Q3 2022 we fixed the multi-region failover in 18m. Also mentored 4 engineers and overhauled search indexing (-60% latency).",
      filename: "notes.md",
      hint: "Merge into existing 2021 role",
      vaultRepo: repo,
      llmRegistry,
      usageTracker,
    });

    // Verify system prompt starts with static full vault context
    const call = mockModel.doGenerateCalls[0];
    expect(call).toBeDefined();
    const systemMsg = call?.prompt.find((m) => m.role === "system");
    expect(
      systemMsg &&
        typeof systemMsg.content === "string" &&
        systemMsg.content.startsWith("# Career Vault (Full Context)"),
    ).toBe(true);

    // Verify normalized output
    expect(result.changeSet.roles[0]?.action).toBe("update");
    expect(result.changeSet.roles[0]?.bodyMode).toBe("append");

    expect(result.changeSet.entries[0]?.action).toBe("update");
    expect(result.changeSet.entries[0]?.bodyMode).toBe("replace");
    expect(result.changeSet.entries[0]?.frontmatter.needsRefinement).toBe(
      false,
    );

    const createdEntry = result.changeSet.entries[1];
    expect(createdEntry?.action).toBe("create");
    expect(createdEntry?.bodyMode).toBe("replace");
    expect(createdEntry?.frontmatter.roleIds).toEqual(["2021-example-widgets"]);
    expect(createdEntry?.frontmatter.needsRefinement).toBe(true);
    expect(
      createdEntry?.ambiguities?.some((a) => a.includes("unknown-role-id")),
    ).toBe(true);

    // Verify existing snapshot
    expect(result.existing.profile?.fullName).toBe("Samantha Example");
    expect(result.existing.rolesById["2021-example-widgets"]).toBeDefined();
    expect(result.existing.entriesById["multi-region-failure"]).toBeDefined();

    // Verify usage recorded
    expect(result.usage.role).toBe("intake");
    expect(result.usage.operation).toBe("brain-dump");
    expect(result.usage.inputTokens).toBe(1200);
    expect(result.usage.outputTokens).toBe(350);
    expect(result.usage.cachedInputTokens).toBe(200);
    expect(result.usage.estimatedCostUsd).not.toBeNull();

    const summary = await usageTracker.getSummary("all");
    expect(summary.totalCalls).toBe(1);
    expect(summary.recentEvents[0]?.id).toBe(result.usage.id);
  });
});

describe("runInterviewStream", () => {
  it("streams text, executes read_vault_item and stage_vault_changes without mutating disk, and records single usage event in messageMetadata", async () => {
    const { store, repo } = await createTempExampleVault();
    const usageTracker = new UsageTracker({ store });

    const originalEntryRaw = await store.read(
      "career/entries/multi-region-failure.md",
    );
    expect(originalEntryRaw).not.toBeNull();

    const stagedPayload: VaultChangeSet = {
      roles: [],
      entries: [
        {
          action: "update",
          id: "multi-region-failure",
          frontmatter: {
            title: "Multi-Region Failover Postmortem",
            kind: "failure",
            roleIds: ["2021-example-widgets", "bad-role-id"],
            dateFuzzy: "Late 2022",
            needsRefinement: false,
          },
          bodyMode: "replace",
          body: "Updated postmortem with resolved root cause and 18-minute recovery.",
          rationale: "Incorporates user clarification",
        },
        {
          action: "create",
          id: "widget-migration", // collides with existing -> should normalize to widget-migration-2
          frontmatter: {
            title: "Widget Migration Follow-up",
            kind: "project",
            roleIds: ["2021-example-widgets"],
            needsRefinement: false,
          },
          bodyMode: "append", // should normalize to replace
          body: "Follow-up phase.",
          rationale: "New follow-up project",
        },
      ],
    };

    let stepIndex = 0;
    const mockModel = new MockLanguageModelV4({
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
      doStream: async () => {
        stepIndex += 1;

        if (stepIndex === 1) {
          return {
            stream: simulateReadableStream({
              chunks: [
                {
                  type: "tool-call",
                  toolCallId: "call-read-1",
                  toolName: "read_vault_item",
                  input: JSON.stringify({
                    kind: "entry",
                    id: "multi-region-failure",
                  }),
                },
                {
                  type: "finish",
                  finishReason: { unified: "tool-calls", raw: "tool_use" },
                  usage: {
                    inputTokens: {
                      total: 500,
                      noCache: 500,
                      cacheRead: 0,
                      cacheWrite: 0,
                    },
                    outputTokens: { total: 40, text: 40, reasoning: 0 },
                  },
                },
              ],
            }),
          };
        }

        if (stepIndex === 2) {
          return {
            stream: simulateReadableStream({
              chunks: [
                {
                  type: "tool-call",
                  toolCallId: "call-stage-1",
                  toolName: "stage_vault_changes",
                  input: JSON.stringify(stagedPayload),
                },
                {
                  type: "finish",
                  finishReason: { unified: "tool-calls", raw: "tool_use" },
                  usage: {
                    inputTokens: {
                      total: 700,
                      noCache: 700,
                      cacheRead: 0,
                      cacheWrite: 0,
                    },
                    outputTokens: { total: 120, text: 120, reasoning: 0 },
                  },
                },
              ],
            }),
          };
        }

        return {
          stream: simulateReadableStream({
            chunks: [
              { type: "text-start", id: "txt-1" },
              {
                type: "text-delta",
                id: "txt-1",
                delta: "I've staged the refined entry. ",
              },
              {
                type: "text-delta",
                id: "txt-1",
                delta: "Did any other teams participate in the recovery?",
              },
              { type: "text-end", id: "txt-1" },
              {
                type: "finish",
                finishReason: { unified: "stop", raw: "end_turn" },
                usage: {
                  inputTokens: {
                    total: 900,
                    noCache: 900,
                    cacheRead: 0,
                    cacheWrite: 0,
                  },
                  outputTokens: { total: 30, text: 30, reasoning: 0 },
                },
              },
            ],
          }),
        };
      },
    });

    const llmRegistry = createMockRegistry(
      mockModel,
      "anthropic",
      "claude-haiku-4-5",
    );

    const messages: UIMessage[] = [
      {
        id: "msg-1",
        role: "user",
        parts: [
          {
            type: "text",
            text: "It happened in late 2022 and we recovered in 18 minutes.",
          },
        ],
      },
    ];

    const response = await runInterviewStream({
      messages,
      target: { kind: "entry", id: "multi-region-failure" },
      vaultRepo: repo,
      llmRegistry,
      usageTracker,
    });

    expect(response.status).toBe(200);
    const rawStream = await response.text();
    const chunks = parseSseJsonChunks(rawStream);

    // Verify system prompt started with compact manifest and included target details
    const firstCall = mockModel.doStreamCalls[0];
    const systemMsg = firstCall?.prompt.find((m) => m.role === "system");
    expect(
      systemMsg &&
        typeof systemMsg.content === "string" &&
        systemMsg.content.startsWith("# Career Vault (Compact Manifest)"),
    ).toBe(true);
    expect(
      systemMsg &&
        typeof systemMsg.content === "string" &&
        systemMsg.content.includes(
          "## Refinement Target (Entry: `multi-region-failure`)",
        ),
    ).toBe(true);

    // Verify read_vault_item tool output returned the full entry from disk
    const readOutputChunk = chunks.find(
      (c) =>
        c.type === "tool-output-available" && c.toolCallId === "call-read-1",
    );
    expect(readOutputChunk).toBeDefined();
    const readOutput = readOutputChunk?.output as {
      found: boolean;
      kind?: string;
      entry?: { id: string; body: string };
    };
    expect(readOutput.found).toBe(true);
    expect(readOutput.entry?.id).toBe("multi-region-failure");

    // Verify stage_vault_changes tool output was normalized
    const stageOutputChunk = chunks.find(
      (c) =>
        c.type === "tool-output-available" && c.toolCallId === "call-stage-1",
    );
    expect(stageOutputChunk).toBeDefined();
    const staged = stageOutputChunk?.output as VaultChangeSet;
    expect(staged.entries[0]?.frontmatter.roleIds).toEqual([
      "2021-example-widgets",
    ]);
    expect(staged.entries[0]?.frontmatter.needsRefinement).toBe(true);
    expect(staged.entries[1]?.id).toBe("widget-migration-2");
    expect(staged.entries[1]?.bodyMode).toBe("replace");

    // Verify assistant text streamed
    const textDeltas = chunks
      .filter((c) => c.type === "text-delta")
      .map((c) => String(c.delta ?? ""))
      .join("");
    expect(textDeltas).toContain("I've staged the refined entry.");

    // Verify disk was NOT mutated
    const afterEntryRaw = await store.read(
      "career/entries/multi-region-failure.md",
    );
    expect(afterEntryRaw).toBe(originalEntryRaw);
    expect(await store.read("career/entries/widget-migration-2.md")).toBeNull();

    // Verify finish chunk has messageMetadata.usage matching the single persisted UsageTracker event
    const finishChunk = chunks.find((c) => c.type === "finish");
    expect(finishChunk).toBeDefined();
    const metadataUsage = (
      finishChunk?.messageMetadata as
        | {
            usage?: {
              id: string;
              totalTokens: number;
              inputTokens: number;
              outputTokens: number;
            };
          }
        | undefined
    )?.usage;
    expect(metadataUsage).toBeDefined();
    expect(metadataUsage?.inputTokens).toBe(500 + 700 + 900);
    expect(metadataUsage?.outputTokens).toBe(40 + 120 + 30);

    const summary = await usageTracker.getSummary("all");
    expect(summary.totalCalls).toBe(1);
    expect(summary.recentEvents[0]?.id).toBe(metadataUsage?.id);
    expect(summary.recentEvents[0]?.operation).toBe("interviewer-turn");
    expect(summary.totalTokens).toBe(500 + 700 + 900 + 40 + 120 + 30);
  });
});
