import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listTemplates } from "../../core/templates";
import { renderCvToHtml } from "../../core/templates/render";
import type { VaultSummary } from "../../core/vault/repository";
import type { CvDocument, OutputMeta } from "../../shared/schemas";

interface HealthResponse {
  ok: boolean;
  dataDir: string;
}

interface OutputResponse {
  cv: CvDocument;
  meta: OutputMeta;
  request: string;
}

interface PdfResultState {
  url: string;
  pageCount: number | null;
  filename: string;
}

function formatDataDirLabel(dataDir: string): string {
  const normalized = dataDir.replaceAll("\\", "/").replace(/\/+$/, "");
  const parts = normalized.split("/");
  return parts[parts.length - 1] || dataDir;
}

export function TemplatePreviewPage() {
  const templates = useMemo(() => listTemplates(), []);
  const defaultTemplateId = templates[0]?.id ?? "generic";

  const [dataDir, setDataDir] = useState<string | null>(null);
  const [summary, setSummary] = useState<VaultSummary | null>(null);
  const [selectedSlug, setSelectedSlug] = useState<string>("");
  const [output, setOutput] = useState<OutputResponse | null>(null);

  const [templateId, setTemplateId] = useState<string>(defaultTemplateId);
  const [showSchema, setShowSchema] = useState<boolean>(false);

  const [loadingVault, setLoadingVault] = useState<boolean>(true);
  const [loadingOutput, setLoadingOutput] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [generatingPdf, setGeneratingPdf] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfResult, setPdfResult] = useState<PdfResultState | null>(null);

  const activePdfUrlRef = useRef<string | null>(null);

  const clearPdfResult = useCallback(() => {
    if (activePdfUrlRef.current) {
      URL.revokeObjectURL(activePdfUrlRef.current);
      activePdfUrlRef.current = null;
    }
    setPdfResult(null);
    setPdfError(null);
  }, []);

  useEffect(() => {
    return () => {
      if (activePdfUrlRef.current) {
        URL.revokeObjectURL(activePdfUrlRef.current);
        activePdfUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function loadInitialData() {
      setLoadingVault(true);
      setLoadError(null);
      try {
        const [healthRes, summaryRes] = await Promise.all([
          fetch("/api/health", { signal: controller.signal }),
          fetch("/api/vault/summary", { signal: controller.signal }),
        ]);

        if (!healthRes.ok) {
          throw new Error(`Health check failed (HTTP ${healthRes.status})`);
        }
        if (!summaryRes.ok) {
          throw new Error(
            `Failed to load vault summary (HTTP ${summaryRes.status})`,
          );
        }

        const healthData = (await healthRes.json()) as HealthResponse;
        const summaryData = (await summaryRes.json()) as VaultSummary;

        setDataDir(healthData.dataDir);
        setSummary(summaryData);

        const initialSlug = summaryData.outputSlugs.includes("sample-full")
          ? "sample-full"
          : (summaryData.outputSlugs[0] ?? "");
        setSelectedSlug(initialSlug);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setLoadError(
          err instanceof Error ? err.message : "Failed to load vault data",
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoadingVault(false);
        }
      }
    }

    void loadInitialData();

    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selectedSlug) {
      setOutput(null);
      return;
    }

    const controller = new AbortController();

    async function loadOutput(slug: string) {
      setLoadingOutput(true);
      setLoadError(null);
      clearPdfResult();

      try {
        const res = await fetch(`/api/outputs/${encodeURIComponent(slug)}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(
            errBody?.error ?? `Failed to load output "${slug}" (${res.status})`,
          );
        }

        const data = (await res.json()) as OutputResponse;
        setOutput(data);
        if (
          data.meta.templateId &&
          templates.some((t) => t.id === data.meta.templateId)
        ) {
          setTemplateId(data.meta.templateId);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setOutput(null);
        setLoadError(
          err instanceof Error ? err.message : "Failed to load CV output",
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoadingOutput(false);
        }
      }
    }

    void loadOutput(selectedSlug);

    return () => controller.abort();
  }, [selectedSlug, templates, clearPdfResult]);

  const previewHtml = useMemo(() => {
    if (!output) {
      return "";
    }
    return renderCvToHtml(output.cv, templateId, { showSchema });
  }, [output, templateId, showSchema]);

  async function handleGeneratePdf() {
    if (!output) {
      return;
    }

    setGeneratingPdf(true);
    setPdfError(null);

    try {
      const res = await fetch("/api/render/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cv: output.cv,
          templateId,
        }),
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          errBody?.error ?? `PDF rendering failed (HTTP ${res.status})`,
        );
      }

      const pageCountHeader = res.headers.get("X-Page-Count");
      const parsedPageCount = pageCountHeader
        ? Number.parseInt(pageCountHeader, 10)
        : Number.NaN;
      const pageCount = Number.isNaN(parsedPageCount) ? null : parsedPageCount;

      const blob = await res.blob();
      const nextUrl = URL.createObjectURL(blob);

      if (activePdfUrlRef.current) {
        URL.revokeObjectURL(activePdfUrlRef.current);
      }
      activePdfUrlRef.current = nextUrl;

      setPdfResult({
        url: nextUrl,
        pageCount,
        filename: `${selectedSlug || "cv"}-${templateId}.pdf`,
      });
    } catch (err) {
      setPdfError(
        err instanceof Error ? err.message : "Failed to generate PDF",
      );
    } finally {
      setGeneratingPdf(false);
    }
  }

  const outputSlugs = summary?.outputSlugs ?? [];
  const activeTemplate = templates.find((tpl) => tpl.id === templateId);

  return (
    <div className="flex h-screen flex-col bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white px-4 py-3 shadow-xs">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-lg font-bold tracking-tight text-slate-900">
              tl;cv
            </span>
            <span className="text-slate-300">/</span>
            <span className="text-sm font-medium text-slate-600">
              Template Preview
            </span>
            {dataDir && (
              <span
                title={dataDir}
                className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-xs text-slate-600 ring-1 ring-slate-200"
              >
                {formatDataDirLabel(dataDir)}
              </span>
            )}
            {selectedSlug && (
              <span className="rounded-full bg-blue-50 px-2.5 py-0.5 font-mono text-xs text-blue-700 ring-1 ring-blue-200">
                {selectedSlug}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {outputSlugs.length > 1 && (
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <span>Output</span>
                <select
                  value={selectedSlug}
                  onChange={(e) => setSelectedSlug(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 shadow-2xs focus:border-blue-500 focus:outline-none"
                >
                  {outputSlugs.map((slug) => (
                    <option key={slug} value={slug}>
                      {slug}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
              <span>Template</span>
              <select
                value={templateId}
                title={activeTemplate?.description}
                onChange={(e) => {
                  setTemplateId(e.target.value);
                  clearPdfResult();
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 shadow-2xs focus:border-blue-500 focus:outline-none"
              >
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              aria-pressed={showSchema}
              onClick={() => setShowSchema((prev) => !prev)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                showSchema
                  ? "border-amber-300 bg-amber-50 text-amber-900"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  showSchema ? "bg-amber-500" : "bg-slate-300"
                }`}
              />
              Show Schema Annotations
            </button>

            <button
              type="button"
              disabled={!output || generatingPdf}
              onClick={() => void handleGeneratePdf()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white shadow-2xs transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {generatingPdf
                ? "Generating PDF..."
                : "Generate PDF & Check Page Count"}
            </button>

            {pdfResult && (
              <div className="flex items-center gap-2">
                {pdfResult.pageCount !== null && (
                  <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
                    {pdfResult.pageCount}{" "}
                    {pdfResult.pageCount === 1 ? "page" : "pages"}
                  </span>
                )}
                <a
                  href={pdfResult.url}
                  download={pdfResult.filename}
                  className="inline-flex items-center rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 transition-colors hover:bg-emerald-100"
                >
                  Download PDF
                </a>
              </div>
            )}
          </div>
        </div>

        {pdfError && (
          <div className="mx-auto mt-2 max-w-7xl rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            PDF Error: {pdfError}
          </div>
        )}
      </header>

      <main className="flex min-h-0 flex-1 flex-col p-4">
        {loadingVault || loadingOutput ? (
          <div className="flex flex-1 items-center justify-center">
            <div className="rounded-lg border border-slate-200 bg-white px-6 py-4 text-sm text-slate-600 shadow-xs">
              Loading CV preview...
            </div>
          </div>
        ) : loadError ? (
          <div className="flex flex-1 items-center justify-center">
            <div className="max-w-lg rounded-lg border border-red-200 bg-red-50 px-6 py-4 text-sm text-red-800">
              <p className="font-semibold">Unable to load preview</p>
              <p className="mt-1 text-xs text-red-700">{loadError}</p>
            </div>
          </div>
        ) : !output ? (
          <div className="flex flex-1 items-center justify-center">
            <div className="max-w-lg rounded-lg border border-slate-200 bg-white px-6 py-4 text-sm text-slate-600 shadow-xs">
              No saved outputs found in this vault. Run{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs">
                pnpm seed
              </code>{" "}
              or point <code className="font-mono text-xs">DATA_DIR</code> to a
              vault with outputs.
            </div>
          </div>
        ) : (
          <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
            <iframe
              srcDoc={previewHtml}
              title="CV Preview"
              className="h-full w-full flex-1 border-0 bg-white"
            />
          </div>
        )}
      </main>
    </div>
  );
}
