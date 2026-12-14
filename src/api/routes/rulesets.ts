import type { Hono } from "hono";
import { z } from "zod";
import { getTemplate } from "../../core/templates";
import { STARTER_RULESET_PRESETS } from "../../core/vault/presets";
import {
  VaultItemNotFoundError,
  type VaultRepository,
} from "../../core/vault/repository";
import { RulesetSchema, SlugSchema } from "../../shared/schemas";

const CreateRulesetRequestSchema = z.object({
  id: SlugSchema,
  data: RulesetSchema,
});

const WriteRawRulesetRequestSchema = z.object({
  raw: z.string(),
});

export function registerRulesetRoutes(
  app: Hono,
  vaultRepo: VaultRepository,
): void {
  app.get("/api/rulesets", async (c) => {
    const result = await vaultRepo.listRulesetsSafe();
    return c.json(result, 200);
  });

  // MUST be registered before /api/rulesets/:id so "presets" is not captured as :id.
  app.get("/api/rulesets/presets", (c) => {
    return c.json({ presets: STARTER_RULESET_PRESETS }, 200);
  });

  app.get("/api/rulesets/:id", async (c) => {
    const parsedSlug = SlugSchema.safeParse(c.req.param("id"));
    if (!parsedSlug.success) {
      return c.json(
        { error: "Invalid ruleset slug", issues: parsedSlug.error.issues },
        400,
      );
    }

    const id = parsedSlug.data;
    try {
      const ruleset = await vaultRepo.getRuleset(id);
      if (!ruleset) {
        return c.json({ error: "Ruleset not found" }, 404);
      }
      return c.json({ id: ruleset.id, data: ruleset.data }, 200);
    } catch (err) {
      return c.json(
        {
          error: `Malformed ruleset YAML in rulesets/${id}.yaml (use GET/PUT /api/rulesets/${id}/raw to inspect and repair): ${err instanceof Error ? err.message : String(err)}`,
          path: `rulesets/${id}.yaml`,
        },
        400,
      );
    }
  });

  app.post("/api/rulesets", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = CreateRulesetRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid ruleset payload", issues: parsed.error.issues },
        400,
      );
    }

    const { id, data } = parsed.data;
    try {
      getTemplate(data.template);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Unknown template" },
        400,
      );
    }

    const existingRaw = await vaultRepo.readRawRulesetFile(id);
    if (existingRaw !== null) {
      return c.json({ error: `Ruleset "${id}" already exists` }, 409);
    }

    await vaultRepo.saveRuleset(id, data);
    return c.json({ id, data }, 201);
  });

  app.put("/api/rulesets/:id", async (c) => {
    const parsedSlug = SlugSchema.safeParse(c.req.param("id"));
    if (!parsedSlug.success) {
      return c.json(
        { error: "Invalid ruleset slug", issues: parsedSlug.error.issues },
        400,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = RulesetSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid ruleset payload", issues: parsed.error.issues },
        400,
      );
    }

    const id = parsedSlug.data;
    const data = parsed.data;
    try {
      getTemplate(data.template);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Unknown template" },
        400,
      );
    }

    const existingRaw = await vaultRepo.readRawRulesetFile(id);
    if (existingRaw === null) {
      return c.json({ error: "Ruleset not found" }, 404);
    }

    await vaultRepo.saveRuleset(id, data);
    return c.json({ id, data }, 200);
  });

  app.delete("/api/rulesets/:id", async (c) => {
    const parsedSlug = SlugSchema.safeParse(c.req.param("id"));
    if (!parsedSlug.success) {
      return c.json(
        { error: "Invalid ruleset slug", issues: parsedSlug.error.issues },
        400,
      );
    }

    const id = parsedSlug.data;
    try {
      await vaultRepo.deleteRuleset(id);
      return c.json({ deleted: true }, 200);
    } catch (err) {
      if (err instanceof VaultItemNotFoundError) {
        return c.json({ error: "Ruleset not found" }, 404);
      }
      throw err;
    }
  });

  app.get("/api/rulesets/:id/raw", async (c) => {
    const parsedSlug = SlugSchema.safeParse(c.req.param("id"));
    if (!parsedSlug.success) {
      return c.json(
        { error: "Invalid ruleset slug", issues: parsedSlug.error.issues },
        400,
      );
    }

    const id = parsedSlug.data;
    const raw = await vaultRepo.readRawRulesetFile(id);
    if (raw === null) {
      return c.json({ error: "Ruleset not found" }, 404);
    }

    return c.json({ id, path: `rulesets/${id}.yaml`, raw }, 200);
  });

  app.put("/api/rulesets/:id/raw", async (c) => {
    const parsedSlug = SlugSchema.safeParse(c.req.param("id"));
    if (!parsedSlug.success) {
      return c.json(
        { error: "Invalid ruleset slug", issues: parsedSlug.error.issues },
        400,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = WriteRawRulesetRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid raw ruleset payload", issues: parsed.error.issues },
        400,
      );
    }

    const id = parsedSlug.data;
    const result = await vaultRepo.writeRawRulesetFile(id, parsed.data.raw);
    return c.json(
      {
        id,
        path: `rulesets/${id}.yaml`,
        valid: result.valid,
        ...(result.error ? { error: result.error } : {}),
        ...(result.ruleset ? { ruleset: result.ruleset } : {}),
      },
      200,
    );
  });
}
