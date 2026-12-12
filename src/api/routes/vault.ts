import type { Hono } from "hono";
import { z } from "zod";
import {
  InvalidCareerPathError,
  SlugCollisionError,
  VaultItemNotFoundError,
  type VaultRepository,
} from "../../core/vault/repository";
import {
  ApplyVaultChangesRequestSchema,
  EntryFrontmatterSchema,
  ProfileSchema,
  RoleFrontmatterSchema,
  SlugSchema,
} from "../../shared/schemas";

const CreateRoleRequestSchema = z.object({
  id: SlugSchema,
  frontmatter: RoleFrontmatterSchema,
  body: z.string(),
});

const UpdateRoleRequestSchema = z.object({
  frontmatter: RoleFrontmatterSchema,
  body: z.string(),
});

const CreateEntryRequestSchema = z.object({
  id: SlugSchema,
  frontmatter: EntryFrontmatterSchema,
  body: z.string(),
});

const UpdateEntryRequestSchema = z.object({
  frontmatter: EntryFrontmatterSchema,
  body: z.string(),
});

const WriteRawCareerFileRequestSchema = z.object({
  path: z.string(),
  content: z.string(),
});

function parseBooleanQueryParam(
  raw: string | undefined,
): { ok: true; value: boolean | undefined } | { ok: false } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (raw === "true") {
    return { ok: true, value: true };
  }
  if (raw === "false") {
    return { ok: true, value: false };
  }
  return { ok: false };
}

export function registerVaultRoutes(
  app: Hono,
  vaultRepo: VaultRepository,
): void {
  // Profile
  app.get("/api/vault/profile", async (c) => {
    const result = await vaultRepo.getProfileSafe();
    return c.json(result, 200);
  });

  app.put("/api/vault/profile", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = ProfileSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid profile payload", issues: parsed.error.issues },
        400,
      );
    }

    await vaultRepo.saveProfile(parsed.data);
    return c.json({ profile: parsed.data }, 200);
  });

  // Roles
  app.get("/api/vault/roles", async (c) => {
    const [rolesResult, entriesResult] = await Promise.all([
      vaultRepo.listRolesSafe(),
      vaultRepo.listEntriesSafe(),
    ]);

    const linkedCountByRoleId = new Map<string, number>();
    for (const entry of entriesResult.entries) {
      for (const roleId of new Set(entry.frontmatter.roleIds ?? [])) {
        linkedCountByRoleId.set(
          roleId,
          (linkedCountByRoleId.get(roleId) ?? 0) + 1,
        );
      }
    }

    const roles = rolesResult.roles.map((role) => ({
      ...role,
      linkedEntryCount: linkedCountByRoleId.get(role.id) ?? 0,
    }));

    return c.json({ roles, warnings: rolesResult.warnings }, 200);
  });

  app.get("/api/vault/roles/:id", async (c) => {
    const parsedSlug = SlugSchema.safeParse(c.req.param("id"));
    if (!parsedSlug.success) {
      return c.json(
        { error: "Invalid role slug", issues: parsedSlug.error.issues },
        400,
      );
    }

    const id = parsedSlug.data;
    const relPath = `career/roles/${id}.md`;
    const raw = await vaultRepo.readRawCareerFile(relPath);
    if (raw === null) {
      return c.json({ error: "Role not found" }, 404);
    }

    try {
      const role = await vaultRepo.getRole(id);
      if (role === null) {
        return c.json({ error: "Role not found" }, 404);
      }
      const referencingEntries = await vaultRepo.findEntriesReferencingRole(id);
      return c.json({ role, referencingEntries }, 200);
    } catch (err) {
      return c.json(
        {
          error: err instanceof Error ? err.message : String(err),
          path: relPath,
        },
        422,
      );
    }
  });

  app.post("/api/vault/roles", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = CreateRoleRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid role payload", issues: parsed.error.issues },
        400,
      );
    }

    const { id, frontmatter, body } = parsed.data;
    const existingRaw = await vaultRepo.readRawCareerFile(
      `career/roles/${id}.md`,
    );
    if (existingRaw !== null) {
      return c.json({ error: `Role "${id}" already exists` }, 409);
    }

    await vaultRepo.saveRole(id, frontmatter, body);
    return c.json({ role: { id, frontmatter, body } }, 201);
  });

  app.put("/api/vault/roles/:id", async (c) => {
    const parsedSlug = SlugSchema.safeParse(c.req.param("id"));
    if (!parsedSlug.success) {
      return c.json(
        { error: "Invalid role slug", issues: parsedSlug.error.issues },
        400,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = UpdateRoleRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid role payload", issues: parsed.error.issues },
        400,
      );
    }

    const id = parsedSlug.data;
    const existingRaw = await vaultRepo.readRawCareerFile(
      `career/roles/${id}.md`,
    );
    if (existingRaw === null) {
      return c.json({ error: "Role not found" }, 404);
    }

    const { frontmatter, body } = parsed.data;
    await vaultRepo.saveRole(id, frontmatter, body);
    return c.json({ role: { id, frontmatter, body } }, 200);
  });

  app.delete("/api/vault/roles/:id", async (c) => {
    const parsedSlug = SlugSchema.safeParse(c.req.param("id"));
    if (!parsedSlug.success) {
      return c.json(
        { error: "Invalid role slug", issues: parsedSlug.error.issues },
        400,
      );
    }

    const cleanParam = parseBooleanQueryParam(c.req.query("cleanReferences"));
    if (!cleanParam.ok) {
      return c.json(
        {
          error:
            'Invalid cleanReferences query parameter; expected "true" or "false"',
        },
        400,
      );
    }

    const id = parsedSlug.data;
    const existingRaw = await vaultRepo.readRawCareerFile(
      `career/roles/${id}.md`,
    );
    if (existingRaw === null) {
      return c.json({ error: "Role not found" }, 404);
    }

    const { cleanedEntryIds } = await vaultRepo.deleteRole(id, {
      cleanReferences: cleanParam.value ?? false,
    });
    return c.json({ deleted: true, cleanedEntryIds }, 200);
  });

  // Entries
  app.get("/api/vault/entries", async (c) => {
    const needsRefinementParam = parseBooleanQueryParam(
      c.req.query("needsRefinement"),
    );
    if (!needsRefinementParam.ok) {
      return c.json(
        {
          error:
            'Invalid needsRefinement query parameter; expected "true" or "false"',
        },
        400,
      );
    }

    const kindFilter = c.req.query("kind")?.trim();
    const roleIdFilter = c.req.query("roleId")?.trim();

    const { entries, warnings } = await vaultRepo.listEntriesSafe();
    const filtered = entries.filter((entry) => {
      if (
        needsRefinementParam.value !== undefined &&
        entry.frontmatter.needsRefinement !== needsRefinementParam.value
      ) {
        return false;
      }
      if (kindFilter && entry.frontmatter.kind !== kindFilter) {
        return false;
      }
      if (roleIdFilter && !entry.frontmatter.roleIds?.includes(roleIdFilter)) {
        return false;
      }
      return true;
    });

    return c.json({ entries: filtered, warnings }, 200);
  });

  app.get("/api/vault/entries/:id", async (c) => {
    const parsedSlug = SlugSchema.safeParse(c.req.param("id"));
    if (!parsedSlug.success) {
      return c.json(
        { error: "Invalid entry slug", issues: parsedSlug.error.issues },
        400,
      );
    }

    const id = parsedSlug.data;
    const relPath = `career/entries/${id}.md`;
    const raw = await vaultRepo.readRawCareerFile(relPath);
    if (raw === null) {
      return c.json({ error: "Entry not found" }, 404);
    }

    try {
      const entry = await vaultRepo.getEntry(id);
      if (entry === null) {
        return c.json({ error: "Entry not found" }, 404);
      }
      return c.json({ entry }, 200);
    } catch (err) {
      return c.json(
        {
          error: err instanceof Error ? err.message : String(err),
          path: relPath,
        },
        422,
      );
    }
  });

  app.post("/api/vault/entries", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = CreateEntryRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid entry payload", issues: parsed.error.issues },
        400,
      );
    }

    const { id, frontmatter, body } = parsed.data;
    const existingRaw = await vaultRepo.readRawCareerFile(
      `career/entries/${id}.md`,
    );
    if (existingRaw !== null) {
      return c.json({ error: `Entry "${id}" already exists` }, 409);
    }

    await vaultRepo.saveEntry(id, frontmatter, body);
    return c.json({ entry: { id, frontmatter, body } }, 201);
  });

  app.put("/api/vault/entries/:id", async (c) => {
    const parsedSlug = SlugSchema.safeParse(c.req.param("id"));
    if (!parsedSlug.success) {
      return c.json(
        { error: "Invalid entry slug", issues: parsedSlug.error.issues },
        400,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = UpdateEntryRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid entry payload", issues: parsed.error.issues },
        400,
      );
    }

    const id = parsedSlug.data;
    const existingRaw = await vaultRepo.readRawCareerFile(
      `career/entries/${id}.md`,
    );
    if (existingRaw === null) {
      return c.json({ error: "Entry not found" }, 404);
    }

    const { frontmatter, body } = parsed.data;
    await vaultRepo.saveEntry(id, frontmatter, body);
    return c.json({ entry: { id, frontmatter, body } }, 200);
  });

  app.delete("/api/vault/entries/:id", async (c) => {
    const parsedSlug = SlugSchema.safeParse(c.req.param("id"));
    if (!parsedSlug.success) {
      return c.json(
        { error: "Invalid entry slug", issues: parsedSlug.error.issues },
        400,
      );
    }

    const id = parsedSlug.data;
    const existingRaw = await vaultRepo.readRawCareerFile(
      `career/entries/${id}.md`,
    );
    if (existingRaw === null) {
      return c.json({ error: "Entry not found" }, 404);
    }

    await vaultRepo.deleteEntry(id);
    return c.json({ deleted: true }, 200);
  });

  // Raw career file access
  app.get("/api/vault/raw", async (c) => {
    const relPath = c.req.query("path");
    if (!relPath) {
      return c.json({ error: "Missing required query parameter: path" }, 400);
    }

    try {
      const content = await vaultRepo.readRawCareerFile(relPath);
      if (content === null) {
        return c.json({ error: "File not found" }, 404);
      }
      return c.json({ path: relPath, content }, 200);
    } catch (err) {
      if (err instanceof InvalidCareerPathError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  app.put("/api/vault/raw", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = WriteRawCareerFileRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid raw file payload", issues: parsed.error.issues },
        400,
      );
    }

    const { path: relPath, content } = parsed.data;
    try {
      const result = await vaultRepo.writeRawCareerFile(relPath, content);
      return c.json(
        {
          path: relPath,
          valid: result.valid,
          ...(result.warning ? { warning: result.warning } : {}),
        },
        200,
      );
    } catch (err) {
      if (err instanceof InvalidCareerPathError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  // Atomic staged apply
  app.post("/api/vault/apply", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = ApplyVaultChangesRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid vault changes payload", issues: parsed.error.issues },
        400,
      );
    }

    try {
      const result = await vaultRepo.applyVaultChanges(parsed.data);
      return c.json({ applied: result.applied, summary: result.summary }, 200);
    } catch (err) {
      if (err instanceof SlugCollisionError) {
        return c.json({ error: err.message, kind: err.kind, id: err.id }, 409);
      }
      if (err instanceof VaultItemNotFoundError) {
        return c.json({ error: err.message, kind: err.kind, id: err.id }, 404);
      }
      if (err instanceof z.ZodError) {
        return c.json(
          { error: "Invalid vault changes payload", issues: err.issues },
          400,
        );
      }
      throw err;
    }
  });
}
