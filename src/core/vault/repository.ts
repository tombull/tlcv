import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { z } from "zod";
import {
  CvDocumentSchema,
  type EntryFrontmatter,
  EntryFrontmatterSchema,
  type EntryRecord,
  OutputMetaSchema,
  type Profile,
  ProfileSchema,
  type RoleFrontmatter,
  RoleFrontmatterSchema,
  type RoleRecord,
  type Ruleset,
  type RulesetRecord,
  RulesetSchema,
  type SavedOutput,
} from "../../shared/schemas";
import type { VaultStore } from "../ports/vault-store";
import {
  parseMarkdownWithFrontmatter,
  serializeMarkdownWithFrontmatter,
} from "./frontmatter";

const PROFILE_PATH = "career/profile.yaml";
const ROLES_PREFIX = "career/roles";
const ENTRIES_PREFIX = "career/entries";
const RULESETS_PREFIX = "rulesets";
const OUTPUTS_PREFIX = "outputs";

export interface VaultWarning {
  path: string;
  message: string;
}

export interface VaultSummary {
  hasProfile: boolean;
  roleCount: number;
  entryCount: number;
  rulesetCount: number;
  outputSlugs: string[];
  warnings: VaultWarning[];
}

function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const pathStr = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `${pathStr}: ${issue.message}`;
    })
    .join("; ");
}

function assertValidSegment(value: string, label: string): void {
  if (
    value.length === 0 ||
    value === "." ||
    value === ".." ||
    value.includes("/") ||
    value.includes("\\") ||
    value.includes("\0")
  ) {
    throw new Error(`Invalid ${label}: "${value}"`);
  }
}

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripUndefined);
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (val !== undefined) {
        result[key] = stripUndefined(val);
      }
    }
    return result;
  }
  return value;
}

function parseYamlWithSchema<T>(
  raw: string,
  schema: z.ZodType<T>,
  filePath: string,
): T {
  let parsed: unknown;
  try {
    parsed = parseYaml(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid YAML in ${filePath}: ${message}`, { cause: err });
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `Schema validation failed in ${filePath}: ${formatZodError(result.error)}`,
    );
  }

  return result.data;
}

function parseJsonWithSchema<T>(
  raw: string,
  schema: z.ZodType<T>,
  filePath: string,
): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid JSON in ${filePath}: ${message}`, { cause: err });
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `Schema validation failed in ${filePath}: ${formatZodError(result.error)}`,
    );
  }

  return result.data;
}

function extractDirectChildId(
  filePath: string,
  prefix: string,
  extension: string,
): string | null {
  const dirPrefix = `${prefix}/`;
  if (!filePath.startsWith(dirPrefix) || !filePath.endsWith(extension)) {
    return null;
  }
  const rest = filePath.slice(dirPrefix.length, -extension.length);
  if (rest.length === 0 || rest.includes("/")) {
    return null;
  }
  return rest;
}

export class VaultRepository {
  constructor(private readonly store: VaultStore) {}

  async getProfile(): Promise<Profile | null> {
    const raw = await this.store.read(PROFILE_PATH);
    if (raw === null) {
      return null;
    }
    return parseYamlWithSchema(raw, ProfileSchema, PROFILE_PATH);
  }

  async saveProfile(profile: Profile): Promise<void> {
    const validated = ProfileSchema.parse(profile);
    await this.store.write(
      PROFILE_PATH,
      stringifyYaml(stripUndefined(validated)),
    );
  }

  async listRoles(): Promise<RoleRecord[]> {
    const paths = await this.store.list(ROLES_PREFIX);
    const roles: RoleRecord[] = [];
    for (const filePath of paths) {
      const id = extractDirectChildId(filePath, ROLES_PREFIX, ".md");
      if (!id) {
        continue;
      }
      const raw = await this.store.read(filePath);
      if (raw === null) {
        continue;
      }
      const { data, body } = parseMarkdownWithFrontmatter(
        raw,
        RoleFrontmatterSchema,
      );
      roles.push({ id, frontmatter: data, body });
    }
    return roles;
  }

  async getRole(id: string): Promise<RoleRecord | null> {
    assertValidSegment(id, "role id");
    const filePath = `${ROLES_PREFIX}/${id}.md`;
    const raw = await this.store.read(filePath);
    if (raw === null) {
      return null;
    }
    const { data, body } = parseMarkdownWithFrontmatter(
      raw,
      RoleFrontmatterSchema,
    );
    return { id, frontmatter: data, body };
  }

  async saveRole(
    id: string,
    frontmatter: RoleFrontmatter,
    body: string,
  ): Promise<void> {
    assertValidSegment(id, "role id");
    const validated = RoleFrontmatterSchema.parse(frontmatter);
    const content = serializeMarkdownWithFrontmatter(validated, body);
    await this.store.write(`${ROLES_PREFIX}/${id}.md`, content);
  }

  async deleteRole(id: string): Promise<void> {
    assertValidSegment(id, "role id");
    await this.store.delete(`${ROLES_PREFIX}/${id}.md`);
  }

  async listEntries(): Promise<EntryRecord[]> {
    const paths = await this.store.list(ENTRIES_PREFIX);
    const entries: EntryRecord[] = [];
    for (const filePath of paths) {
      const id = extractDirectChildId(filePath, ENTRIES_PREFIX, ".md");
      if (!id) {
        continue;
      }
      const raw = await this.store.read(filePath);
      if (raw === null) {
        continue;
      }
      const { data, body } = parseMarkdownWithFrontmatter(
        raw,
        EntryFrontmatterSchema,
      );
      entries.push({ id, frontmatter: data, body });
    }
    return entries;
  }

  async getEntry(id: string): Promise<EntryRecord | null> {
    assertValidSegment(id, "entry id");
    const filePath = `${ENTRIES_PREFIX}/${id}.md`;
    const raw = await this.store.read(filePath);
    if (raw === null) {
      return null;
    }
    const { data, body } = parseMarkdownWithFrontmatter(
      raw,
      EntryFrontmatterSchema,
    );
    return { id, frontmatter: data, body };
  }

  async saveEntry(
    id: string,
    frontmatter: EntryFrontmatter,
    body: string,
  ): Promise<void> {
    assertValidSegment(id, "entry id");
    const validated = EntryFrontmatterSchema.parse(frontmatter);
    const content = serializeMarkdownWithFrontmatter(validated, body);
    await this.store.write(`${ENTRIES_PREFIX}/${id}.md`, content);
  }

  async deleteEntry(id: string): Promise<void> {
    assertValidSegment(id, "entry id");
    await this.store.delete(`${ENTRIES_PREFIX}/${id}.md`);
  }

  async listRulesets(): Promise<RulesetRecord[]> {
    const paths = await this.store.list(RULESETS_PREFIX);
    const rulesets: RulesetRecord[] = [];
    for (const filePath of paths) {
      const id = extractDirectChildId(filePath, RULESETS_PREFIX, ".yaml");
      if (!id) {
        continue;
      }
      const raw = await this.store.read(filePath);
      if (raw === null) {
        continue;
      }
      const data = parseYamlWithSchema(raw, RulesetSchema, filePath);
      rulesets.push({ id, data });
    }
    return rulesets;
  }

  async getRuleset(id: string): Promise<RulesetRecord | null> {
    assertValidSegment(id, "ruleset id");
    const filePath = `${RULESETS_PREFIX}/${id}.yaml`;
    const raw = await this.store.read(filePath);
    if (raw === null) {
      return null;
    }
    const data = parseYamlWithSchema(raw, RulesetSchema, filePath);
    return { id, data };
  }

  async saveRuleset(id: string, data: Ruleset): Promise<void> {
    assertValidSegment(id, "ruleset id");
    const validated = RulesetSchema.parse(data);
    await this.store.write(
      `${RULESETS_PREFIX}/${id}.yaml`,
      stringifyYaml(stripUndefined(validated)),
    );
  }

  async listOutputSlugs(): Promise<string[]> {
    const paths = await this.store.list(OUTPUTS_PREFIX);
    const slugs = new Set<string>();
    for (const filePath of paths) {
      const parts = filePath.split("/");
      const slug = parts[1];
      if (parts[0] === OUTPUTS_PREFIX && slug && parts.length >= 3) {
        slugs.add(slug);
      }
    }
    return [...slugs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  async getOutput(slug: string): Promise<SavedOutput | null> {
    assertValidSegment(slug, "output slug");
    const cvPath = `${OUTPUTS_PREFIX}/${slug}/cv.json`;
    const metaPath = `${OUTPUTS_PREFIX}/${slug}/meta.yaml`;
    const requestPath = `${OUTPUTS_PREFIX}/${slug}/request.md`;

    const [rawCv, rawMeta, rawRequest] = await Promise.all([
      this.store.read(cvPath),
      this.store.read(metaPath),
      this.store.read(requestPath),
    ]);

    if (rawCv === null && rawMeta === null && rawRequest === null) {
      return null;
    }
    if (rawCv === null) {
      throw new Error(`Missing required file: ${cvPath}`);
    }
    if (rawMeta === null) {
      throw new Error(`Missing required file: ${metaPath}`);
    }

    const cv = parseJsonWithSchema(rawCv, CvDocumentSchema, cvPath);
    const meta = parseYamlWithSchema(rawMeta, OutputMetaSchema, metaPath);

    return {
      slug,
      cv,
      meta,
      request: rawRequest ?? "",
    };
  }

  async saveOutput(
    slug: string,
    output: Omit<SavedOutput, "slug">,
  ): Promise<void> {
    assertValidSegment(slug, "output slug");
    const validatedCv = CvDocumentSchema.parse(output.cv);
    const validatedMeta = OutputMetaSchema.parse(output.meta);

    await Promise.all([
      this.store.write(
        `${OUTPUTS_PREFIX}/${slug}/cv.json`,
        `${JSON.stringify(validatedCv, null, 2)}\n`,
      ),
      this.store.write(
        `${OUTPUTS_PREFIX}/${slug}/meta.yaml`,
        stringifyYaml(stripUndefined(validatedMeta)),
      ),
      this.store.write(`${OUTPUTS_PREFIX}/${slug}/request.md`, output.request),
    ]);
  }

  async loadVaultSummary(): Promise<VaultSummary> {
    const warnings: VaultWarning[] = [];
    let hasProfile = false;
    let roleCount = 0;
    let entryCount = 0;
    let rulesetCount = 0;
    const outputSlugs: string[] = [];

    // 1. Validate career/profile.yaml
    const rawProfile = await this.store.read(PROFILE_PATH);
    if (rawProfile !== null) {
      try {
        parseYamlWithSchema(rawProfile, ProfileSchema, PROFILE_PATH);
        hasProfile = true;
      } catch (err) {
        warnings.push({
          path: PROFILE_PATH,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // 2. Validate career/roles/*.md
    const rolePaths = await this.store.list(ROLES_PREFIX);
    for (const filePath of rolePaths) {
      if (!extractDirectChildId(filePath, ROLES_PREFIX, ".md")) {
        continue;
      }
      const raw = await this.store.read(filePath);
      if (raw === null) {
        continue;
      }
      try {
        parseMarkdownWithFrontmatter(raw, RoleFrontmatterSchema);
        roleCount += 1;
      } catch (err) {
        warnings.push({
          path: filePath,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // 3. Validate career/entries/*.md
    const entryPaths = await this.store.list(ENTRIES_PREFIX);
    for (const filePath of entryPaths) {
      if (!extractDirectChildId(filePath, ENTRIES_PREFIX, ".md")) {
        continue;
      }
      const raw = await this.store.read(filePath);
      if (raw === null) {
        continue;
      }
      try {
        parseMarkdownWithFrontmatter(raw, EntryFrontmatterSchema);
        entryCount += 1;
      } catch (err) {
        warnings.push({
          path: filePath,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // 4. Validate rulesets/*.yaml
    const rulesetPaths = await this.store.list(RULESETS_PREFIX);
    for (const filePath of rulesetPaths) {
      if (!extractDirectChildId(filePath, RULESETS_PREFIX, ".yaml")) {
        continue;
      }
      const raw = await this.store.read(filePath);
      if (raw === null) {
        continue;
      }
      try {
        parseYamlWithSchema(raw, RulesetSchema, filePath);
        rulesetCount += 1;
      } catch (err) {
        warnings.push({
          path: filePath,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // 5. Validate outputs/* (cv.json & meta.yaml)
    const candidateSlugs = await this.listOutputSlugs();
    for (const slug of candidateSlugs) {
      const cvPath = `${OUTPUTS_PREFIX}/${slug}/cv.json`;
      const metaPath = `${OUTPUTS_PREFIX}/${slug}/meta.yaml`;
      let outputValid = true;

      const rawCv = await this.store.read(cvPath);
      if (rawCv === null) {
        outputValid = false;
        warnings.push({
          path: cvPath,
          message: `Missing required file: ${cvPath}`,
        });
      } else {
        try {
          parseJsonWithSchema(rawCv, CvDocumentSchema, cvPath);
        } catch (err) {
          outputValid = false;
          warnings.push({
            path: cvPath,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }

      const rawMeta = await this.store.read(metaPath);
      if (rawMeta === null) {
        outputValid = false;
        warnings.push({
          path: metaPath,
          message: `Missing required file: ${metaPath}`,
        });
      } else {
        try {
          parseYamlWithSchema(rawMeta, OutputMetaSchema, metaPath);
        } catch (err) {
          outputValid = false;
          warnings.push({
            path: metaPath,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }

      if (outputValid) {
        outputSlugs.push(slug);
      }
    }

    return {
      hasProfile,
      roleCount,
      entryCount,
      rulesetCount,
      outputSlugs,
      warnings,
    };
  }
}
