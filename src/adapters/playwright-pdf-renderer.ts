import { PDFDocument } from "pdf-lib";
import { type Browser, chromium } from "playwright";
import type { PdfRenderer, PdfRenderResult } from "../core/ports/pdf-renderer";

export class PlaywrightPdfRenderer implements PdfRenderer {
  private browserPromise: Promise<Browser> | null = null;

  private getBrowser(): Promise<Browser> {
    if (!this.browserPromise) {
      const launchPromise = chromium
        .launch({ headless: true })
        .then((browser) => {
          browser.on("disconnected", () => {
            if (this.browserPromise === launchPromise) {
              this.browserPromise = null;
            }
          });
          return browser;
        })
        .catch((error) => {
          if (this.browserPromise === launchPromise) {
            this.browserPromise = null;
          }
          throw error;
        });

      this.browserPromise = launchPromise;
    }

    return this.browserPromise;
  }

  async renderHtmlToPdf(html: string): Promise<PdfRenderResult> {
    const browser = await this.getBrowser();
    const page = await browser.newPage();

    try {
      await page.setContent(html, { waitUntil: "networkidle" });
      const pdfBuffer = await page.pdf({
        format: "A4",
        printBackground: true,
        preferCSSPageSize: true,
      });
      const pdf = new Uint8Array(pdfBuffer);
      const pdfDoc = await PDFDocument.load(pdf);
      const pageCount = pdfDoc.getPageCount();

      return { pdf, pageCount };
    } finally {
      await page.close();
    }
  }

  async close(): Promise<void> {
    if (!this.browserPromise) {
      return;
    }

    const promise = this.browserPromise;
    this.browserPromise = null;

    const browser = await promise;
    await browser.close();
  }
}
