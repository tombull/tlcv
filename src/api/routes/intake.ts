import type { UIMessage } from "ai";
import type { Hono } from "hono";
import { z } from "zod";
import type { DecisionRegistry } from "../../core/decision";
import {
  BrainDumpInputError,
  MAX_BRAIN_DUMP_CHARS,
  runBrainDump,
  runInterviewStream,
} from "../../core/intake";
import {
  LlmNotConfiguredError,
  type LlmRegistry,
  type UsageTracker,
} from "../../core/llm";
import type { VaultRepository } from "../../core/vault/repository";
import {
  LlmUsageRangeSchema,
  SlugSchema,
  VaultChangeSetSchema,
} from "../../shared/schemas";

export interface IntakeRouteDeps {
  vaultRepo: VaultRepository;
  llmRegistry: LlmRegistry;
  decisionRegistry?: DecisionRegistry;
  usageTracker: UsageTracker;
}

const BrainDumpRequestSchema = z.object({
  text: z.string().trim().min(1).max(MAX_BRAIN_DUMP_CHARS),
  filename: z.string().optional(),
  hint: z.string().optional(),
});

const InterviewRequestSchema = z.object({
  messages: z.array(z.any()).min(1),
  target: z
    .object({
      kind: z.enum(["role", "entry"]),
      id: SlugSchema,
    })
    .optional(),
  currentProposal: VaultChangeSetSchema.optional(),
});

export function registerIntakeRoutes(app: Hono, deps: IntakeRouteDeps): void {
  app.get("/api/llm/status", (c) => {
    const llmStatus = deps.llmRegistry.getStatus();
    const decisionStatus = deps.decisionRegistry?.getStatus();
    return c.json(
      {
        roles: {
          ...llmStatus.roles,
          ...(decisionStatus ? { decision: decisionStatus.roleStatus } : {}),
        },
        ...(decisionStatus ? { evaluator: decisionStatus.evaluator } : {}),
      },
      200,
    );
  });

  app.get("/api/llm/usage", async (c) => {
    const rawRange = c.req.query("range") ?? "month";
    const parsedRange = LlmUsageRangeSchema.safeParse(rawRange);
    if (!parsedRange.success) {
      return c.json(
        {
          error:
            'Invalid range query parameter; expected "today", "month", or "all"',
          issues: parsedRange.error.issues,
        },
        400,
      );
    }

    const summary = await deps.usageTracker.getSummary(parsedRange.data);
    return c.json(summary, 200);
  });

  app.post("/api/intake/brain-dump", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = BrainDumpRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid brain-dump payload", issues: parsed.error.issues },
        400,
      );
    }

    try {
      const result = await runBrainDump({
        text: parsed.data.text,
        filename: parsed.data.filename,
        hint: parsed.data.hint,
        vaultRepo: deps.vaultRepo,
        llmRegistry: deps.llmRegistry,
        usageTracker: deps.usageTracker,
      });

      return c.json(
        {
          changeSet: result.changeSet,
          existing: result.existing,
          usage: result.usage,
        },
        200,
      );
    } catch (err) {
      if (err instanceof LlmNotConfiguredError) {
        return c.json(
          { error: err.message, role: err.role, reason: err.reason },
          503,
        );
      }
      if (err instanceof BrainDumpInputError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  app.post("/api/intake/interview", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = InterviewRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid interview payload", issues: parsed.error.issues },
        400,
      );
    }

    try {
      return await runInterviewStream({
        messages: parsed.data.messages as UIMessage[],
        target: parsed.data.target,
        currentProposal: parsed.data.currentProposal,
        vaultRepo: deps.vaultRepo,
        llmRegistry: deps.llmRegistry,
        usageTracker: deps.usageTracker,
      });
    } catch (err) {
      if (err instanceof LlmNotConfiguredError) {
        return c.json(
          { error: err.message, role: err.role, reason: err.reason },
          503,
        );
      }
      throw err;
    }
  });
}
