import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LocalFsVaultStore } from "../src/adapters/local-fs-vault-store";
import { createApp } from "../src/api/app";
import type { PdfRenderer } from "../src/core/ports/pdf-renderer";
import { VaultRepository } from "../src/core/vault/repository";
import { CvDocumentSchema } from "../src/shared/schemas/cv";

const EXAMPLE_DATA_DIR = path.resolve(process.cwd(), "data.example");
const SAMPLE_CV_PATH = path.resolve(
  EXAMPLE_DATA_DIR,
  "outputs/sample-full/cv.json",
);

const MOCK_PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n%mock\n%%EOF\n");

function createTestApp() {
  const store = new LocalFsVaultStore(EXAMPLE_DATA_DIR);
  const vaultRepo = new VaultRepository(store);
  let lastRenderedHtml = "";

  const mockPdfRenderer: PdfRenderer = {
    async renderHtmlToPdf(html: string) {
      lastRenderedHtml = html;
      return {
        pdf: MOCK_PDF_BYTES,
        pageCount: 2,
      };
    },
  };

  const app = createApp({
    vaultRepo,
    pdfRenderer: mockPdfRenderer,
    dataDir: EXAMPLE_DATA_DIR,
  });

  return { app, getLastRenderedHtml: () => lastRenderedHtml };
}

function loadSampleCv() {
  return CvDocumentSchema.parse(
    JSON.parse(readFileSync(SAMPLE_CV_PATH, "utf-8")),
  );
}

describe("Hono API", () => {
  it("GET /api/health returns ok and dataDir", async () => {
    const { app } = createTestApp();
    const res = await app.request("/api/health");

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; dataDir: string };
    expect(body).toEqual({
      ok: true,
      dataDir: EXAMPLE_DATA_DIR,
    });
  });

  it("GET /api/vault/summary returns counts and outputSlugs for data.example", async () => {
    const { app } = createTestApp();
    const res = await app.request("/api/vault/summary");

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      hasProfile: boolean;
      roleCount: number;
      entryCount: number;
      rulesetCount: number;
      outputSlugs: string[];
      warnings: unknown[];
    };
    expect(body.hasProfile).toBe(true);
    expect(body.roleCount).toBeGreaterThanOrEqual(2);
    expect(body.entryCount).toBeGreaterThanOrEqual(2);
    expect(body.rulesetCount).toBeGreaterThanOrEqual(1);
    expect(body.outputSlugs).toContain("sample-full");
    expect(body.warnings).toEqual([]);
  });

  it("GET /api/outputs/:slug returns sample-full, 404 for missing, and 400 for invalid slug", async () => {
    const { app } = createTestApp();

    const okRes = await app.request("/api/outputs/sample-full");
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as {
      cv: { header: { fullName: string } };
      meta: { templateId: string };
      request: string;
    };
    expect(okBody.cv.header.fullName).toBe("Samantha Example");
    expect(okBody.meta.templateId).toBe("generic");
    expect(typeof okBody.request).toBe("string");

    const missingRes = await app.request("/api/outputs/missing");
    expect(missingRes.status).toBe(404);
    expect(await missingRes.json()).toEqual({ error: "Output not found" });

    const invalidRes = await app.request("/api/outputs/INVALID_SLUG!");
    expect(invalidRes.status).toBe(400);
  });

  it("POST /api/render/html renders valid CV HTML and rejects invalid inputs", async () => {
    const { app } = createTestApp();
    const cv = loadSampleCv();

    const okRes = await app.request("/api/render/html", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cv, templateId: "generic", showSchema: true }),
    });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Content-Type")).toContain("text/html");
    const html = await okRes.text();
    expect(html).toContain(".cv-page");
    expect(html).toContain("Samantha Example");
    expect(html).toContain('class="show-schema"');

    const badJsonRes = await app.request("/api/render/html", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not-json",
    });
    expect(badJsonRes.status).toBe(400);

    const badSchemaRes = await app.request("/api/render/html", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cv: { header: {} } }),
    });
    expect(badSchemaRes.status).toBe(400);

    const badTemplateRes = await app.request("/api/render/html", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cv, templateId: "does-not-exist" }),
    });
    expect(badTemplateRes.status).toBe(400);
  });

  it("POST /api/render/pdf returns PDF bytes with X-Page-Count and rejects invalid inputs", async () => {
    const { app, getLastRenderedHtml } = createTestApp();
    const cv = loadSampleCv();

    const okRes = await app.request("/api/render/pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cv, templateId: "generic" }),
    });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Content-Type")).toBe("application/pdf");
    expect(okRes.headers.get("X-Page-Count")).toBe("2");
    expect(okRes.headers.get("Content-Disposition")).toBe(
      'inline; filename="cv.pdf"',
    );
    expect(okRes.headers.get("Access-Control-Expose-Headers")).toBe(
      "X-Page-Count",
    );

    const bytes = new Uint8Array(await okRes.arrayBuffer());
    const prefix = new TextDecoder("ascii").decode(bytes.subarray(0, 5));
    expect(prefix).toBe("%PDF-");
    expect(getLastRenderedHtml()).toContain(".cv-page");
    expect(getLastRenderedHtml()).not.toContain('class="show-schema"');

    const badSchemaRes = await app.request("/api/render/pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cv: {} }),
    });
    expect(badSchemaRes.status).toBe(400);

    const badTemplateRes = await app.request("/api/render/pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cv, templateId: "unknown" }),
    });
    expect(badTemplateRes.status).toBe(400);
  });
});
