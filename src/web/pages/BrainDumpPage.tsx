import { useId, useRef, useState } from "react";
import type { ExistingVaultSnapshot } from "../../core/intake/brain-dump";
import type { LlmRoleStatus } from "../../core/llm/types";
import type { LlmUsageEvent, VaultChangeSet } from "../../shared/schemas";
import { LlmStatusBanner } from "../components/LlmStatusBanner";
import { ProposalReviewPanel } from "../components/ProposalReviewPanel";
import {
  ApiError,
  fetchEntries,
  fetchProfile,
  fetchRoles,
  submitBrainDump,
} from "../lib/api";
import {
  ACCEPT_FILE_TYPES,
  DocumentParseError,
  MAX_EXTRACTED_CHARS,
  parseUploadedFile,
} from "../lib/document-parser";

export interface BrainDumpPageProps {
  llmStatus: LlmRoleStatus | null;
  onVaultChanged: () => void;
  onUsageRecorded: () => void;
}

const MAX_CHARS = MAX_EXTRACTED_CHARS;

function formatUsageMicroBadge(usage: LlmUsageEvent): string {
  const inTokens = usage.inputTokens.toLocaleString();
  const outTokens = usage.outputTokens.toLocaleString();
  if (usage.estimatedCostUsd === null) {
    return `${inTokens} in / ${outTokens} out · unpriced`;
  }
  const cost =
    usage.estimatedCostUsd > 0 && usage.estimatedCostUsd < 0.01
      ? `$${usage.estimatedCostUsd.toFixed(4)}`
      : `$${usage.estimatedCostUsd.toFixed(3)}`;
  const prefix = usage.costSource === "provider" ? "" : "~";
  return `${inTokens} in / ${outTokens} out · ${prefix}${cost}`;
}

async function loadVaultSnapshot(): Promise<ExistingVaultSnapshot> {
  const [profileRes, rolesRes, entriesRes] = await Promise.all([
    fetchProfile(),
    fetchRoles(),
    fetchEntries(),
  ]);

  const rolesById: ExistingVaultSnapshot["rolesById"] = {};
  for (const role of rolesRes.roles) {
    rolesById[role.id] = {
      id: role.id,
      frontmatter: role.frontmatter,
      body: role.body,
    };
  }

  const entriesById: ExistingVaultSnapshot["entriesById"] = {};
  for (const entry of entriesRes.entries) {
    entriesById[entry.id] = entry;
  }

  return {
    profile: profileRes.profile,
    rolesById,
    entriesById,
  };
}

export function BrainDumpPage({
  llmStatus,
  onVaultChanged,
  onUsageRecorded,
}: BrainDumpPageProps) {
  const [text, setText] = useState("");
  const [filename, setFilename] = useState<string | undefined>(undefined);
  const [hint, setHint] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileWarning, setFileWarning] = useState<string | null>(null);
  const [parsingFile, setParsingFile] = useState(false);
  const [parsingFilename, setParsingFilename] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  const [changeSet, setChangeSet] = useState<VaultChangeSet | null>(null);
  const [existing, setExisting] = useState<ExistingVaultSnapshot | null>(null);
  const [lastUsage, setLastUsage] = useState<LlmUsageEvent | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaId = useId();
  const hintId = useId();
  const fileInputId = useId();

  const llmUnconfigured = Boolean(llmStatus && !llmStatus.configured);
  const isOverLimit = text.length > MAX_CHARS;
  const canSubmit =
    !extracting &&
    !parsingFile &&
    !llmUnconfigured &&
    !isOverLimit &&
    text.trim().length > 0;

  async function handleFile(file: File) {
    setFileError(null);
    setFileWarning(null);
    setParsingFile(true);
    setParsingFilename(file.name);

    try {
      const parsed = await parseUploadedFile(file);
      setText((prev) =>
        prev.trim().length === 0
          ? parsed.text
          : `${prev.trimEnd()}\n\n---\n\n${parsed.text}`,
      );
      setFilename(parsed.filename);
      setFileWarning(parsed.warning ?? null);
    } catch (err) {
      if (err instanceof DocumentParseError) {
        setFileError(err.message);
      } else {
        setFileError(
          err instanceof Error ? err.message : "Failed to read uploaded file",
        );
      }
    } finally {
      setParsingFile(false);
      setParsingFilename(null);
    }
  }

  async function handleExtract(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) {
      return;
    }

    setExtractError(null);
    setExtracting(true);
    try {
      const response = await submitBrainDump({
        text,
        ...(filename ? { filename } : {}),
        ...(hint.trim().length > 0 ? { hint: hint.trim() } : {}),
      });
      setChangeSet(response.changeSet);
      setExisting(response.existing);
      setLastUsage(response.usage);
      onUsageRecorded();
    } catch (err) {
      if (err instanceof ApiError) {
        setExtractError(err.message);
      } else {
        setExtractError(
          err instanceof Error ? err.message : "Extraction failed",
        );
      }
    } finally {
      setExtracting(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-slate-100 p-6">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <header className="space-y-1">
          <h1 className="text-lg font-semibold text-slate-900">
            Inbox / Brain-Dump Intake
          </h1>
          <p className="text-xs text-slate-600">
            Paste rough career notes, anecdotes, or an old CV — or drop a{" "}
            <code className="font-mono">.pdf</code>,{" "}
            <code className="font-mono">.docx</code>,{" "}
            <code className="font-mono">.pptx</code>,{" "}
            <code className="font-mono">.xlsx</code>,{" "}
            <code className="font-mono">.md</code>, or{" "}
            <code className="font-mono">.txt</code> file (parsed locally in your
            browser) — to extract structured drafts and diffs for your Career
            Vault.
          </p>
        </header>

        {llmUnconfigured && <LlmStatusBanner status={llmStatus} />}

        <form
          onSubmit={(e) => void handleExtract(e)}
          className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 shadow-xs"
        >
          <section
            aria-label="File upload dropzone"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files[0];
              if (file) {
                void handleFile(file);
              }
            }}
            className={`flex flex-wrap items-center justify-between gap-3 rounded-md border border-dashed px-4 py-3 text-xs transition-colors ${
              dragging
                ? "border-blue-500 bg-blue-50 text-blue-900"
                : "border-slate-300 bg-slate-50/70 text-slate-600"
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              {parsingFile ? (
                <span className="inline-flex items-center gap-2 font-medium text-blue-700">
                  <span
                    aria-hidden="true"
                    className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-blue-300 border-t-blue-700"
                  />
                  Parsing {parsingFilename ?? "document"} locally...
                </span>
              ) : (
                <>
                  <span className="font-medium text-slate-700">
                    Drop a <code className="font-mono">.pdf</code>,{" "}
                    <code className="font-mono">.docx</code>,{" "}
                    <code className="font-mono">.pptx</code>,{" "}
                    <code className="font-mono">.xlsx</code>,{" "}
                    <code className="font-mono">.md</code>, or{" "}
                    <code className="font-mono">.txt</code> file here
                  </span>
                  <span className="text-slate-400">
                    · max 10 MB (200 KB for text)
                  </span>
                </>
              )}
              {!parsingFile && filename && (
                <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-medium text-blue-800 ring-1 ring-blue-200">
                  {filename}
                  <button
                    type="button"
                    aria-label="Clear uploaded filename"
                    onClick={() => setFilename(undefined)}
                    className="cursor-pointer text-blue-500 hover:text-blue-800"
                  >
                    ×
                  </button>
                </span>
              )}
            </div>

            <div>
              <input
                ref={fileInputRef}
                id={fileInputId}
                type="file"
                accept={ACCEPT_FILE_TYPES}
                disabled={parsingFile}
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void handleFile(file);
                  }
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={parsingFile}
                onClick={() => fileInputRef.current?.click()}
                className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {parsingFile ? "Parsing..." : "Choose file"}
              </button>
            </div>
          </section>

          {fileWarning && (
            <div className="flex items-start justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <span>{fileWarning}</span>
              <button
                type="button"
                aria-label="Dismiss parsing warning"
                onClick={() => setFileWarning(null)}
                className="cursor-pointer font-semibold text-amber-700 hover:text-amber-950"
              >
                ×
              </button>
            </div>
          )}

          {fileError && (
            <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
              {fileError}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={textareaId}
                className="text-xs font-medium text-slate-700"
              >
                Raw notes, anecdotes, or CV text
              </label>
              <span
                className={`font-mono text-[11px] ${
                  isOverLimit ? "font-semibold text-red-600" : "text-slate-400"
                }`}
              >
                {text.length.toLocaleString()} / {MAX_CHARS.toLocaleString()}{" "}
                chars
              </span>
            </div>
            <textarea
              id={textareaId}
              rows={10}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Paste an old resume, rough project bullets, performance review snippets, or unstructured notes..."
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm leading-relaxed text-slate-900 shadow-2xs focus:border-blue-500 focus:outline-none"
            />
            {isOverLimit && (
              <p className="text-xs text-red-600">
                Input exceeds the {MAX_CHARS.toLocaleString()} character limit.
                Split your notes into smaller batches before extracting.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={hintId}
              className="block text-xs font-medium text-slate-700"
            >
              Context hint <span className="text-slate-400">(optional)</span>
            </label>
            <input
              id={hintId}
              type="text"
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              placeholder="e.g. My 2021 CV — merge into existing roles where matching"
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 shadow-2xs focus:border-blue-500 focus:outline-none"
            />
          </div>

          {extractError && (
            <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
              {extractError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="button"
              disabled={
                extracting ||
                parsingFile ||
                (text.length === 0 && !filename && !hint && !fileWarning)
              }
              onClick={() => {
                setText("");
                setFilename(undefined);
                setHint("");
                setFileError(null);
                setFileWarning(null);
                setExtractError(null);
              }}
              className="cursor-pointer rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Clear input
            </button>

            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {extracting && (
                <span
                  aria-hidden="true"
                  className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white"
                />
              )}
              <span>
                {extracting ? "Extracting drafts..." : "Extract Drafts"}
              </span>
            </button>
          </div>
        </form>

        {changeSet && existing && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Staged Proposal
              </h2>
              {lastUsage && (
                <span className="inline-flex items-center rounded-full bg-white px-2.5 py-0.5 font-mono text-[11px] text-slate-600 ring-1 ring-slate-200">
                  {formatUsageMicroBadge(lastUsage)}
                </span>
              )}
            </div>

            <ProposalReviewPanel
              changeSet={changeSet}
              existing={existing}
              onChangeSetChange={setChangeSet}
              onApplied={() => {
                onVaultChanged();
                void loadVaultSnapshot()
                  .then((nextSnapshot) => setExisting(nextSnapshot))
                  .catch(() => {
                    // Non-fatal
                  });
              }}
            />
          </section>
        )}
      </div>
    </div>
  );
}
