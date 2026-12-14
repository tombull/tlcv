import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import {
  DocumentParseError,
  detectDocumentKind,
  MAX_BINARY_FILE_BYTES,
  MAX_EXTRACTED_CHARS,
  MAX_TEXT_FILE_BYTES,
  parseUploadedFile,
} from "../src/web/lib/document-parser";

function createMockFile(
  name: string,
  content: string | Uint8Array,
  overrideSize?: number,
): Pick<File, "name" | "size" | "text" | "arrayBuffer"> {
  const bytes =
    typeof content === "string" ? new TextEncoder().encode(content) : content;
  return {
    name,
    size: overrideSize ?? bytes.byteLength,
    async text() {
      return typeof content === "string"
        ? content
        : new TextDecoder().decode(content);
    },
    async arrayBuffer() {
      return bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
    },
  };
}

describe("detectDocumentKind", () => {
  it("classifies supported extensions case-insensitively", () => {
    expect(detectDocumentKind("notes.md")).toBe("text");
    expect(detectDocumentKind("NOTES.TXT")).toBe("text");
    expect(detectDocumentKind("resume-2024.PDF")).toBe("pdf");
    expect(detectDocumentKind("cv.docx")).toBe("office");
    expect(detectDocumentKind("deck.PPTX")).toBe("office");
    expect(detectDocumentKind("skills.xlsx")).toBe("office");
  });

  it("returns null for unsupported extensions", () => {
    expect(detectDocumentKind("old.doc")).toBeNull();
    expect(detectDocumentKind("photo.png")).toBeNull();
    expect(detectDocumentKind("archive.zip")).toBeNull();
  });
});

describe("parseUploadedFile validation & text handling", () => {
  it("parses .md and .txt files cleanly", async () => {
    const file = createMockFile(
      "career.md",
      "# Experience\n\nLed platform team.",
    );
    const result = await parseUploadedFile(file);
    expect(result).toEqual({
      text: "# Experience\n\nLed platform team.",
      kind: "text",
      filename: "career.md",
    });
  });

  it("rejects legacy .doc files with a helpful re-save message", async () => {
    const file = createMockFile("resume-2008.doc", new Uint8Array([1, 2, 3]));
    await expect(parseUploadedFile(file)).rejects.toThrow(DocumentParseError);
    await expect(parseUploadedFile(file)).rejects.toThrow(
      /Legacy binary Office file/i,
    );
  });

  it("rejects unsupported extensions", async () => {
    const file = createMockFile("headshot.png", new Uint8Array([1, 2, 3]));
    await expect(parseUploadedFile(file)).rejects.toThrow(/Unsupported file/i);
  });

  it("enforces separate size caps for text (200 KB) vs binary (10 MB)", async () => {
    const oversizedText = createMockFile(
      "huge.txt",
      "x",
      MAX_TEXT_FILE_BYTES + 1,
    );
    await expect(parseUploadedFile(oversizedText)).rejects.toThrow(/200 KB/);

    const oversizedPdf = createMockFile(
      "huge.pdf",
      new Uint8Array([1]),
      MAX_BINARY_FILE_BYTES + 1,
    );
    await expect(parseUploadedFile(oversizedPdf)).rejects.toThrow(/10 MB/);
  });

  it("enforces the 200,000 character cap on extracted text", async () => {
    const hugeMarkdown = "a".repeat(MAX_EXTRACTED_CHARS + 10);
    const file = createMockFile("long.pdf", new Uint8Array([1, 2, 3]));
    await expect(
      parseUploadedFile(file, {
        parsePdf: async () => ({
          pdfType: "TextBased",
          markdown: hugeMarkdown,
          pageCount: 50,
        }),
      }),
    ).rejects.toThrow(/character limit/i);
  });
});

describe("parseUploadedFile PDF classification handling", () => {
  it("extracts TextBased PDFs without warning", async () => {
    const file = createMockFile("cv.pdf", new Uint8Array([0x25, 0x50, 0x44]));
    const result = await parseUploadedFile(file, {
      parsePdf: async () => ({
        pdfType: "TextBased",
        markdown: "# Samantha Example\n\nChief Widget Architect",
        pageCount: 2,
      }),
    });

    expect(result).toEqual({
      text: "# Samantha Example\n\nChief Widget Architect",
      kind: "pdf",
      filename: "cv.pdf",
      pageCount: 2,
      pdfType: "TextBased",
    });
    expect(result.warning).toBeUndefined();
  });

  it("extracts Mixed PDFs and attaches an amber warning with skipped pages", async () => {
    const file = createMockFile("portfolio.pdf", new Uint8Array([1, 2, 3]));
    const result = await parseUploadedFile(file, {
      parsePdf: async () => ({
        pdfType: "Mixed",
        markdown: "Extracted text from page 1.",
        pageCount: 3,
        pagesNeedingOcr: [2, 3],
      }),
    });

    expect(result.text).toBe("Extracted text from page 1.");
    expect(result.pdfType).toBe("Mixed");
    expect(result.warning).toContain("pages 2, 3 skipped");
  });

  it("blocks Scanned and ImageBased PDFs with a clear error", async () => {
    const file = createMockFile("scan.pdf", new Uint8Array([1, 2, 3]));

    await expect(
      parseUploadedFile(file, {
        parsePdf: async () => ({
          pdfType: "Scanned",
          markdown: "",
          pageCount: 2,
        }),
      }),
    ).rejects.toThrow(/scanned or image-only/i);

    await expect(
      parseUploadedFile(file, {
        parsePdf: async () => ({
          pdfType: "ImageBased",
          markdown: "",
          pageCount: 1,
        }),
      }),
    ).rejects.toThrow(/scanned or image-only/i);
  });

  it("rejects TextBased PDFs that yield empty text", async () => {
    const file = createMockFile("blank.pdf", new Uint8Array([1, 2, 3]));
    await expect(
      parseUploadedFile(file, {
        parsePdf: async () => ({
          pdfType: "TextBased",
          markdown: "   \n  ",
          pageCount: 1,
        }),
      }),
    ).rejects.toThrow(/No readable text/i);
  });
});

describe("parseUploadedFile Office handling", () => {
  it("extracts Office markdown and frees WASM handle in finally", async () => {
    const free = vi.fn();
    const file = createMockFile("cv.docx", new Uint8Array([0x50, 0x4b]));
    const result = await parseUploadedFile(file, {
      parseOffice: async () => ({
        toMarkdown: () => "# Samantha Example\n\n- Built distributed gizmos",
        free,
      }),
    });

    expect(result).toEqual({
      text: "# Samantha Example\n\n- Built distributed gizmos",
      kind: "office",
      filename: "cv.docx",
    });
    expect(free).toHaveBeenCalledTimes(1);
  });

  it("frees WASM handle even when toMarkdown throws, and rejects empty output", async () => {
    const free = vi.fn();
    const file = createMockFile("broken.pptx", new Uint8Array([0x50, 0x4b]));
    await expect(
      parseUploadedFile(file, {
        parseOffice: async () => ({
          toMarkdown: () => {
            throw new Error("corrupt archive");
          },
          free,
        }),
      }),
    ).rejects.toThrow(/Failed to parse Office document.*corrupt archive/);
    expect(free).toHaveBeenCalledTimes(1);

    const emptyFile = createMockFile(
      "empty.xlsx",
      new Uint8Array([0x50, 0x4b]),
    );
    await expect(
      parseUploadedFile(emptyFile, {
        parseOffice: async () => ({
          toMarkdown: () => "   ",
        }),
      }),
    ).rejects.toThrow(/No readable text/i);
  });
});

describe("Real WASM smoke tests", () => {
  it("parses a real pdf-lib generated PDF via @firecrawl/pdf-inspector-wasm", async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const page = pdfDoc.addPage([595, 842]);
    page.drawText("Samantha Example - Chief Widget Architect", {
      x: 50,
      y: 780,
      size: 16,
      font,
    });
    page.drawText(
      "Led Example Widget Corp architecture from 2021 to present, scaling distributed gizmos across regions.",
      {
        x: 50,
        y: 740,
        size: 11,
        font,
      },
    );
    const pdfBytes = await pdfDoc.save();

    const pdfInspector = await import("@firecrawl/pdf-inspector-wasm");
    const wasmBytes = readFileSync(
      path.resolve(
        process.cwd(),
        "node_modules/@firecrawl/pdf-inspector-wasm/pdf_inspector_wasm_bg.wasm",
      ),
    );
    pdfInspector.initSync({ module: wasmBytes });

    const file = createMockFile("generated-cv.pdf", pdfBytes);
    const result = await parseUploadedFile(file, {
      parsePdf: async (bytes) =>
        pdfInspector.processPdf(bytes, { profile: "compact" }),
    });

    expect(result.kind).toBe("pdf");
    expect(result.pdfType).toBe("TextBased");
    expect(result.pageCount).toBe(1);
    expect(result.text).toContain("Samantha Example");
    expect(result.text).toContain("Example Widget Corp");
    expect(result.warning).toBeUndefined();
  });

  it("initializes @iyulab/undoc WASM binary and reports docx/pptx/xlsx support", async () => {
    const bg = await import("@iyulab/undoc/undoc_wasm_bg.js");
    const wasmBytes = readFileSync(
      path.resolve(
        process.cwd(),
        "node_modules/@iyulab/undoc/undoc_wasm_bg.wasm",
      ),
    );
    const module = new WebAssembly.Module(wasmBytes);
    const instance = new WebAssembly.Instance(module, {
      "./undoc_wasm_bg.js": bg as unknown as WebAssembly.ModuleImports,
    });
    bg.__wbg_set_wasm(instance.exports);
    (instance.exports.__wbindgen_start as () => void)();

    const formats = JSON.parse(bg.supportedFormats()) as Array<{
      extension: string;
      name: string;
    }>;
    const extensions = formats.map((f) => f.extension);
    expect(extensions).toContain("docx");
    expect(extensions).toContain("pptx");
    expect(extensions).toContain("xlsx");
  });
});
