import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LocalFsVaultStore } from "../src/adapters/local-fs-vault-store";
import {
  assertAllowedCareerPath,
  InvalidCareerPathError,
  SlugCollisionError,
  VaultItemNotFoundError,
  VaultRepository,
} from "../src/core/vault/repository";
import {
  mergeProfilePatch,
  resolveUpdatedBody,
} from "../src/shared/profile-merge";
import {
  LlmUsageEventSchema,
  LlmUsageSummarySchema,
  type Profile,
  SlugSchema,
  VaultChangeSetSchema,
} from "../src/shared/schemas";
import {
  ensureUniqueSlug,
  slugify,
  suggestEntrySlug,
  suggestRoleSlug,
} from "../src/shared/slug";

const tempDirs: string[] = [];

async function createTempVault(): Promise<{
  store: LocalFsVaultStore;
  repo: VaultRepository;
}> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tlcv-vault-p2-test-"));
  tempDirs.push(dir);
  const store = new LocalFsVaultStore(dir);
  const repo = new VaultRepository(store);
  return { store, repo };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Slug helpers", () => {
  it("slugify normalizes accents, punctuation, length, and empty inputs", () => {
    expect(slugify("Café & Résumé — Senior Engineer!")).toBe(
      "cafe-resume-senior-engineer",
    );
    expect(slugify("   ---Hello___World---   ")).toBe("hello-world");
    expect(slugify("!!!")).toBe("item");
    expect(slugify("")).toBe("item");

    const longInput = `${"a".repeat(79)}-word-that-exceeds-eighty-chars`;
    const truncated = slugify(longInput);
    expect(truncated.length).toBeLessThanOrEqual(80);
    expect(truncated.endsWith("-")).toBe(false);
    expect(SlugSchema.safeParse(truncated).success).toBe(true);
  });

  it("suggestRoleSlug prefixes leading 4-digit year when present", () => {
    expect(suggestRoleSlug("2021-03", "Example Widget Corp")).toBe(
      "2021-example-widget-corp",
    );
    expect(suggestRoleSlug("2019", "Ångström Labs")).toBe("2019-angstrom-labs");
    expect(suggestRoleSlug("unknown", "Example Widget Corp")).toBe(
      "example-widget-corp",
    );
  });

  it("suggestEntrySlug and ensureUniqueSlug produce deterministic unique slugs", () => {
    expect(suggestEntrySlug("Multi-Region Failover (2024)")).toBe(
      "multi-region-failover-2024",
    );

    const existing = new Set([
      "migration-story",
      "migration-story-2",
      "migration-story-3",
    ]);
    expect(ensureUniqueSlug("brand-new", existing)).toBe("brand-new");
    expect(ensureUniqueSlug("migration-story", existing)).toBe(
      "migration-story-4",
    );
  });
});

describe("Profile merge and bodyMode resolution", () => {
  it("merges scalars and deduplicates links, education, certifications, and skills", () => {
    const existing: Profile = {
      fullName: "Ada Example",
      email: "ada@example.com",
      location: "London, UK",
      links: [{ label: "GitHub", url: "https://github.com/ada" }],
      education: [
        {
          degree: "BSc Computer Science",
          institution: "Example University",
          dateRange: "2014–2018",
        },
      ],
      certifications: [
        {
          name: "AWS Solutions Architect",
          issuer: "Amazon",
          date: "2022",
        },
      ],
      skills: [
        {
          category: "Languages",
          items: ["TypeScript", "Go"],
        },
      ],
    };

    const result = mergeProfilePatch(existing, {
      location: "Berlin, Germany",
      phone: "+49 555 0100",
      links: [
        { label: "GH Duplicate", url: " HTTPS://GITHUB.COM/ADA " },
        { label: "Website", url: "https://ada.example.dev" },
      ],
      education: [
        {
          degree: "bsc computer science",
          institution: "EXAMPLE UNIVERSITY",
        },
        {
          degree: "MSc Distributed Systems",
          institution: "Tech Institute",
        },
      ],
      certifications: [
        { name: "aws solutions architect", issuer: "amazon" },
        { name: "CKA", issuer: "CNCF" },
      ],
      skills: [
        { category: "languages", items: ["typescript", "Rust"] },
        { category: "Cloud", items: ["AWS", "Kubernetes"] },
      ],
    });

    expect(result.complete).toBe(true);
    expect(result.profile).toBeDefined();
    expect(result.profile?.fullName).toBe("Ada Example");
    expect(result.profile?.location).toBe("Berlin, Germany");
    expect(result.profile?.phone).toBe("+49 555 0100");
    expect(result.profile?.links).toEqual([
      { label: "GitHub", url: "https://github.com/ada" },
      { label: "Website", url: "https://ada.example.dev" },
    ]);
    expect(result.profile?.education).toHaveLength(2);
    expect(result.profile?.certifications).toHaveLength(2);
    expect(result.profile?.skills).toEqual([
      { category: "Languages", items: ["TypeScript", "Go", "Rust"] },
      { category: "Cloud", items: ["AWS", "Kubernetes"] },
    ]);
  });

  it("marks incomplete when creating from null without required fields", () => {
    const incomplete = mergeProfilePatch(null, { fullName: "Ada Example" });
    expect(incomplete.complete).toBe(false);
    expect(incomplete.profile).toBeUndefined();
    expect(incomplete.merged.fullName).toBe("Ada Example");

    const complete = mergeProfilePatch(null, {
      fullName: "Ada Example",
      email: "ada@example.com",
    });
    expect(complete.complete).toBe(true);
    expect(complete.profile?.email).toBe("ada@example.com");
  });

  it("resolveUpdatedBody handles replace and append edge cases", () => {
    expect(resolveUpdatedBody("Old body", "New body", "replace")).toBe(
      "New body",
    );
    expect(resolveUpdatedBody("Old body\n\n", "\nNew bullet", "append")).toBe(
      "Old body\n\nNew bullet",
    );
    expect(resolveUpdatedBody("   ", "New body", "append")).toBe("New body");
    expect(resolveUpdatedBody("Old body", "   ", "append")).toBe("Old body");
  });
});

describe("Phase 2 intake and usage schemas", () => {
  it("validates VaultChangeSetSchema defaults and LlmUsage schemas", () => {
    const changeSet = VaultChangeSetSchema.parse({
      roles: [
        {
          action: "create",
          id: "2024-acme",
          frontmatter: {
            company: "Acme",
            title: "Staff Engineer",
            startDate: "2024-01",
          },
          body: "Built things.",
          rationale: "New role from notes",
        },
      ],
    });
    expect(changeSet.roles[0]?.bodyMode).toBe("replace");
    expect(changeSet.entries).toEqual([]);

    const event = LlmUsageEventSchema.parse({
      id: "evt-1",
      timestamp: "2026-12-12T10:00:00Z",
      role: "intake",
      operation: "brain-dump",
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
      inputTokens: 1200,
      outputTokens: 350,
      cachedInputTokens: 200,
      totalTokens: 1550,
      estimatedCostUsd: 0.0025,
      costSource: "estimated",
      durationMs: 840,
    });
    const summary = LlmUsageSummarySchema.parse({
      range: "month",
      totalCalls: 1,
      inputTokens: 1200,
      outputTokens: 350,
      cachedInputTokens: 200,
      totalTokens: 1550,
      estimatedCostUsd: 0.0025,
      hasUnpricedCalls: false,
      byRole: {},
      byModel: {},
      byOperation: {},
      recentEvents: [event],
      budget: {
        monthlyLimitUsd: 10,
        monthSpendUsd: 0.0025,
        percentUsed: 0.025,
        status: "ok",
      },
    });
    expect(summary.recentEvents).toHaveLength(1);
  });
});

describe("VaultRepository Phase 2 extensions", () => {
  it("getStore exposes the underlying VaultStore", async () => {
    const { store, repo } = await createTempVault();
    expect(repo.getStore()).toBe(store);
  });

  it("safe listing methods return sorted valid items plus warnings for malformed files", async () => {
    const { store, repo } = await createTempVault();

    // Malformed profile
    await store.write(
      "career/profile.yaml",
      "fullName: Broken\nemail: not-an-email\n",
    );
    const profileRes = await repo.getProfileSafe();
    expect(profileRes.profile).toBeNull();
    expect(profileRes.warning?.path).toBe("career/profile.yaml");

    // Valid roles + malformed role
    await repo.saveRole(
      "2020-beta",
      { company: "Beta", title: "Eng", startDate: "2020-05" },
      "Beta body\n",
    );
    await repo.saveRole(
      "2023-zeta",
      { company: "Zeta", title: "Lead", startDate: "2023-01" },
      "Zeta body\n",
    );
    await repo.saveRole(
      "2023-alpha",
      { company: "Alpha", title: "Lead", startDate: "2023-01" },
      "Alpha body\n",
    );
    await store.write("career/roles/broken-role.md", "missing frontmatter");

    const rolesRes = await repo.listRolesSafe();
    expect(rolesRes.roles.map((r) => r.id)).toEqual([
      "2023-alpha",
      "2023-zeta",
      "2020-beta",
    ]);
    expect(rolesRes.warnings).toHaveLength(1);
    expect(rolesRes.warnings[0]?.path).toBe("career/roles/broken-role.md");

    // Valid entries + malformed entry
    await repo.saveEntry(
      "zeta-story",
      { title: "Zeta Story", needsRefinement: true },
      "Needs details\n",
    );
    await repo.saveEntry(
      "alpha-story",
      { title: "Alpha Story", needsRefinement: false },
      "Complete\n",
    );
    await store.write(
      "career/entries/broken-entry.md",
      "---\ntitle: [unclosed\n---\nBody\n",
    );

    const entriesRes = await repo.listEntriesSafe();
    expect(entriesRes.entries.map((e) => e.id)).toEqual([
      "alpha-story",
      "zeta-story",
    ]);
    expect(entriesRes.warnings).toHaveLength(1);
    expect(entriesRes.warnings[0]?.path).toBe("career/entries/broken-entry.md");

    const summary = await repo.loadVaultSummary();
    expect(summary.entryCount).toBe(2);
    expect(summary.needsRefinementCount).toBe(1);
  });

  it("enforces strict career/ allowlist on raw file read/write and returns live validation feedback", async () => {
    const { repo } = await createTempVault();

    const disallowedPaths = [
      "../etc/passwd",
      "career/../rulesets/default.yaml",
      "rulesets/default.yaml",
      "outputs/sample/cv.json",
      "career/roles/UPPERCASE.md",
      "career/roles/nested/slug.md",
      "career/entries/bad_slug.md",
      "career/roles\\2024-acme.md",
      "career/profile.yaml\0.txt",
      "career/unknown.yaml",
    ];

    for (const badPath of disallowedPaths) {
      expect(() => assertAllowedCareerPath(badPath)).toThrow(
        InvalidCareerPathError,
      );
      await expect(repo.readRawCareerFile(badPath)).rejects.toThrow(
        InvalidCareerPathError,
      );
      await expect(repo.writeRawCareerFile(badPath, "x")).rejects.toThrow(
        InvalidCareerPathError,
      );
    }

    // Write malformed raw role, then repair it
    const badSave = await repo.writeRawCareerFile(
      "career/roles/2024-acme.md",
      "---\ncompany: Acme\n---\nMissing title and startDate\n",
    );
    expect(badSave.valid).toBe(false);
    expect(badSave.warning?.path).toBe("career/roles/2024-acme.md");

    const raw = await repo.readRawCareerFile("career/roles/2024-acme.md");
    expect(raw).toContain("Missing title and startDate");

    const goodSave = await repo.writeRawCareerFile(
      "career/roles/2024-acme.md",
      "---\ncompany: Acme\ntitle: Engineer\nstartDate: '2024-01'\n---\nRepaired.\n",
    );
    expect(goodSave).toEqual({ valid: true });

    // Profile raw validation
    const badProfile = await repo.writeRawCareerFile(
      "career/profile.yaml",
      "fullName: Ada\nemail: invalid\n",
    );
    expect(badProfile.valid).toBe(false);

    const goodProfile = await repo.writeRawCareerFile(
      "career/profile.yaml",
      "fullName: Ada\nemail: ada@example.com\n",
    );
    expect(goodProfile).toEqual({ valid: true });
  });

  it("finds referencing entries and cleans references optionally when deleting a role", async () => {
    const { repo } = await createTempVault();

    await repo.saveRole(
      "2021-acme",
      { company: "Acme", title: "Senior Eng", startDate: "2021-01" },
      "Role 1\n",
    );
    await repo.saveRole(
      "2023-beta",
      { company: "Beta", title: "Staff Eng", startDate: "2023-01" },
      "Role 2\n",
    );
    await repo.saveEntry(
      "solo-ref",
      { title: "Solo Ref", roleIds: ["2021-acme"], needsRefinement: false },
      "Body 1\n",
    );
    await repo.saveEntry(
      "multi-ref",
      {
        title: "Multi Ref",
        roleIds: ["2021-acme", "2023-beta"],
        needsRefinement: false,
      },
      "Body 2\n",
    );

    const refs = await repo.findEntriesReferencingRole("2021-acme");
    expect(refs).toEqual([
      { id: "multi-ref", title: "Multi Ref" },
      { id: "solo-ref", title: "Solo Ref" },
    ]);

    // Delete without cleaning references
    const keepResult = await repo.deleteRole("2023-beta", {
      cleanReferences: false,
    });
    expect(keepResult.cleanedEntryIds).toEqual([]);
    expect((await repo.getEntry("multi-ref"))?.frontmatter.roleIds).toEqual([
      "2021-acme",
      "2023-beta",
    ]);

    // Delete with cleaning references
    const cleanResult = await repo.deleteRole("2021-acme", {
      cleanReferences: true,
    });
    expect(cleanResult.cleanedEntryIds).toEqual(["multi-ref", "solo-ref"]);
    expect(
      (await repo.getEntry("solo-ref"))?.frontmatter.roleIds,
    ).toBeUndefined();
    expect((await repo.getEntry("multi-ref"))?.frontmatter.roleIds).toEqual([
      "2023-beta",
    ]);
  });

  it("applyVaultChanges validates atomically before writing, resolves bodyMode, and rejects collisions", async () => {
    const { repo } = await createTempVault();

    await repo.saveRole(
      "2022-existing",
      { company: "Existing Co", title: "Engineer", startDate: "2022-01" },
      "Initial role summary.\n",
    );
    await repo.saveEntry(
      "existing-entry",
      { title: "Existing Entry", needsRefinement: true },
      "First paragraph.\n",
    );

    // 1. Atomic failure: valid profile + duplicate create slug -> NOTHING written
    await expect(
      repo.applyVaultChanges({
        profile: { fullName: "Should Not Save", email: "no@example.com" },
        roles: [
          {
            action: "create",
            id: "2024-new",
            frontmatter: {
              company: "New Co",
              title: "Staff",
              startDate: "2024-01",
            },
            body: "New body",
          },
          {
            action: "create",
            id: "2024-new",
            frontmatter: {
              company: "Dup Co",
              title: "Staff",
              startDate: "2024-02",
            },
            body: "Dup body",
          },
        ],
      }),
    ).rejects.toThrow(SlugCollisionError);

    expect(await repo.getProfile()).toBeNull();
    expect(await repo.getRole("2024-new")).toBeNull();

    // 2. Atomic failure: collision with existing file on disk
    await expect(
      repo.applyVaultChanges({
        profile: { fullName: "Should Not Save", email: "no@example.com" },
        roles: [
          {
            action: "create",
            id: "2022-existing",
            frontmatter: {
              company: "Existing Co",
              title: "Eng",
              startDate: "2022-01",
            },
            body: "Collision",
          },
        ],
      }),
    ).rejects.toThrow(SlugCollisionError);
    expect(await repo.getProfile()).toBeNull();

    // 3. Atomic failure: update targeting missing entry
    await expect(
      repo.applyVaultChanges({
        profile: { fullName: "Should Not Save", email: "no@example.com" },
        entries: [
          {
            action: "update",
            id: "missing-entry",
            frontmatter: { title: "Missing", needsRefinement: false },
            body: "Nope",
          },
        ],
      }),
    ).rejects.toThrow(VaultItemNotFoundError);
    expect(await repo.getProfile()).toBeNull();

    // 4. Successful multi-item apply with append and replace bodyMode
    const result = await repo.applyVaultChanges({
      profile: { fullName: "Ada Example", email: "ada@example.com" },
      roles: [
        {
          action: "create",
          id: "2024-new",
          frontmatter: {
            company: "New Co",
            title: "Principal Engineer",
            startDate: "2024-01",
          },
          body: "Founded platform group.",
        },
        {
          action: "update",
          id: "2022-existing",
          frontmatter: {
            company: "Existing Co",
            title: "Senior Engineer",
            startDate: "2022-01",
          },
          bodyMode: "append",
          body: "- Added telemetry pipeline.",
        },
      ],
      entries: [
        {
          action: "create",
          id: "new-project",
          frontmatter: {
            title: "New Project",
            kind: "project",
            roleIds: ["2024-new"],
            needsRefinement: true,
          },
          body: "Project details.",
        },
        {
          action: "update",
          id: "existing-entry",
          frontmatter: {
            title: "Existing Entry Refined",
            needsRefinement: false,
          },
          bodyMode: "replace",
          body: "Completely rewritten.",
        },
      ],
    });

    expect(result.applied).toEqual({
      profileUpdated: true,
      rolesCreated: ["2024-new"],
      rolesUpdated: ["2022-existing"],
      entriesCreated: ["new-project"],
      entriesUpdated: ["existing-entry"],
    });
    expect(result.summary.hasProfile).toBe(true);
    expect(result.summary.roleCount).toBe(2);
    expect(result.summary.entryCount).toBe(2);
    expect(result.summary.needsRefinementCount).toBe(1);

    const updatedRole = await repo.getRole("2022-existing");
    expect(updatedRole?.body).toBe(
      "Initial role summary.\n\n- Added telemetry pipeline.\n",
    );

    const updatedEntry = await repo.getEntry("existing-entry");
    expect(updatedEntry?.frontmatter.needsRefinement).toBe(false);
    expect(updatedEntry?.body).toBe("Completely rewritten.\n");
  });
});
