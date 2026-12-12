import { cp, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LanguageModel, UIMessage } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { afterEach, describe, expect, it } from "vitest";
import { LocalFsVaultStore } from "../src/adapters/local-fs-vault-store";
import { createApp } from "../src/api/app";
import {
  createLlmRegistry,
  type LlmRegistry,
  type LlmRole,
  UsageTracker,
} from "../src/core/llm";
import type { PdfRenderer } from "../src/core/ports/pdf-renderer";
import { VaultRepository } from "../src/core/vault/repository";
import type { VaultChangeSet } from "../src/shared/schemas";

const EXAMPLE_DATA_DIR = path.resolve(process.cwd(), "data.example");
const MOCK_PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n%mock\n%%EOF\n");
const tempDirs: string[] = [];

const mockPdfRenderer: PdfRenderer = {
  async renderHtmlToPdf() {
    return { pdf: MOCK_PDF_BYTES, pageCount: 1 };
  },
};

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

async function createTempApp(options?: { llmRegistry?: LlmRegistry }) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tlcv-api-phase2-"));
  tempDirs.push(dir);
  await cp(EXAMPLE_DATA_DIR, dir, { recursive: true });

  const store = new LocalFsVaultStore(dir);
  const vaultRepo = new VaultRepository(store);
  const usageTracker = new UsageTracker({ store, monthlyBudgetUsd: 5 });
  const app = createApp({
    vaultRepo,
    pdfRenderer: mockPdfRenderer,
    llmRegistry: options?.llmRegistry,
    usageTracker,
    dataDir: dir,
  });

  return { dir, store, vaultRepo, usageTracker, app };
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

describe("Phase 2 Vault CRUD API", () => {
  it("supports GET and PUT /api/vault/profile with validation", async () => {
    const { app } = await createTempApp();

    const getRes = await app.request("/api/vault/profile");
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as {
      profile: { fullName: string; email: string } | null;
      warning?: unknown;
    };
    expect(getBody.profile?.fullName).toBe("Samantha Example");
    expect(getBody.warning).toBeUndefined();

    const badJsonRes = await app.request("/api/vault/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: "{bad",
    });
    expect(badJsonRes.status).toBe(400);

    const badPayloadRes = await app.request("/api/vault/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName: "", email: "not-an-email" }),
    });
    expect(badPayloadRes.status).toBe(400);

    const putRes = await app.request("/api/vault/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fullName: "Samantha Updated",
        email: "samantha.updated@example.com",
        location: "Seattle, WA",
      }),
    });
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as {
      profile: { fullName: string; email: string; location: string };
    };
    expect(putBody.profile.fullName).toBe("Samantha Updated");

    const verifyRes = await app.request("/api/vault/profile");
    const verifyBody = (await verifyRes.json()) as {
      profile: { fullName: string; email: string; location: string } | null;
    };
    expect(verifyBody.profile?.fullName).toBe("Samantha Updated");
    expect(verifyBody.profile?.location).toBe("Seattle, WA");
  });

  it("supports full roles CRUD lifecycle, linkedEntryCount, duplicate 409, missing 404, and cleanReferences=true", async () => {
    const { app } = await createTempApp();

    // List roles with linkedEntryCount
    const listRes = await app.request("/api/vault/roles");
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      roles: Array<{ id: string; linkedEntryCount: number }>;
      warnings: unknown[];
    };
    const widgetsRole = listBody.roles.find(
      (r) => r.id === "2021-example-widgets",
    );
    expect(widgetsRole).toBeDefined();
    expect(widgetsRole?.linkedEntryCount).toBeGreaterThanOrEqual(1);
    expect(listBody.warnings).toEqual([]);

    // GET single role + referencingEntries
    const getRes = await app.request("/api/vault/roles/2021-example-widgets");
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as {
      role: { id: string; frontmatter: { company: string } };
      referencingEntries: Array<{ id: string; title: string }>;
    };
    expect(getBody.role.id).toBe("2021-example-widgets");
    expect(getBody.referencingEntries.length).toBeGreaterThanOrEqual(1);

    // Invalid slug & missing role
    expect((await app.request("/api/vault/roles/INVALID!")).status).toBe(400);
    expect((await app.request("/api/vault/roles/does-not-exist")).status).toBe(
      404,
    );

    // POST create role
    const newRolePayload = {
      id: "2024-acme-cloud",
      frontmatter: {
        company: "Acme Cloud",
        title: "Principal Engineer",
        startDate: "2024-01",
      },
      body: "Led platform reliability initiatives.",
    };
    const createRes = await app.request("/api/vault/roles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newRolePayload),
    });
    expect(createRes.status).toBe(201);
    const createBody = (await createRes.json()) as {
      role: { id: string; frontmatter: { company: string }; body: string };
    };
    expect(createBody.role.id).toBe("2024-acme-cloud");

    // Duplicate POST -> 409
    const dupRes = await app.request("/api/vault/roles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newRolePayload),
    });
    expect(dupRes.status).toBe(409);

    // Invalid POST -> 400
    const badCreateRes = await app.request("/api/vault/roles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "Bad_Slug!",
        frontmatter: { company: "X", title: "Y", startDate: "2024" },
        body: "",
      }),
    });
    expect(badCreateRes.status).toBe(400);

    // PUT update existing role
    const putRes = await app.request("/api/vault/roles/2024-acme-cloud", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        frontmatter: {
          company: "Acme Cloud Inc.",
          title: "Distinguished Engineer",
          startDate: "2024-01",
        },
        body: "Updated body.",
      }),
    });
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as {
      role: { frontmatter: { title: string } };
    };
    expect(putBody.role.frontmatter.title).toBe("Distinguished Engineer");

    // PUT missing role -> 404
    const putMissingRes = await app.request("/api/vault/roles/missing-role", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        frontmatter: {
          company: "Acme",
          title: "Eng",
          startDate: "2024-01",
        },
        body: "",
      }),
    });
    expect(putMissingRes.status).toBe(404);

    // Create an entry referencing 2024-acme-cloud so we can test cleanReferences=true
    const linkedEntryRes = await app.request("/api/vault/entries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "acme-reliability-win",
        frontmatter: {
          title: "Acme Reliability Win",
          kind: "achievement",
          roleIds: ["2024-acme-cloud", "2021-example-widgets"],
          needsRefinement: false,
        },
        body: "Cut p99 latency in half.",
      }),
    });
    expect(linkedEntryRes.status).toBe(201);

    // DELETE missing role -> 404
    expect(
      (
        await app.request("/api/vault/roles/missing-role", {
          method: "DELETE",
        })
      ).status,
    ).toBe(404);

    // DELETE with cleanReferences=true
    const deleteRes = await app.request(
      "/api/vault/roles/2024-acme-cloud?cleanReferences=true",
      { method: "DELETE" },
    );
    expect(deleteRes.status).toBe(200);
    const deleteBody = (await deleteRes.json()) as {
      deleted: boolean;
      cleanedEntryIds: string[];
    };
    expect(deleteBody).toEqual({
      deleted: true,
      cleanedEntryIds: ["acme-reliability-win"],
    });

    // Confirm role is deleted and entry reference was cleaned
    expect((await app.request("/api/vault/roles/2024-acme-cloud")).status).toBe(
      404,
    );
    const entryAfterDelete = (await (
      await app.request("/api/vault/entries/acme-reliability-win")
    ).json()) as { entry: { frontmatter: { roleIds?: string[] } } };
    expect(entryAfterDelete.entry.frontmatter.roleIds).toEqual([
      "2021-example-widgets",
    ]);
  });

  it("supports full entries CRUD lifecycle and query filters", async () => {
    const { app } = await createTempApp();

    // Filter by needsRefinement=true
    const refineRes = await app.request(
      "/api/vault/entries?needsRefinement=true",
    );
    expect(refineRes.status).toBe(200);
    const refineBody = (await refineRes.json()) as {
      entries: Array<{ id: string; frontmatter: { needsRefinement: boolean } }>;
    };
    expect(
      refineBody.entries.some((e) => e.id === "multi-region-failure"),
    ).toBe(true);
    expect(
      refineBody.entries.every((e) => e.frontmatter.needsRefinement === true),
    ).toBe(true);

    // Filter by kind and roleId
    const filteredRes = await app.request(
      "/api/vault/entries?kind=artifact&roleId=2021-example-widgets",
    );
    expect(filteredRes.status).toBe(200);
    const filteredBody = (await filteredRes.json()) as {
      entries: Array<{
        id: string;
        frontmatter: { kind?: string; roleIds?: string[] };
      }>;
    };
    expect(filteredBody.entries.length).toBeGreaterThanOrEqual(1);
    for (const entry of filteredBody.entries) {
      expect(entry.frontmatter.kind).toBe("artifact");
      expect(entry.frontmatter.roleIds).toContain("2021-example-widgets");
    }

    // Invalid needsRefinement query -> 400
    expect(
      (await app.request("/api/vault/entries?needsRefinement=maybe")).status,
    ).toBe(400);

    // POST create entry
    const createRes = await app.request("/api/vault/entries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "new-architecture-story",
        frontmatter: {
          title: "New Architecture Story",
          kind: "project",
          roleIds: ["2021-example-widgets"],
          needsRefinement: false,
        },
        body: "Designed an event-driven pipeline.",
      }),
    });
    expect(createRes.status).toBe(201);

    // Duplicate POST -> 409
    const dupRes = await app.request("/api/vault/entries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "new-architecture-story",
        frontmatter: {
          title: "Duplicate",
          needsRefinement: false,
        },
        body: "",
      }),
    });
    expect(dupRes.status).toBe(409);

    // PUT update entry
    const putRes = await app.request(
      "/api/vault/entries/new-architecture-story",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          frontmatter: {
            title: "Updated Architecture Story",
            kind: "achievement",
            needsRefinement: true,
          },
          body: "Expanded narrative.",
        }),
      },
    );
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as {
      entry: { frontmatter: { title: string; needsRefinement: boolean } };
    };
    expect(putBody.entry.frontmatter.title).toBe("Updated Architecture Story");
    expect(putBody.entry.frontmatter.needsRefinement).toBe(true);

    // PUT missing -> 404, invalid slug -> 400
    expect(
      (
        await app.request("/api/vault/entries/missing-entry", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            frontmatter: { title: "X" },
            body: "",
          }),
        })
      ).status,
    ).toBe(404);
    expect((await app.request("/api/vault/entries/BAD_SLUG")).status).toBe(400);

    // DELETE entry
    const delRes = await app.request(
      "/api/vault/entries/new-architecture-story",
      { method: "DELETE" },
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true });
    expect(
      (await app.request("/api/vault/entries/new-architecture-story")).status,
    ).toBe(404);
    expect(
      (
        await app.request("/api/vault/entries/new-architecture-story", {
          method: "DELETE",
        })
      ).status,
    ).toBe(404);
  });
});

describe("Phase 2 Raw Career File Repair & Apply API", () => {
  it("supports GET/PUT /api/vault/raw repair workflow and rejects disallowed paths", async () => {
    const { app, store } = await createTempApp();
    const brokenPath = "career/entries/broken-story.md";

    await store.write(
      brokenPath,
      "---\ntitle: [unterminated\n---\nSome body\n",
    );

    // Structured GET returns 422 with path for malformed file
    const brokenStructuredRes = await app.request(
      "/api/vault/entries/broken-story",
    );
    expect(brokenStructuredRes.status).toBe(422);
    const brokenStructuredBody = (await brokenStructuredRes.json()) as {
      error: string;
      path: string;
    };
    expect(brokenStructuredBody.path).toBe(brokenPath);

    // Disallowed paths return 400
    expect((await app.request("/api/vault/raw")).status).toBe(400);
    expect(
      (await app.request("/api/vault/raw?path=rulesets/default.yaml")).status,
    ).toBe(400);
    expect(
      (await app.request("/api/vault/raw?path=../package.json")).status,
    ).toBe(400);
    expect(
      (
        await app.request("/api/vault/raw", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            path: "outputs/sample-full/cv.json",
            content: "{}",
          }),
        })
      ).status,
    ).toBe(400);

    // Missing valid career path -> 404
    expect(
      (await app.request("/api/vault/raw?path=career/entries/nope.md")).status,
    ).toBe(404);

    // Read raw malformed file
    const getRawRes = await app.request(
      `/api/vault/raw?path=${encodeURIComponent(brokenPath)}`,
    );
    expect(getRawRes.status).toBe(200);
    const getRawBody = (await getRawRes.json()) as {
      path: string;
      content: string;
    };
    expect(getRawBody.path).toBe(brokenPath);
    expect(getRawBody.content).toContain("[unterminated");

    // Write still-invalid content -> 200 with valid: false + warning
    const stillBrokenRes = await app.request("/api/vault/raw", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: brokenPath,
        content: "---\nkind: project\n---\nMissing title\n",
      }),
    });
    expect(stillBrokenRes.status).toBe(200);
    const stillBrokenBody = (await stillBrokenRes.json()) as {
      path: string;
      valid: boolean;
      warning?: { path: string; message: string };
    };
    expect(stillBrokenBody.valid).toBe(false);
    expect(stillBrokenBody.warning?.path).toBe(brokenPath);

    // Repair file -> 200 with valid: true
    const repairRes = await app.request("/api/vault/raw", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: brokenPath,
        content:
          "---\ntitle: Repaired Story\nkind: anecdote\nneedsRefinement: false\n---\nAll fixed.\n",
      }),
    });
    expect(repairRes.status).toBe(200);
    const repairBody = (await repairRes.json()) as {
      path: string;
      valid: boolean;
      warning?: unknown;
    };
    expect(repairBody.valid).toBe(true);
    expect(repairBody.warning).toBeUndefined();

    // Structured GET now succeeds
    const fixedStructuredRes = await app.request(
      "/api/vault/entries/broken-story",
    );
    expect(fixedStructuredRes.status).toBe(200);
    const fixedBody = (await fixedStructuredRes.json()) as {
      entry: { id: string; frontmatter: { title: string } };
    };
    expect(fixedBody.entry.frontmatter.title).toBe("Repaired Story");
  });

  it("applies multi-item staged changes via POST /api/vault/apply and rejects collisions with 409", async () => {
    const { app } = await createTempApp();

    const applyRes = await app.request("/api/vault/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        profile: {
          fullName: "Samantha Applied",
          email: "samantha.applied@example.com",
        },
        roles: [
          {
            action: "create",
            id: "2024-orbital-systems",
            frontmatter: {
              company: "Orbital Systems",
              title: "Staff Engineer",
              startDate: "2024-02",
            },
            body: "Built telemetry pipelines.",
          },
          {
            action: "update",
            id: "2021-example-widgets",
            frontmatter: {
              company: "Example Widget Corp",
              title: "Staff Software Engineer",
              startDate: "2021-03",
            },
            bodyMode: "append",
            body: "- Mentored 4 engineers across teams.",
          },
        ],
        entries: [
          {
            action: "create",
            id: "telemetry-pipeline-launch",
            frontmatter: {
              title: "Telemetry Pipeline Launch",
              kind: "project",
              roleIds: ["2024-orbital-systems"],
              needsRefinement: false,
            },
            body: "Shipped real-time telemetry ingestion.",
          },
        ],
      }),
    });
    expect(applyRes.status).toBe(200);
    const applyBody = (await applyRes.json()) as {
      applied: {
        profileUpdated: boolean;
        rolesCreated: string[];
        rolesUpdated: string[];
        entriesCreated: string[];
        entriesUpdated: string[];
      };
      summary: { roleCount: number; entryCount: number };
    };
    expect(applyBody.applied).toEqual({
      profileUpdated: true,
      rolesCreated: ["2024-orbital-systems"],
      rolesUpdated: ["2021-example-widgets"],
      entriesCreated: ["telemetry-pipeline-launch"],
      entriesUpdated: [],
    });
    expect(applyBody.summary.roleCount).toBeGreaterThanOrEqual(3);

    // Collision on create -> 409
    const collisionRes = await app.request("/api/vault/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roles: [
          {
            action: "create",
            id: "2024-orbital-systems",
            frontmatter: {
              company: "Orbital Systems",
              title: "Staff Engineer",
              startDate: "2024-02",
            },
            body: "Duplicate",
          },
        ],
      }),
    });
    expect(collisionRes.status).toBe(409);

    // Update missing item -> 404
    const missingUpdateRes = await app.request("/api/vault/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entries: [
          {
            action: "update",
            id: "nonexistent-entry",
            frontmatter: {
              title: "Nope",
              needsRefinement: false,
            },
            body: "Nope",
          },
        ],
      }),
    });
    expect(missingUpdateRes.status).toBe(404);
  });
});

describe("Phase 2 LLM Status, Usage & Intake API", () => {
  it("returns unconfigured status and 503 on intake routes when LLM is not configured", async () => {
    const { app } = await createTempApp({
      llmRegistry: createLlmRegistry({}),
    });

    const statusRes = await app.request("/api/llm/status");
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      roles: Record<LlmRole, { configured: boolean; reason?: string }>;
    };
    expect(statusBody.roles.intake.configured).toBe(false);
    expect(statusBody.roles.draft.configured).toBe(false);
    expect(statusBody.roles.judge.configured).toBe(false);

    // Usage range validation
    expect((await app.request("/api/llm/usage?range=invalid")).status).toBe(
      400,
    );
    const usageRes = await app.request("/api/llm/usage");
    expect(usageRes.status).toBe(200);
    const usageBody = (await usageRes.json()) as {
      range: string;
      totalCalls: number;
    };
    expect(usageBody.range).toBe("month");
    expect(usageBody.totalCalls).toBe(0);

    // Brain-dump -> 503 when unconfigured
    const bdRes = await app.request("/api/intake/brain-dump", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Shipped a new feature at Acme." }),
    });
    expect(bdRes.status).toBe(503);
    const bdBody = (await bdRes.json()) as {
      error: string;
      role: string;
      reason: string;
    };
    expect(bdBody.role).toBe("intake");
    expect(bdBody.reason.length).toBeGreaterThan(0);

    // Interview -> 503 when unconfigured
    const ivRes = await app.request("/api/intake/interview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [
          {
            id: "m1",
            role: "user",
            parts: [{ type: "text", text: "Hello" }],
          },
        ],
      }),
    });
    expect(ivRes.status).toBe(503);
    const ivBody = (await ivRes.json()) as {
      error: string;
      role: string;
      reason: string;
    };
    expect(ivBody.role).toBe("intake");
    expect(ivBody.reason.length).toBeGreaterThan(0);

    // Invalid payloads -> 400
    expect(
      (
        await app.request("/api/intake/brain-dump", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: "   " }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request("/api/intake/interview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: [] }),
        })
      ).status,
    ).toBe(400);
  });

  it("handles mocked brain-dump and streaming interview and aggregates usage via GET /api/llm/usage", async () => {
    const brainDumpChangeSet: VaultChangeSet = {
      roles: [],
      entries: [
        {
          action: "create",
          id: "zero-downtime-db-upgrade",
          frontmatter: {
            title: "Zero-Downtime Database Upgrade",
            kind: "project",
            roleIds: ["2021-example-widgets"],
            needsRefinement: false,
          },
          bodyMode: "replace",
          body: "Upgraded Postgres with zero downtime.",
          rationale: "Extracted from brain-dump notes",
        },
      ],
    };

    const mockModel = new MockLanguageModelV4({
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify(brainDumpChangeSet) }],
        finishReason: { unified: "stop", raw: "end_turn" },
        usage: {
          inputTokens: {
            total: 1000,
            noCache: 1000,
            cacheRead: 0,
            cacheWrite: 0,
          },
          outputTokens: { total: 250, text: 250, reasoning: 0 },
        },
        warnings: [],
      }),
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "text-start", id: "t1" },
            {
              type: "text-delta",
              id: "t1",
              delta: "Tell me more about the measurable outcome.",
            },
            { type: "text-end", id: "t1" },
            {
              type: "finish",
              finishReason: { unified: "stop", raw: "end_turn" },
              usage: {
                inputTokens: {
                  total: 600,
                  noCache: 600,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 80, text: 80, reasoning: 0 },
              },
            },
          ],
        }),
      }),
    });

    const { app } = await createTempApp({
      llmRegistry: createMockRegistry(
        mockModel,
        "anthropic",
        "claude-haiku-4-5",
      ),
    });

    // 1. Status shows configured
    const statusRes = await app.request("/api/llm/status");
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      roles: Record<LlmRole, { configured: boolean; modelId?: string }>;
    };
    expect(statusBody.roles.intake.configured).toBe(true);
    expect(statusBody.roles.intake.modelId).toBe("claude-haiku-4-5");

    // 2. Brain-dump succeeds and returns usage
    const bdRes = await app.request("/api/intake/brain-dump", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "Upgraded Postgres with zero downtime at Example Widget Corp.",
        filename: "notes.md",
      }),
    });
    expect(bdRes.status).toBe(200);
    const bdBody = (await bdRes.json()) as {
      changeSet: VaultChangeSet;
      existing: { profile: { fullName: string } | null };
      usage: {
        operation: string;
        inputTokens: number;
        outputTokens: number;
        estimatedCostUsd: number | null;
      };
    };
    expect(bdBody.changeSet.entries[0]?.id).toBe("zero-downtime-db-upgrade");
    expect(bdBody.existing.profile?.fullName).toBe("Samantha Example");
    expect(bdBody.usage.operation).toBe("brain-dump");
    expect(bdBody.usage.inputTokens).toBe(1000);
    expect(bdBody.usage.outputTokens).toBe(250);
    expect(bdBody.usage.estimatedCostUsd).not.toBeNull();

    // 3. Interview streams SSE response and records usage
    const messages: UIMessage[] = [
      {
        id: "user-1",
        role: "user",
        parts: [{ type: "text", text: "I led a multi-region failover." }],
      },
    ];
    const ivRes = await app.request("/api/intake/interview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages,
        target: { kind: "entry", id: "multi-region-failure" },
      }),
    });
    expect(ivRes.status).toBe(200);
    const rawStream = await ivRes.text();
    const chunks = parseSseJsonChunks(rawStream);
    const text = chunks
      .filter((c) => c.type === "text-delta")
      .map((c) => String(c.delta ?? ""))
      .join("");
    expect(text).toContain("measurable outcome");
    const finishChunk = chunks.find((c) => c.type === "finish");
    expect(finishChunk?.messageMetadata).toBeDefined();

    // 4. GET /api/llm/usage aggregates both calls
    const usageAllRes = await app.request("/api/llm/usage?range=all");
    expect(usageAllRes.status).toBe(200);
    const usageAll = (await usageAllRes.json()) as {
      range: string;
      totalCalls: number;
      inputTokens: number;
      outputTokens: number;
      byOperation: Record<string, { calls: number }>;
      budget: { status: string; monthlyLimitUsd?: number };
    };
    expect(usageAll.range).toBe("all");
    expect(usageAll.totalCalls).toBe(2);
    expect(usageAll.inputTokens).toBe(1600);
    expect(usageAll.outputTokens).toBe(330);
    expect(usageAll.byOperation["brain-dump"]?.calls).toBe(1);
    expect(usageAll.byOperation["interviewer-turn"]?.calls).toBe(1);
    expect(usageAll.budget.status).toBe("ok");
    expect(usageAll.budget.monthlyLimitUsd).toBe(5);

    const usageTodayRes = await app.request("/api/llm/usage?range=today");
    expect(usageTodayRes.status).toBe(200);
    const usageToday = (await usageTodayRes.json()) as { totalCalls: number };
    expect(usageToday.totalCalls).toBe(2);
  });
});
