import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { z } from "zod";
import { comparePartialDatesDesc } from "../../shared/dates";
import { resolveUpdatedBody } from "../../shared/profile-merge";
import {
  type ApplyVaultChangesRequest,
  ApplyVaultChangesRequestSchema,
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
  type RulesetInput,
  type RulesetRecord,
  RulesetSchema,
  type SavedOutput,
  SlugSchema,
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

export class InvalidCareerPathError extends Error {
  constructor(relPath: string) {
    super(
      `Invalid career path "${relPath}": must be career/profile.yaml, career/roles/<slug>.md, or career/entries/<slug>.md`,
    );
    this.name = "InvalidCareerPathError";
  }
}

export class InvalidRulesetPathError extends Error {
  constructor(relPath: string) {
    super(`Invalid ruleset path "${relPath}": must be rulesets/<slug>.yaml`);
    this.name = "InvalidRulesetPathError";
  }
}

function formatVaultItemKind(kind: "role" | "entry" | "ruleset"): string {
  switch (kind) {
    case "role":
      return "Role";
    case "entry":
      return "Entry";
    case "ruleset":
      return "Ruleset";
  }
}

export class SlugCollisionError extends Error {
  constructor(
    public readonly kind: "role" | "entry" | "ruleset",
    public readonly id: string,
  ) {
    super(`${formatVaultItemKind(kind)} "${id}" already exists`);
    this.name = "SlugCollisionError";
  }
}

export class VaultItemNotFoundError extends Error {
  constructor(
    public readonly kind: "role" | "entry" | "ruleset",
    public readonly id: string,
  ) {
    super(`${formatVaultItemKind(kind)} "${id}" not found`);
    this.name = "VaultItemNotFoundError";
  }
}

export interface VaultWarning {
  path: string;
  message: string;
}

export interface VaultSummary {
  hasProfile: boolean;
  roleCount: number;
  entryCount: number;
  needsRefinementCount: number;
  rulesetCount: number;
  outputSlugs: string[];
  warnings: VaultWarning[];
}

export interface ApplyVaultChangesResult {
  applied: {
    profileUpdated: boolean;
    rolesCreated: string[];
    rolesUpdated: string[];
    entriesCreated: string[];
    entriesUpdated: string[];
  };
  summary: VaultSummary;
}

export function assertAllowedCareerPath(relPath: string): void {
  if (
    relPath.includes("\\") ||
    relPath.includes("\0") ||
    relPath.includes("..")
  ) {
    throw new InvalidCareerPathError(relPath);
  }

  if (relPath === PROFILE_PATH) {
    return;
  }

  const roleId = extractDirectChildId(relPath, ROLES_PREFIX, ".md");
  if (roleId !== null && SlugSchema.safeParse(roleId).success) {
    return;
  }

  const entryId = extractDirectChildId(relPath, ENTRIES_PREFIX, ".md");
  if (entryId !== null && SlugSchema.safeParse(entryId).success) {
    return;
  }

  throw new InvalidCareerPathError(relPath);
}

export function assertAllowedRulesetPath(relPath: string): void {
  if (
    relPath.includes("\\") ||
    relPath.includes("\0") ||
    relPath.includes("..")
  ) {
    throw new InvalidRulesetPathError(relPath);
  }

  const rulesetId = extractDirectChildId(relPath, RULESETS_PREFIX, ".yaml");
  if (rulesetId !== null && SlugSchema.safeParse(rulesetId).success) {
    return;
  }

  throw new InvalidRulesetPathError(relPath);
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

  getStore(): VaultStore {
    return this.store;
  }

  async getProfile(): Promise<Profile | null> {
    const raw = await this.store.read(PROFILE_PATH);
    if (raw === null) {
      return null;
    }
    return parseYamlWithSchema(raw, ProfileSchema, PROFILE_PATH);
  }

  async getProfileSafe(): Promise<{
    profile: Profile | null;
    warning?: VaultWarning;
  }> {
    const raw = await this.store.read(PROFILE_PATH);
    if (raw === null) {
      return { profile: null };
    }
    try {
      const profile = parseYamlWithSchema(raw, ProfileSchema, PROFILE_PATH);
      return { profile };
    } catch (err) {
      return {
        profile: null,
        warning: {
          path: PROFILE_PATH,
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }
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

  async listRolesSafe(): Promise<{
    roles: RoleRecord[];
    warnings: VaultWarning[];
  }> {
    const paths = await this.store.list(ROLES_PREFIX);
    const roles: RoleRecord[] = [];
    const warnings: VaultWarning[] = [];

    for (const filePath of paths) {
      const id = extractDirectChildId(filePath, ROLES_PREFIX, ".md");
      if (!id) {
        continue;
      }
      const raw = await this.store.read(filePath);
      if (raw === null) {
        continue;
      }
      try {
        const { data, body } = parseMarkdownWithFrontmatter(
          raw,
          RoleFrontmatterSchema,
        );
        roles.push({ id, frontmatter: data, body });
      } catch (err) {
        warnings.push({
          path: filePath,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    roles.sort((a, b) => {
      const dateCmp = comparePartialDatesDesc(
        a.frontmatter.startDate,
        b.frontmatter.startDate,
      );
      if (dateCmp !== 0) {
        return dateCmp;
      }
      return a.id.localeCompare(b.id);
    });

    return { roles, warnings };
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

  async deleteRole(
    id: string,
    options?: { cleanReferences?: boolean },
  ): Promise<{ cleanedEntryIds: string[] }> {
    assertValidSegment(id, "role id");
    await this.store.delete(`${ROLES_PREFIX}/${id}.md`);

    const cleanedEntryIds: string[] = [];
    if (options?.cleanReferences) {
      const { entries } = await this.listEntriesSafe();
      for (const entry of entries) {
        if (!entry.frontmatter.roleIds?.includes(id)) {
          continue;
        }
        const remainingRoleIds = entry.frontmatter.roleIds.filter(
          (roleId) => roleId !== id,
        );
        const { roleIds: _removed, ...restFrontmatter } = entry.frontmatter;
        const updatedFrontmatter: EntryFrontmatter =
          remainingRoleIds.length > 0
            ? { ...restFrontmatter, roleIds: remainingRoleIds }
            : restFrontmatter;
        await this.saveEntry(entry.id, updatedFrontmatter, entry.body);
        cleanedEntryIds.push(entry.id);
      }
    }

    return { cleanedEntryIds };
  }

  async findEntriesReferencingRole(
    roleId: string,
  ): Promise<Array<{ id: string; title: string }>> {
    assertValidSegment(roleId, "role id");
    const { entries } = await this.listEntriesSafe();
    return entries
      .filter((entry) => entry.frontmatter.roleIds?.includes(roleId))
      .map((entry) => ({ id: entry.id, title: entry.frontmatter.title }));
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

  async listEntriesSafe(): Promise<{
    entries: EntryRecord[];
    warnings: VaultWarning[];
  }> {
    const paths = await this.store.list(ENTRIES_PREFIX);
    const entries: EntryRecord[] = [];
    const warnings: VaultWarning[] = [];

    for (const filePath of paths) {
      const id = extractDirectChildId(filePath, ENTRIES_PREFIX, ".md");
      if (!id) {
        continue;
      }
      const raw = await this.store.read(filePath);
      if (raw === null) {
        continue;
      }
      try {
        const { data, body } = parseMarkdownWithFrontmatter(
          raw,
          EntryFrontmatterSchema,
        );
        entries.push({ id, frontmatter: data, body });
      } catch (err) {
        warnings.push({
          path: filePath,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    entries.sort((a, b) => a.id.localeCompare(b.id));
    return { entries, warnings };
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

  async readRawCareerFile(relPath: string): Promise<string | null> {
    assertAllowedCareerPath(relPath);
    return this.store.read(relPath);
  }

  async writeRawCareerFile(
    relPath: string,
    content: string,
  ): Promise<{ valid: boolean; warning?: VaultWarning }> {
    assertAllowedCareerPath(relPath);
    await this.store.write(relPath, content);

    try {
      if (relPath === PROFILE_PATH) {
        parseYamlWithSchema(content, ProfileSchema, relPath);
      } else if (relPath.startsWith(`${ROLES_PREFIX}/`)) {
        parseMarkdownWithFrontmatter(content, RoleFrontmatterSchema);
      } else {
        parseMarkdownWithFrontmatter(content, EntryFrontmatterSchema);
      }
      return { valid: true };
    } catch (err) {
      return {
        valid: false,
        warning: {
          path: relPath,
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }
  }

  async applyVaultChanges(
    request: ApplyVaultChangesRequest,
  ): Promise<ApplyVaultChangesResult> {
    const parsed = ApplyVaultChangesRequestSchema.parse(request);

    const seenRoleCreates = new Set<string>();
    const stagedRoles: Array<{
      action: "create" | "update";
      id: string;
      frontmatter: RoleFrontmatter;
      body: string;
    }> = [];

    for (const role of parsed.roles ?? []) {
      if (role.action === "create") {
        if (seenRoleCreates.has(role.id)) {
          throw new SlugCollisionError("role", role.id);
        }
        const existingRaw = await this.store.read(
          `${ROLES_PREFIX}/${role.id}.md`,
        );
        if (existingRaw !== null) {
          throw new SlugCollisionError("role", role.id);
        }
        seenRoleCreates.add(role.id);
        stagedRoles.push({
          action: "create",
          id: role.id,
          frontmatter: role.frontmatter,
          body: role.body,
        });
      } else {
        const existing = await this.getRole(role.id);
        if (existing === null) {
          throw new VaultItemNotFoundError("role", role.id);
        }
        const resolvedBody = resolveUpdatedBody(
          existing.body,
          role.body,
          role.bodyMode ?? "replace",
        );
        stagedRoles.push({
          action: "update",
          id: role.id,
          frontmatter: role.frontmatter,
          body: resolvedBody,
        });
      }
    }

    const seenEntryCreates = new Set<string>();
    const stagedEntries: Array<{
      action: "create" | "update";
      id: string;
      frontmatter: EntryFrontmatter;
      body: string;
    }> = [];

    for (const entry of parsed.entries ?? []) {
      if (entry.action === "create") {
        if (seenEntryCreates.has(entry.id)) {
          throw new SlugCollisionError("entry", entry.id);
        }
        const existingRaw = await this.store.read(
          `${ENTRIES_PREFIX}/${entry.id}.md`,
        );
        if (existingRaw !== null) {
          throw new SlugCollisionError("entry", entry.id);
        }
        seenEntryCreates.add(entry.id);
        stagedEntries.push({
          action: "create",
          id: entry.id,
          frontmatter: entry.frontmatter,
          body: entry.body,
        });
      } else {
        const existing = await this.getEntry(entry.id);
        if (existing === null) {
          throw new VaultItemNotFoundError("entry", entry.id);
        }
        const resolvedBody = resolveUpdatedBody(
          existing.body,
          entry.body,
          entry.bodyMode ?? "replace",
        );
        stagedEntries.push({
          action: "update",
          id: entry.id,
          frontmatter: entry.frontmatter,
          body: resolvedBody,
        });
      }
    }

    let profileUpdated = false;
    const rolesCreated: string[] = [];
    const rolesUpdated: string[] = [];
    const entriesCreated: string[] = [];
    const entriesUpdated: string[] = [];

    if (parsed.profile !== undefined) {
      await this.saveProfile(parsed.profile);
      profileUpdated = true;
    }

    for (const role of stagedRoles) {
      await this.saveRole(role.id, role.frontmatter, role.body);
      if (role.action === "create") {
        rolesCreated.push(role.id);
      } else {
        rolesUpdated.push(role.id);
      }
    }

    for (const entry of stagedEntries) {
      await this.saveEntry(entry.id, entry.frontmatter, entry.body);
      if (entry.action === "create") {
        entriesCreated.push(entry.id);
      } else {
        entriesUpdated.push(entry.id);
      }
    }

    return {
      applied: {
        profileUpdated,
        rolesCreated,
        rolesUpdated,
        entriesCreated,
        entriesUpdated,
      },
      summary: await this.loadVaultSummary(),
    };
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

  async listRulesetsSafe(): Promise<{
    rulesets: RulesetRecord[];
    warnings: VaultWarning[];
  }> {
    const paths = await this.store.list(RULESETS_PREFIX);
    const rulesets: RulesetRecord[] = [];
    const warnings: VaultWarning[] = [];

    for (const filePath of paths) {
      const id = extractDirectChildId(filePath, RULESETS_PREFIX, ".yaml");
      if (!id) {
        continue;
      }
      const raw = await this.store.read(filePath);
      if (raw === null) {
        continue;
      }
      try {
        const data = parseYamlWithSchema(raw, RulesetSchema, filePath);
        rulesets.push({ id, data });
      } catch (err) {
        warnings.push({
          path: filePath,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    rulesets.sort((a, b) => a.id.localeCompare(b.id));
    return { rulesets, warnings };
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

  async saveRuleset(id: string, data: RulesetInput): Promise<void> {
    assertValidSegment(id, "ruleset id");
    const validated = RulesetSchema.parse(data);
    await this.store.write(
      `${RULESETS_PREFIX}/${id}.yaml`,
      stringifyYaml(stripUndefined(validated)),
    );
  }

  async deleteRuleset(id: string): Promise<void> {
    assertValidSegment(id, "ruleset id");
    const filePath = `${RULESETS_PREFIX}/${id}.yaml`;
    const existing = await this.store.read(filePath);
    if (existing === null) {
      throw new VaultItemNotFoundError("ruleset", id);
    }
    await this.store.delete(filePath);
  }

  async readRawRulesetFile(id: string): Promise<string | null> {
    const filePath = `${RULESETS_PREFIX}/${id}.yaml`;
    assertAllowedRulesetPath(filePath);
    return this.store.read(filePath);
  }

  async writeRawRulesetFile(
    id: string,
    rawContent: string,
  ): Promise<{ valid: boolean; error?: string; ruleset?: RulesetRecord }> {
    const filePath = `${RULESETS_PREFIX}/${id}.yaml`;
    assertAllowedRulesetPath(filePath);
    await this.store.write(filePath, rawContent);

    try {
      const data = parseYamlWithSchema(rawContent, RulesetSchema, filePath);
      return { valid: true, ruleset: { id, data } };
    } catch (err) {
      return {
        valid: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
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
    let needsRefinementCount = 0;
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
        const parsed = parseMarkdownWithFrontmatter(
          raw,
          EntryFrontmatterSchema,
        );
        entryCount += 1;
        if (parsed.data.needsRefinement) {
          needsRefinementCount += 1;
        }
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
      needsRefinementCount,
      rulesetCount,
      outputSlugs,
      warnings,
    };
  }
}
