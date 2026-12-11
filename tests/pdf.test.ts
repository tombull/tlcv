import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterAll, describe, expect, it } from "vitest";
import { PlaywrightPdfRenderer } from "../src/adapters/playwright-pdf-renderer";
import { listTemplates } from "../src/core/templates";
import { renderCvToHtml } from "../src/core/templates/render";
import { CvDocumentSchema } from "../src/shared/schemas/cv";

const SAMPLE_CV_PATH = path.resolve(
  process.cwd(),
  "data.example/outputs/sample-full/cv.json",
);

describe("PlaywrightPdfRenderer", () => {
  const renderer = new PlaywrightPdfRenderer();

  afterAll(async () => {
    await renderer.close();
  });

  it("renders sample-full/cv.json to a valid PDF with accurate pageCount for every template", async () => {
    const raw = JSON.parse(readFileSync(SAMPLE_CV_PATH, "utf-8"));
    const cv = CvDocumentSchema.parse(raw);

    for (const template of listTemplates()) {
      const html = renderCvToHtml(cv, template.id);
      const result = await renderer.renderHtmlToPdf(html);

      expect(result.pdf, template.id).toBeInstanceOf(Uint8Array);
      expect(result.pdf.byteLength, template.id).toBeGreaterThan(1000);

      const header = new TextDecoder("ascii").decode(result.pdf.subarray(0, 5));
      expect(header, template.id).toBe("%PDF-");

      expect(result.pageCount, template.id).toBeGreaterThanOrEqual(1);

      const parsedDoc = await PDFDocument.load(result.pdf);
      expect(result.pageCount, template.id).toBe(parsedDoc.getPageCount());
    }
  }, 60_000);
});
