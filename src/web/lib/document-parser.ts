export const MAX_TEXT_FILE_BYTES = 200 * 1024;
export const MAX_BINARY_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_EXTRACTED_CHARS = 200_000;

export const SUPPORTED_EXTENSIONS = [
  ".md",
  ".txt",
  ".pdf",
  ".docx",
  ".pptx",
  ".xlsx",
] as const;

export const ACCEPT_FILE_TYPES = [
  ".md",
  ".txt",
  ".pdf",
  ".docx",
  ".pptx",
  ".xlsx",
  "text/markdown",
  "text/plain",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
].join(",");

export type DocumentKind = "text" | "pdf" | "office";

export interface ParsedDocumentResult {
  text: string;
  kind: DocumentKind;
  filename: string;
  warning?: string;
  pageCount?: number;
  pdfType?: string;
}

export interface PdfExtractionOutput {
  pdfType: string;
  markdown?: string;
  pageCount?: number;
  pagesNeedingOcr?: number[];
}

export interface OfficeDocumentHandle {
  toMarkdown(): string;
  free?: () => void;
}

export interface DocumentParserAdapters {
  parsePdf?: (bytes: Uint8Array) => Promise<PdfExtractionOutput>;
  parseOffice?: (bytes: Uint8Array) => Promise<OfficeDocumentHandle>;
}

export class DocumentParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocumentParseError";
  }
}

export function detectDocumentKind(filename: string): DocumentKind | null {
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith(".md") || lower.endsWith(".txt")) {
    return "text";
  }
  if (lower.endsWith(".pdf")) {
    return "pdf";
  }
  if (
    lower.endsWith(".docx") ||
    lower.endsWith(".pptx") ||
    lower.endsWith(".xlsx")
  ) {
    return "office";
  }
  return null;
}

let pdfInspectorReady: Promise<
  typeof import("@firecrawl/pdf-inspector-wasm")
> | null = null;

async function loadPdfInspector(): Promise<
  typeof import("@firecrawl/pdf-inspector-wasm")
> {
  if (!pdfInspectorReady) {
    pdfInspectorReady = (async () => {
      const [mod, wasmUrlMod] = await Promise.all([
        import("@firecrawl/pdf-inspector-wasm"),
        import("@firecrawl/pdf-inspector-wasm/pdf_inspector_wasm_bg.wasm?url"),
      ]);
      await mod.default({ module_or_path: wasmUrlMod.default });
      return mod;
    })().catch((err) => {
      pdfInspectorReady = null;
      throw err;
    });
  }
  return pdfInspectorReady;
}

let undocReady: Promise<
  typeof import("@iyulab/undoc/undoc_wasm_bg.js")
> | null = null;

async function instantiateWasmFromUrl(
  wasmUrl: string,
  imports: WebAssembly.Imports,
): Promise<WebAssembly.Instance> {
  const response = await fetch(wasmUrl);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch WASM binary (${response.status} ${response.statusText})`,
    );
  }

  if (typeof WebAssembly.instantiateStreaming === "function") {
    try {
      const { instance } = await WebAssembly.instantiateStreaming(
        response.clone(),
        imports,
      );
      return instance;
    } catch {
      // Fall back to ArrayBuffer instantiation if MIME type is not application/wasm
    }
  }

  const bytes = await response.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, imports);
  return instance;
}

async function loadUndoc(): Promise<
  typeof import("@iyulab/undoc/undoc_wasm_bg.js")
> {
  if (!undocReady) {
    undocReady = (async () => {
      const [bg, wasmUrlMod] = await Promise.all([
        import("@iyulab/undoc/undoc_wasm_bg.js"),
        import("@iyulab/undoc/undoc_wasm_bg.wasm?url"),
      ]);
      const instance = await instantiateWasmFromUrl(wasmUrlMod.default, {
        "./undoc_wasm_bg.js": bg as unknown as WebAssembly.ModuleImports,
      });
      bg.__wbg_set_wasm(instance.exports);
      const start = instance.exports.__wbindgen_start;
      if (typeof start === "function") {
        (start as () => void)();
      }
      return bg;
    })().catch((err) => {
      undocReady = null;
      throw err;
    });
  }
  return undocReady;
}

function normalizePdfType(pdfType: string): string {
  return pdfType
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

function formatMixedPdfWarning(pagesNeedingOcr?: number[]): string {
  const pages =
    pagesNeedingOcr && pagesNeedingOcr.length > 0
      ? ` (pages ${pagesNeedingOcr.join(", ")} skipped)`
      : "";
  return `This PDF appears to contain a mix of text and scanned/image-only pages${pages}. Text-based pages were extracted below, but image-only pages were skipped — please review before extracting drafts.`;
}

function formatMaxSizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${Math.round(bytes / (1024 * 1024))} MB`;
  }
  return `${Math.round(bytes / 1024)} KB`;
}

export async function parseUploadedFile(
  file: Pick<File, "name" | "size" | "text" | "arrayBuffer">,
  adapters?: DocumentParserAdapters,
): Promise<ParsedDocumentResult> {
  const kind = detectDocumentKind(file.name);
  if (!kind) {
    const lower = file.name.trim().toLowerCase();
    if (
      lower.endsWith(".doc") ||
      lower.endsWith(".ppt") ||
      lower.endsWith(".xls")
    ) {
      throw new DocumentParseError(
        `Legacy binary Office file "${file.name}" is not supported. Please re-save it as .docx, .pptx, .xlsx, or .pdf and try again.`,
      );
    }
    throw new DocumentParseError(
      `Unsupported file "${file.name}". Please upload a ${SUPPORTED_EXTENSIONS.join(", ")} file.`,
    );
  }

  const maxBytes =
    kind === "text" ? MAX_TEXT_FILE_BYTES : MAX_BINARY_FILE_BYTES;
  if (file.size > maxBytes) {
    throw new DocumentParseError(
      `File "${file.name}" is too large (${Math.ceil(file.size / 1024).toLocaleString()} KB). Maximum supported size for ${kind === "text" ? "text" : "document"} files is ${formatMaxSizeLabel(maxBytes)}.`,
    );
  }

  if (kind === "text") {
    const content = await file.text();
    if (content.length > MAX_EXTRACTED_CHARS) {
      throw new DocumentParseError(
        `File "${file.name}" exceeds the ${MAX_EXTRACTED_CHARS.toLocaleString()} character limit.`,
      );
    }
    return {
      text: content,
      kind,
      filename: file.name,
    };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());

  if (kind === "pdf") {
    let result: PdfExtractionOutput;
    try {
      if (adapters?.parsePdf) {
        result = await adapters.parsePdf(bytes);
      } else {
        const pdfInspector = await loadPdfInspector();
        result = pdfInspector.processPdf(bytes, { profile: "compact" });
      }
    } catch (err) {
      if (err instanceof DocumentParseError) {
        throw err;
      }
      throw new DocumentParseError(
        `Failed to parse PDF "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const normalizedType = normalizePdfType(result.pdfType);
    if (normalizedType === "scanned" || normalizedType === "imagebased") {
      throw new DocumentParseError(
        `PDF "${file.name}" appears to be scanned or image-only and has no selectable text layer to extract locally. Run OCR or copy/paste the text manually instead.`,
      );
    }

    const extracted = (result.markdown ?? "").trim();
    if (extracted.length === 0) {
      throw new DocumentParseError(
        `No readable text could be extracted from PDF "${file.name}".`,
      );
    }

    if (extracted.length > MAX_EXTRACTED_CHARS) {
      throw new DocumentParseError(
        `Extracted text from "${file.name}" (${extracted.length.toLocaleString()} chars) exceeds the ${MAX_EXTRACTED_CHARS.toLocaleString()} character limit.`,
      );
    }

    return {
      text: extracted,
      kind: "pdf",
      filename: file.name,
      pageCount: result.pageCount,
      pdfType: result.pdfType,
      ...(normalizedType === "mixed"
        ? { warning: formatMixedPdfWarning(result.pagesNeedingOcr) }
        : {}),
    };
  }

  // Office documents (.docx, .pptx, .xlsx)
  let docHandle: OfficeDocumentHandle | null = null;
  let extracted: string;
  try {
    if (adapters?.parseOffice) {
      docHandle = await adapters.parseOffice(bytes);
    } else {
      const undoc = await loadUndoc();
      docHandle = undoc.parse(bytes);
    }
    extracted = docHandle.toMarkdown().trim();
  } catch (err) {
    if (err instanceof DocumentParseError) {
      throw err;
    }
    throw new DocumentParseError(
      `Failed to parse Office document "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    try {
      docHandle?.free?.();
    } catch {
      // Ignore cleanup errors if handle was already freed
    }
  }

  if (extracted.length === 0) {
    throw new DocumentParseError(
      `No readable text could be extracted from "${file.name}".`,
    );
  }

  if (extracted.length > MAX_EXTRACTED_CHARS) {
    throw new DocumentParseError(
      `Extracted text from "${file.name}" (${extracted.length.toLocaleString()} chars) exceeds the ${MAX_EXTRACTED_CHARS.toLocaleString()} character limit.`,
    );
  }

  return {
    text: extracted,
    kind: "office",
    filename: file.name,
  };
}
