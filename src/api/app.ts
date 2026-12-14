import { Hono } from "hono";
import { z } from "zod";
import {
  createDecisionRegistry,
  type DecisionRegistry,
} from "../core/decision";
import { createLlmRegistry, type LlmRegistry, UsageTracker } from "../core/llm";
import type { PdfRenderer } from "../core/ports/pdf-renderer";
import { getTemplate } from "../core/templates";
import { renderCvToHtml } from "../core/templates/render";
import type { VaultRepository } from "../core/vault/repository";
import { CvDocumentSchema, SlugSchema } from "../shared/schemas";
import { registerGenerateRoutes } from "./routes/generate";
import { registerIntakeRoutes } from "./routes/intake";
import { registerRulesetRoutes } from "./routes/rulesets";
import { registerVaultRoutes } from "./routes/vault";

export interface AppDeps {
  vaultRepo: VaultRepository;
  pdfRenderer: PdfRenderer;
  llmRegistry?: LlmRegistry;
  decisionRegistry?: DecisionRegistry;
  usageTracker?: UsageTracker;
  dataDir: string;
}

const RenderHtmlRequestSchema = z.object({
  cv: CvDocumentSchema,
  templateId: z.string().min(1).optional(),
  showSchema: z.boolean().optional(),
});

const RenderPdfRequestSchema = z.object({
  cv: CvDocumentSchema,
  templateId: z.string().min(1).optional(),
});

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  const llmRegistry = deps.llmRegistry ?? createLlmRegistry({});
  const decisionRegistry =
    deps.decisionRegistry ?? createDecisionRegistry({}, llmRegistry);
  const usageTracker =
    deps.usageTracker ?? new UsageTracker({ store: deps.vaultRepo.getStore() });

  app.get("/api/health", (c) => {
    return c.json({ ok: true, dataDir: deps.dataDir }, 200);
  });

  app.get("/api/vault/summary", async (c) => {
    const summary = await deps.vaultRepo.loadVaultSummary();
    return c.json(summary, 200);
  });

  registerVaultRoutes(app, deps.vaultRepo);
  registerRulesetRoutes(app, deps.vaultRepo);
  registerIntakeRoutes(app, {
    vaultRepo: deps.vaultRepo,
    llmRegistry,
    decisionRegistry,
    usageTracker,
  });
  registerGenerateRoutes(app, {
    vaultRepo: deps.vaultRepo,
    pdfRenderer: deps.pdfRenderer,
    llmRegistry,
    decisionRegistry,
    usageTracker,
  });

  app.get("/api/outputs/:slug", async (c) => {
    const rawSlug = c.req.param("slug");
    const parsedSlug = SlugSchema.safeParse(rawSlug);
    if (!parsedSlug.success) {
      return c.json(
        { error: "Invalid output slug", issues: parsedSlug.error.issues },
        400,
      );
    }

    const output = await deps.vaultRepo.getOutput(parsedSlug.data);
    if (!output) {
      return c.json({ error: "Output not found" }, 404);
    }

    return c.json(
      {
        cv: output.cv,
        meta: output.meta,
        request: output.request,
      },
      200,
    );
  });

  app.post("/api/render/html", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = RenderHtmlRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid request payload", issues: parsed.error.issues },
        400,
      );
    }

    const templateId = parsed.data.templateId ?? "generic";
    try {
      getTemplate(templateId);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Unknown template" },
        400,
      );
    }

    const html = renderCvToHtml(parsed.data.cv, templateId, {
      showSchema: parsed.data.showSchema,
    });

    return c.body(html, 200, {
      "Content-Type": "text/html; charset=utf-8",
    });
  });

  app.post("/api/render/pdf", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = RenderPdfRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid request payload", issues: parsed.error.issues },
        400,
      );
    }

    const templateId = parsed.data.templateId ?? "generic";
    try {
      getTemplate(templateId);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Unknown template" },
        400,
      );
    }

    const html = renderCvToHtml(parsed.data.cv, templateId, {
      showSchema: false,
    });
    const { pdf, pageCount } = await deps.pdfRenderer.renderHtmlToPdf(html);

    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "X-Page-Count": String(pageCount),
        "Content-Disposition": 'inline; filename="cv.pdf"',
        "Access-Control-Expose-Headers": "X-Page-Count",
      },
    });
  });

  return app;
}
