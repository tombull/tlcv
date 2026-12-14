import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { DecisionRegistry } from "../../core/decision";
import { runGenerationLoop } from "../../core/engine";
import type { LlmRegistry, UsageTracker } from "../../core/llm";
import type { PdfRenderer } from "../../core/ports/pdf-renderer";
import { getTemplate } from "../../core/templates";
import type { VaultRepository } from "../../core/vault/repository";
import {
  GenerateCvRequestSchema,
  type RulesetRecord,
} from "../../shared/schemas";

export interface GenerateRouteDeps {
  vaultRepo: VaultRepository;
  pdfRenderer: PdfRenderer;
  llmRegistry: LlmRegistry;
  decisionRegistry: DecisionRegistry;
  usageTracker: UsageTracker;
}

export function registerGenerateRoutes(
  app: Hono,
  deps: GenerateRouteDeps,
): void {
  app.post("/api/generate", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = GenerateCvRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid generation payload", issues: parsed.error.issues },
        400,
      );
    }

    let ruleset: RulesetRecord | null;
    try {
      ruleset = await deps.vaultRepo.getRuleset(parsed.data.rulesetId);
    } catch (err) {
      return c.json(
        {
          error: `Malformed ruleset YAML in rulesets/${parsed.data.rulesetId}.yaml: ${err instanceof Error ? err.message : String(err)}`,
        },
        400,
      );
    }

    if (!ruleset) {
      return c.json(
        { error: `Ruleset "${parsed.data.rulesetId}" not found` },
        404,
      );
    }

    const templateId = parsed.data.templateId ?? ruleset.data.template;
    try {
      getTemplate(templateId);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Unknown template" },
        400,
      );
    }

    const draftStatus = deps.llmRegistry.getStatus().roles.draft;
    const decisionStatus = deps.decisionRegistry.getStatus();
    const missingRoles: string[] = [];
    if (!draftStatus.configured) {
      missingRoles.push("draft");
    }
    if (decisionStatus.evaluator.mode === "unconfigured") {
      missingRoles.push("decision");
    }

    if (missingRoles.length > 0) {
      const reasons: string[] = [];
      if (!draftStatus.configured) {
        reasons.push(
          draftStatus.reason
            ? `draft (${draftStatus.reason})`
            : "draft model not configured",
        );
      }
      if (decisionStatus.evaluator.mode === "unconfigured") {
        reasons.push(
          decisionStatus.evaluator.reason
            ? `evaluator (${decisionStatus.evaluator.reason})`
            : "evaluator not configured",
        );
      }

      return c.json(
        {
          error: `CV generation is not configured: ${reasons.join("; ")}`,
          missingRoles,
          details: {
            draft: draftStatus,
            evaluator: decisionStatus.evaluator,
          },
        },
        503,
      );
    }

    const { roles } = await deps.vaultRepo.listRolesSafe();
    if (roles.length === 0) {
      return c.json(
        {
          error:
            "Career vault has no roles yet. Add at least one role in the Vault before generating a CV.",
        },
        400,
      );
    }

    const resolvedRuleset = ruleset;
    const maxTurns = parsed.data.maxTurns ?? resolvedRuleset.data.maxTurns;

    return streamSSE(c, async (stream) => {
      const abortController = new AbortController();
      const onReqAbort = () => {
        abortController.abort();
      };

      stream.onAbort(() => {
        abortController.abort();
      });
      if (c.req.raw.signal.aborted) {
        abortController.abort();
      } else {
        c.req.raw.signal.addEventListener("abort", onReqAbort, { once: true });
      }

      try {
        await runGenerationLoop({
          rulesetId: resolvedRuleset.id,
          ruleset: resolvedRuleset.data,
          request: parsed.data.request,
          adHocDirectives: parsed.data.adHocDirectives,
          templateId,
          maxTurns,
          vaultRepo: deps.vaultRepo,
          pdfRenderer: deps.pdfRenderer,
          llmRegistry: deps.llmRegistry,
          decisionRegistry: deps.decisionRegistry,
          usageTracker: deps.usageTracker,
          signal: abortController.signal,
          onEvent: async (event) => {
            if (!stream.aborted) {
              await stream.writeSSE({
                event: event.type,
                data: JSON.stringify(event),
              });
            }
          },
        });
      } catch (err) {
        const isAbort =
          abortController.signal.aborted ||
          (err instanceof Error && err.name === "AbortError");
        if (!isAbort && !stream.aborted) {
          const message =
            err instanceof Error && err.message
              ? err.message
              : "Unexpected error during CV generation";
          const code = err instanceof Error && err.name ? err.name : undefined;
          await stream.writeSSE({
            event: "run:error",
            data: JSON.stringify({
              type: "run:error",
              message,
              ...(code ? { code } : {}),
            }),
          });
        }
      } finally {
        c.req.raw.signal.removeEventListener("abort", onReqAbort);
      }
    });
  });
}
