import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LocalFsVaultStore } from "../src/adapters/local-fs-vault-store";
import {
  parseMarkdownWithFrontmatter,
  serializeMarkdownWithFrontmatter,
} from "../src/core/vault/frontmatter";
import {
  assertAllowedRulesetPath,
  InvalidRulesetPathError,
  VaultItemNotFoundError,
  VaultRepository,
} from "../src/core/vault/repository";
import {
  EntryFrontmatterSchema,
  RoleFrontmatterSchema,
} from "../src/shared/schemas";

const EXAMPLE_ROOT = path.resolve(process.cwd(), "data.example");

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tlcv-vault-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Pure-JS frontmatter parser and serializer", () => {
  it("round-trips YAML frontmatter and preserves Markdown body", () => {
    const frontmatter = {
      company: "Example Widget Corp",
      title: "Chief Widget Architect",
      startDate: "2021-03",
      endDate: undefined,
      skills: ["WidgetScript", "GoMock", "SprocketQL"],
      tags: ["widgets", "architecture"],
    };
    const body = [
      "Technical authority for core widget-tallying services.",
      "",
      "## Key Achievements",
      "",
      "- Re-architected widget-counting pipeline to 12,000 widgets/sec.",
      "- Introduced ADRs across 9 imaginary teams.",
      "",
    ].join("\n");

    const serialized = serializeMarkdownWithFrontmatter(frontmatter, body);
    expect(serialized).not.toContain("endDate");
    expect(serialized.startsWith("---\n")).toBe(true);
    expect(serialized.endsWith("\n")).toBe(true);

    const parsed = parseMarkdownWithFrontmatter(
      serialized,
      RoleFrontmatterSchema,
    );
    expect(parsed.data).toEqual({
      company: "Example Widget Corp",
      title: "Chief Widget Architect",
      startDate: "2021-03",
      skills: ["WidgetScript", "GoMock", "SprocketQL"],
      tags: ["widgets", "architecture"],
    });
    expect(parsed.body).toBe(body);
  });

  it("handles CRLF line endings cleanly", () => {
    const raw = [
      "---",
      "title: Zero-Downtime Widget Migration",
      "kind: artifact",
      'dateFuzzy: "2023"',
      "---",
      "",
      "First paragraph.",
      "",
      "- Bullet one",
      "- Bullet two",
      "",
    ].join("\r\n");

    const parsed = parseMarkdownWithFrontmatter(raw, EntryFrontmatterSchema);
    expect(parsed.data.title).toBe("Zero-Downtime Widget Migration");
    expect(parsed.data.kind).toBe("artifact");
    expect(parsed.data.needsRefinement).toBe(false);
    expect(parsed.body).toBe(
      "\nFirst paragraph.\n\n- Bullet one\n- Bullet two\n",
    );
  });

  it("throws descriptive errors on missing, unterminated, malformed, or schema-invalid frontmatter", () => {
    expect(() =>
      parseMarkdownWithFrontmatter(
        "No frontmatter here",
        RoleFrontmatterSchema,
      ),
    ).toThrow(/Missing YAML frontmatter/i);

    expect(() =>
      parseMarkdownWithFrontmatter(
        "---\ncompany: Example Widget Corp\ntitle: Engineer\n",
        RoleFrontmatterSchema,
      ),
    ).toThrow(/Unterminated YAML frontmatter/i);

    expect(() =>
      parseMarkdownWithFrontmatter(
        "---\ncompany: [unclosed\n---\nBody\n",
        RoleFrontmatterSchema,
      ),
    ).toThrow(/Invalid YAML frontmatter/i);

    expect(() =>
      parseMarkdownWithFrontmatter(
        "---\ncompany: Example Widget Corp\ntitle: Engineer\nstartDate: March 2021\n---\nBody\n",
        RoleFrontmatterSchema,
      ),
    ).toThrow(/Frontmatter validation failed/i);
  });
});

describe("LocalFsVaultStore", () => {
  it("supports write, read, recursive list in lexicographic order, and delete", async () => {
    const root = await createTempDir();
    const store = new LocalFsVaultStore(root);

    expect(await store.read("missing/file.md")).toBeNull();
    expect(await store.list("missing")).toEqual([]);
    expect(await store.list("")).toEqual([]);

    await store.write("career/roles/2021-example-widgets.md", "widgets");
    await store.write("career/roles/2015-pretend-media.md", "pretend");
    await store.write("career/profile.yaml", "fullName: Samantha Example");
    await store.write("rulesets/principal-2p.yaml", "name: Principal");

    expect(await store.read("career/roles/2021-example-widgets.md")).toBe(
      "widgets",
    );

    expect(await store.list("")).toEqual([
      "career/profile.yaml",
      "career/roles/2015-pretend-media.md",
      "career/roles/2021-example-widgets.md",
      "rulesets/principal-2p.yaml",
    ]);

    expect(await store.list("career/roles")).toEqual([
      "career/roles/2015-pretend-media.md",
      "career/roles/2021-example-widgets.md",
    ]);

    await store.delete("career/roles/2015-pretend-media.md");
    expect(await store.read("career/roles/2015-pretend-media.md")).toBeNull();
    // Deleting a non-existent file should not throw
    await expect(
      store.delete("career/roles/does-not-exist.md"),
    ).resolves.toBeUndefined();
  });

  it("rejects path traversal, absolute paths, backslashes, null bytes, and empty file paths", async () => {
    const root = await createTempDir();
    const store = new LocalFsVaultStore(root);

    const invalidPaths = [
      "../outside",
      "/etc/passwd",
      "career/../../escape",
      "./career/profile.yaml",
      "career/./profile.yaml",
      "C:/Windows/win.ini",
      "career\\roles\\2021-example-widgets.md",
      "career/roles/bad\0name.md",
      "",
    ];

    for (const badPath of invalidPaths) {
      await expect(store.read(badPath), `read(${badPath})`).rejects.toThrow();
      await expect(
        store.write(badPath, "x"),
        `write(${badPath})`,
      ).rejects.toThrow();
      await expect(
        store.delete(badPath),
        `delete(${badPath})`,
      ).rejects.toThrow();
    }

    // list rejects traversal / absolute paths too (only "" is allowed for root)
    for (const badPrefix of [
      "../outside",
      "/etc",
      "career/../../escape",
      "career\\roles",
    ]) {
      await expect(
        store.list(badPrefix),
        `list(${badPrefix})`,
      ).rejects.toThrow();
    }
  });
});

describe("VaultRepository", () => {
  it("loads data.example/ cleanly with zero warnings and expected counts", async () => {
    const store = new LocalFsVaultStore(EXAMPLE_ROOT);
    const repo = new VaultRepository(store);

    const summary = await repo.loadVaultSummary();
    expect(summary).toEqual({
      hasProfile: true,
      roleCount: 2,
      entryCount: 2,
      needsRefinementCount: 1,
      rulesetCount: 3,
      outputSlugs: ["sample-full"],
      warnings: [],
    });

    const profile = await repo.getProfile();
    expect(profile?.fullName).toBe("Samantha Example");

    const roles = await repo.listRoles();
    expect(roles.map((r) => r.id)).toEqual([
      "2015-pretend-media",
      "2021-example-widgets",
    ]);

    const widgetsRole = await repo.getRole("2021-example-widgets");
    expect(widgetsRole?.frontmatter.company).toBe("Example Widget Corp");
    expect(widgetsRole?.body).toContain("Key Achievements");

    const entries = await repo.listEntries();
    expect(entries.map((e) => e.id)).toEqual([
      "multi-region-failure",
      "widget-migration",
    ]);

    const rulesets = await repo.listRulesets();
    expect(rulesets.map((r) => r.id)).toEqual([
      "advisory-creative",
      "executive-1p",
      "principal-2p",
    ]);

    const output = await repo.getOutput("sample-full");
    expect(output).not.toBeNull();
    expect(output?.slug).toBe("sample-full");
    expect(output?.cv.header.fullName).toBe("Samantha Example");
    expect(output?.meta.templateId).toBe("generic");
    expect(output?.request.length).toBeGreaterThan(0);
  });

  it("supports full CRUD round-trips on a temp vault", async () => {
    const root = await createTempDir();
    const repo = new VaultRepository(new LocalFsVaultStore(root));

    await repo.saveProfile({
      fullName: "John Pretend",
      email: "john.pretend@example.com",
    });
    expect((await repo.getProfile())?.fullName).toBe("John Pretend");

    await repo.saveRole(
      "2022-pretend",
      {
        company: "Pretend Corp",
        title: "Staff Placeholder Engineer",
        startDate: "2022-01",
      },
      "Led imaginary platform reliability.\n",
    );
    const role = await repo.getRole("2022-pretend");
    expect(role?.frontmatter.company).toBe("Pretend Corp");
    expect(role?.body).toBe("Led imaginary platform reliability.\n");

    await repo.saveEntry(
      "cache-outage",
      {
        title: "Cache Stampede Postmortem",
        kind: "failure",
        needsRefinement: false,
      },
      "Learned about request coalescing.\n",
    );
    const entry = await repo.getEntry("cache-outage");
    expect(entry?.frontmatter.title).toBe("Cache Stampede Postmortem");

    await repo.saveRuleset("concise", {
      name: "Concise 1-Page",
      template: "generic",
      directives: "Keep it to one page.",
      deterministicRules: { maxPages: 1 },
    });
    const ruleset = await repo.getRuleset("concise");
    expect(ruleset?.data.deterministicRules.maxPages).toBe(1);

    await repo.saveOutput("draft-1", {
      cv: {
        header: {
          fullName: "John Pretend",
          contact: { email: "john.pretend@example.com" },
        },
        experience: [
          {
            title: "Staff Placeholder Engineer",
            company: "Pretend Corp",
            startDate: "2022-01",
            achievements: ["Improved imaginary uptime to 99.99%."],
          },
        ],
      },
      meta: {
        title: "Draft 1",
        rulesetId: "concise",
        templateId: "generic",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
      request: "Target Staff Placeholder Engineer role.",
    });

    const saved = await repo.getOutput("draft-1");
    expect(saved?.cv.header.fullName).toBe("John Pretend");
    expect(saved?.request).toBe("Target Staff Placeholder Engineer role.");

    await repo.deleteRole("2022-pretend");
    await repo.deleteEntry("cache-outage");
    expect(await repo.getRole("2022-pretend")).toBeNull();
    expect(await repo.getEntry("cache-outage")).toBeNull();
  });

  it("surfaces structured warnings in loadVaultSummary() for malformed files without crashing", async () => {
    const root = await createTempDir();
    const store = new LocalFsVaultStore(root);
    const repo = new VaultRepository(store);

    // Valid role
    await repo.saveRole(
      "2021-good",
      {
        company: "Good Co",
        title: "Engineer",
        startDate: "2021-01",
      },
      "Valid role.\n",
    );

    // Malformed profile (invalid email)
    await store.write(
      "career/profile.yaml",
      "fullName: Broken\nemail: not-an-email\n",
    );

    // Malformed role (missing frontmatter)
    await store.write("career/roles/broken-role.md", "Just markdown, no YAML.");

    // Malformed entry (bad YAML syntax)
    await store.write(
      "career/entries/broken-entry.md",
      "---\ntitle: [unclosed\n---\nBody\n",
    );

    // Malformed output (invalid JSON + missing meta.yaml)
    await store.write("outputs/broken-out/cv.json", "{ not valid json");

    const summary = await repo.loadVaultSummary();
    expect(summary.hasProfile).toBe(false);
    expect(summary.roleCount).toBe(1);
    expect(summary.entryCount).toBe(0);
    expect(summary.rulesetCount).toBe(0);
    expect(summary.outputSlugs).toEqual([]);

    const warningPaths = summary.warnings.map((w) => w.path).sort();
    expect(warningPaths).toEqual([
      "career/entries/broken-entry.md",
      "career/profile.yaml",
      "career/roles/broken-role.md",
      "outputs/broken-out/cv.json",
      "outputs/broken-out/meta.yaml",
    ]);
    for (const warning of summary.warnings) {
      expect(warning.message.length).toBeGreaterThan(0);
    }
  });

  it("supports resilient ruleset listing, deletion, raw read/write repair, and path validation", async () => {
    const root = await createTempDir();
    const store = new LocalFsVaultStore(root);
    const repo = new VaultRepository(store);

    // Path allowlist checks
    expect(() =>
      assertAllowedRulesetPath("rulesets/principal-2p.yaml"),
    ).not.toThrow();
    for (const badPath of [
      "rulesets/../evil.yaml",
      "rulesets/nested/foo.yaml",
      "rulesets/BadCaps.yaml",
      "rulesets/no-ext",
      "career/profile.yaml",
      "rulesets/foo.md",
      "rulesets/a\\b.yaml",
    ]) {
      expect(() => assertAllowedRulesetPath(badPath), badPath).toThrow(
        InvalidRulesetPathError,
      );
    }

    // Save two valid rulesets + one malformed YAML file
    await repo.saveRuleset("zeta-ruleset", {
      name: "Zeta",
      directives: "Be concise.",
    });
    await repo.saveRuleset("alpha-ruleset", {
      name: "Alpha",
      directives: "Be thorough.",
    });
    await store.write("rulesets/broken.yaml", "name: [unclosed\n");

    const safe = await repo.listRulesetsSafe();
    expect(safe.rulesets.map((r) => r.id)).toEqual([
      "alpha-ruleset",
      "zeta-ruleset",
    ]);
    expect(safe.warnings).toHaveLength(1);
    expect(safe.warnings[0]?.path).toBe("rulesets/broken.yaml");

    // Raw read & repair
    expect(await repo.readRawRulesetFile("missing-ruleset")).toBeNull();
    expect(await repo.readRawRulesetFile("broken")).toBe("name: [unclosed\n");

    const invalidWrite = await repo.writeRawRulesetFile(
      "broken",
      "name: Still Missing Directives\n",
    );
    expect(invalidWrite.valid).toBe(false);
    expect(invalidWrite.error).toContain("directives");

    const validWrite = await repo.writeRawRulesetFile(
      "broken",
      "name: Repaired\ndirectives: Keep it factual.\n",
    );
    expect(validWrite.valid).toBe(true);
    expect(validWrite.ruleset?.id).toBe("broken");
    expect(validWrite.ruleset?.data.name).toBe("Repaired");

    // Delete ruleset (existing and missing)
    await repo.deleteRuleset("broken");
    expect(await repo.getRuleset("broken")).toBeNull();
    await expect(repo.deleteRuleset("broken")).rejects.toThrow(
      VaultItemNotFoundError,
    );
  });
});
