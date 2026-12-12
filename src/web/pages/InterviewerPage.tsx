import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Markdown from "react-markdown";
import type { ExistingVaultSnapshot } from "../../core/intake/brain-dump";
import type { InterviewTarget } from "../../core/intake/interviewer";
import type { LlmRoleStatus } from "../../core/llm/types";
import {
  type LlmUsageEvent,
  SlugSchema,
  type VaultChangeSet,
  VaultChangeSetSchema,
} from "../../shared/schemas";
import { LlmStatusBanner } from "../components/LlmStatusBanner";
import { ProposalReviewPanel } from "../components/ProposalReviewPanel";
import { fetchEntries, fetchProfile, fetchRoles } from "../lib/api";
import { useRoute } from "../lib/router";

export interface InterviewerPageProps {
  llmStatus: LlmRoleStatus | null;
  onVaultChanged: () => void;
  onUsageRecorded: () => void;
}

interface InterviewMessageMetadata {
  usage?: LlmUsageEvent;
}

type InterviewMessage = UIMessage<InterviewMessageMetadata>;

interface PersistedInterviewSession {
  messages: InterviewMessage[];
  target: InterviewTarget | null;
  stagedChangeSet: VaultChangeSet | null;
}

interface ExtractedToolPart {
  toolName: string;
  toolCallId: string;
  state: string;
  input?: unknown;
  output?: unknown;
}

const STORAGE_KEY = "tlcv:interviewer:session:v1";

const QUICK_START_PROMPTS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: "Capture a past role",
    prompt:
      "I'd like to capture a past role for my Career Vault. Ask me what you need to know to draft it.",
  },
  {
    label: "Record a project or architecture story",
    prompt:
      "I want to record a project or architecture story as a vault entry. Help me draw out the key details and impact.",
  },
  {
    label: "Log a failure / lesson learned",
    prompt:
      "I'd like to log a failure or hard lesson learned so I have a concrete story ready for future CVs and interviews.",
  },
  {
    label: "Brainstorm achievements for a role",
    prompt:
      "Help me brainstorm concrete, quantified achievements for one of my roles in the vault.",
  },
];

function parseRefineParam(raw: string | null): InterviewTarget | null {
  if (!raw) {
    return null;
  }
  const colonIdx = raw.indexOf(":");
  if (colonIdx <= 0) {
    return null;
  }
  const kind = raw.slice(0, colonIdx);
  const id = raw.slice(colonIdx + 1).trim();
  if (kind !== "role" && kind !== "entry") {
    return null;
  }
  if (!SlugSchema.safeParse(id).success) {
    return null;
  }
  return { kind, id };
}

function targetsEqual(
  a: InterviewTarget | null,
  b: InterviewTarget | null,
): boolean {
  if (a === null && b === null) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  return a.kind === b.kind && a.id === b.id;
}

function loadPersistedSession(): PersistedInterviewSession | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const messages = Array.isArray(record.messages)
      ? (record.messages as InterviewMessage[])
      : [];

    let target: InterviewTarget | null = null;
    if (record.target && typeof record.target === "object") {
      const t = record.target as { kind?: unknown; id?: unknown };
      if (
        (t.kind === "role" || t.kind === "entry") &&
        typeof t.id === "string" &&
        SlugSchema.safeParse(t.id).success
      ) {
        target = { kind: t.kind, id: t.id };
      }
    }

    let stagedChangeSet: VaultChangeSet | null = null;
    if (record.stagedChangeSet) {
      const validated = VaultChangeSetSchema.safeParse(record.stagedChangeSet);
      if (validated.success) {
        stagedChangeSet = validated.data;
      }
    }

    return { messages, target, stagedChangeSet };
  } catch {
    return null;
  }
}

function savePersistedSession(session: PersistedInterviewSession): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Non-fatal: localStorage may be unavailable or full
  }
}

function extractToolPart(
  part: InterviewMessage["parts"][number],
): ExtractedToolPart | null {
  if (part.type === "dynamic-tool") {
    return {
      toolName: part.toolName,
      toolCallId: part.toolCallId,
      state: part.state,
      input: "input" in part ? part.input : undefined,
      output: "output" in part ? part.output : undefined,
    };
  }
  if (part.type.startsWith("tool-")) {
    const toolPart = part as {
      type: string;
      toolCallId: string;
      state: string;
      input?: unknown;
      output?: unknown;
    };
    return {
      toolName: toolPart.type.slice("tool-".length),
      toolCallId: toolPart.toolCallId,
      state: toolPart.state,
      input: toolPart.input,
      output: toolPart.output,
    };
  }
  return null;
}

function findLatestStagedChangeSet(
  messages: readonly InterviewMessage[],
): { toolCallId: string; changeSet: VaultChangeSet } | null {
  for (let mIdx = messages.length - 1; mIdx >= 0; mIdx -= 1) {
    const msg = messages[mIdx];
    if (msg?.role !== "assistant") {
      continue;
    }
    for (let pIdx = msg.parts.length - 1; pIdx >= 0; pIdx -= 1) {
      const part = msg.parts[pIdx];
      if (!part) {
        continue;
      }
      const toolPart = extractToolPart(part);
      if (
        toolPart &&
        toolPart.toolName === "stage_vault_changes" &&
        toolPart.state === "output-available"
      ) {
        const parsed = VaultChangeSetSchema.safeParse(toolPart.output);
        if (parsed.success) {
          return {
            toolCallId: toolPart.toolCallId,
            changeSet: parsed.data,
          };
        }
      }
    }
  }
  return null;
}

function describeToolBadge(tool: ExtractedToolPart): {
  label: string;
  tone: "pending" | "done" | "error";
} {
  const isError = tool.state === "output-error";
  const isDone = tool.state === "output-available";
  const tone = isError ? "error" : isDone ? "done" : "pending";

  if (tool.toolName === "read_vault_item") {
    const input = tool.input as { kind?: unknown; id?: unknown } | undefined;
    const kind = typeof input?.kind === "string" ? input.kind : "item";
    const id = typeof input?.id === "string" ? input.id : "";
    const targetLabel = id ? `${kind}/${id}` : kind;
    if (isError) {
      return { label: `Failed to read ${targetLabel}`, tone };
    }
    return {
      label: isDone ? `Read ${targetLabel}` : `Reading ${targetLabel}...`,
      tone,
    };
  }

  if (tool.toolName === "stage_vault_changes") {
    if (isError) {
      return { label: "Failed to stage draft", tone };
    }
    if (!isDone) {
      return { label: "Staging vault draft...", tone };
    }
    const parsed = VaultChangeSetSchema.safeParse(tool.output);
    if (!parsed.success) {
      return { label: "Staged vault draft", tone };
    }
    const counts: string[] = [];
    if (parsed.data.profileUpdate) {
      counts.push("profile");
    }
    if (parsed.data.roles.length > 0) {
      counts.push(
        `${parsed.data.roles.length} ${parsed.data.roles.length === 1 ? "role" : "roles"}`,
      );
    }
    if (parsed.data.entries.length > 0) {
      counts.push(
        `${parsed.data.entries.length} ${parsed.data.entries.length === 1 ? "entry" : "entries"}`,
      );
    }
    return {
      label:
        counts.length > 0
          ? `Staged ${counts.join(", ")}`
          : "Updated staged draft",
      tone,
    };
  }

  return {
    label: isDone ? `Ran ${tool.toolName}` : `Running ${tool.toolName}...`,
    tone,
  };
}

function formatSessionCost(
  inputTokens: number,
  outputTokens: number,
  estimatedCostUsd: number,
  hasUnpriced: boolean,
): string {
  const tokensText = `${inputTokens.toLocaleString()} in / ${outputTokens.toLocaleString()} out`;
  if (hasUnpriced && estimatedCostUsd === 0) {
    return `${tokensText} · unpriced`;
  }
  const costText =
    estimatedCostUsd > 0 && estimatedCostUsd < 0.01
      ? `$${estimatedCostUsd.toFixed(4)}`
      : `$${estimatedCostUsd.toFixed(3)}`;
  return `${tokensText} · ~${costText}${hasUnpriced ? "+" : ""}`;
}

async function fetchVaultSnapshot(
  signal?: AbortSignal,
): Promise<ExistingVaultSnapshot> {
  const [profileRes, rolesRes, entriesRes] = await Promise.all([
    fetchProfile(signal),
    fetchRoles(signal),
    fetchEntries(undefined, signal),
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

export function InterviewerPage({
  llmStatus,
  onVaultChanged,
  onUsageRecorded,
}: InterviewerPageProps) {
  const { searchParams, navigate } = useRoute();
  const urlTarget = useMemo(
    () => parseRefineParam(searchParams.get("refine")),
    [searchParams],
  );

  const initialSession = useMemo<PersistedInterviewSession>(() => {
    const persisted = loadPersistedSession();
    if (urlTarget) {
      if (persisted && targetsEqual(persisted.target, urlTarget)) {
        return persisted;
      }
      return {
        messages: [],
        target: urlTarget,
        stagedChangeSet: null,
      };
    }
    if (persisted) {
      return persisted;
    }
    return {
      messages: [],
      target: null,
      stagedChangeSet: null,
    };
  }, [urlTarget]);

  const [target, setTarget] = useState<InterviewTarget | null>(
    initialSession.target,
  );
  const [stagedChangeSet, setStagedChangeSet] = useState<VaultChangeSet | null>(
    initialSession.stagedChangeSet,
  );
  const [hasUnappliedChanges, setHasUnappliedChanges] = useState(
    Boolean(initialSession.stagedChangeSet),
  );
  const [inputText, setInputText] = useState("");
  const [existing, setExisting] = useState<ExistingVaultSnapshot>({
    profile: null,
    rolesById: {},
    entriesById: {},
  });
  const [snapshotLoading, setSnapshotLoading] = useState(true);

  const targetRef = useRef<InterviewTarget | null>(target);
  targetRef.current = target;

  const stagedChangeSetRef = useRef<VaultChangeSet | null>(stagedChangeSet);
  stagedChangeSetRef.current = stagedChangeSet;

  const onUsageRecordedRef = useRef(onUsageRecorded);
  onUsageRecordedRef.current = onUsageRecorded;

  const lastHydratedToolCallIdRef = useRef<string | null>(
    findLatestStagedChangeSet(initialSession.messages)?.toolCallId ?? null,
  );

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<InterviewMessage>({
        api: "/api/intake/interview",
        body: () => ({
          ...(targetRef.current ? { target: targetRef.current } : {}),
          ...(stagedChangeSetRef.current
            ? { currentProposal: stagedChangeSetRef.current }
            : {}),
        }),
      }),
    [],
  );

  const {
    messages,
    setMessages,
    sendMessage,
    status,
    stop,
    error: chatError,
    clearError,
  } = useChat<InterviewMessage>({
    transport,
    messages: initialSession.messages,
    onFinish: () => {
      onUsageRecordedRef.current();
    },
  });

  const isStreaming = status === "submitted" || status === "streaming";
  const llmUnconfigured = Boolean(llmStatus && !llmStatus.configured);

  const refreshSnapshot = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await fetchVaultSnapshot(signal);
      if (!signal?.aborted) {
        setExisting(next);
      }
    } catch {
      // Non-fatal: keep last known snapshot
    } finally {
      if (!signal?.aborted) {
        setSnapshotLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refreshSnapshot(controller.signal);
    return () => controller.abort();
  }, [refreshSnapshot]);

  // Sync if user navigates to a different ?refine=... target while mounted
  useEffect(() => {
    if (urlTarget && !targetsEqual(urlTarget, targetRef.current)) {
      setTarget(urlTarget);
      setMessages([]);
      setStagedChangeSet(null);
      setHasUnappliedChanges(false);
      lastHydratedToolCallIdRef.current = null;
      clearError();
    }
  }, [clearError, setMessages, urlTarget]);

  // Hydrate stagedChangeSet whenever a new stage_vault_changes tool call finishes
  useEffect(() => {
    const latest = findLatestStagedChangeSet(messages);
    if (latest && latest.toolCallId !== lastHydratedToolCallIdRef.current) {
      lastHydratedToolCallIdRef.current = latest.toolCallId;
      setStagedChangeSet(latest.changeSet);
      setHasUnappliedChanges(true);
    }
  }, [messages]);

  // Persist ephemeral session in localStorage
  useEffect(() => {
    savePersistedSession({
      messages,
      target,
      stagedChangeSet,
    });
  }, [messages, stagedChangeSet, target]);

  // Auto-scroll chat transcript
  const messageCount = messages.length;
  useEffect(() => {
    if (messageCount > 0 || isStreaming) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [isStreaming, messageCount]);

  // Session token & cost totals from assistant message metadata
  const sessionUsage = useMemo(() => {
    let turns = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let estimatedCostUsd = 0;
    let hasUnpriced = false;

    for (const msg of messages) {
      if (msg.role !== "assistant") {
        continue;
      }
      const usage = msg.metadata?.usage;
      if (!usage) {
        continue;
      }
      turns += 1;
      inputTokens += usage.inputTokens;
      outputTokens += usage.outputTokens;
      if (usage.estimatedCostUsd === null) {
        hasUnpriced = true;
      } else {
        estimatedCostUsd += usage.estimatedCostUsd;
      }
    }

    return { turns, inputTokens, outputTokens, estimatedCostUsd, hasUnpriced };
  }, [messages]);

  const targetMeta = useMemo(() => {
    if (!target) {
      return null;
    }
    if (target.kind === "role") {
      const role = existing.rolesById[target.id];
      return {
        label: role
          ? `${role.frontmatter.title} at ${role.frontmatter.company}`
          : target.id,
        vaultHref: `/vault?tab=roles&id=${encodeURIComponent(target.id)}`,
        found: Boolean(role),
        needsRefinement: false,
      };
    }
    const entry = existing.entriesById[target.id];
    return {
      label: entry ? entry.frontmatter.title : target.id,
      vaultHref: `/vault?tab=entries&id=${encodeURIComponent(target.id)}`,
      found: Boolean(entry),
      needsRefinement: Boolean(entry?.frontmatter.needsRefinement),
    };
  }, [existing.entriesById, existing.rolesById, target]);

  function handleResetInterview(clearTarget: boolean) {
    if (
      hasUnappliedChanges &&
      stagedChangeSet &&
      !window.confirm(
        "You have unapplied staged changes. Start a new interview and discard them?",
      )
    ) {
      return;
    }

    if (isStreaming) {
      void stop();
    }
    setMessages([]);
    setStagedChangeSet(null);
    setHasUnappliedChanges(false);
    lastHydratedToolCallIdRef.current = null;
    clearError();
    setInputText("");

    if (clearTarget) {
      setTarget(null);
      if (searchParams.has("refine")) {
        navigate("/intake/interviewer", { replace: true });
      }
    }
  }

  function handleSendText(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed || isStreaming || llmUnconfigured) {
      return;
    }
    clearError();
    setInputText("");
    void sendMessage({ text: trimmed });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-100">
      {(llmUnconfigured || target) && (
        <div className="shrink-0 space-y-2 border-b border-slate-200 bg-white px-4 py-3">
          {llmUnconfigured && <LlmStatusBanner status={llmStatus} />}

          {target && targetMeta && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="rounded bg-blue-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-blue-900">
                  Refining {target.kind}/{target.id}
                </span>
                <span className="truncate font-medium text-blue-950">
                  {targetMeta.label}
                </span>
                {targetMeta.needsRefinement && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 ring-1 ring-amber-300">
                    Needs refinement
                  </span>
                )}
                {!snapshotLoading && !targetMeta.found && (
                  <span className="text-amber-800">
                    (not found or malformed in vault)
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigate(targetMeta.vaultHref)}
                  className="cursor-pointer rounded-md border border-blue-300 bg-white px-2.5 py-1 text-xs font-medium text-blue-900 hover:bg-blue-100"
                >
                  View in Vault
                </button>
                <button
                  type="button"
                  onClick={() => handleResetInterview(true)}
                  className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Start Fresh Interview
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-200 overflow-hidden lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        {/* Left Pane: Streaming Chat */}
        <section className="flex min-h-0 flex-col bg-white">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold text-slate-900">
                Career Interviewer
              </h1>
              {sessionUsage.turns > 0 && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600 ring-1 ring-slate-200">
                  {formatSessionCost(
                    sessionUsage.inputTokens,
                    sessionUsage.outputTokens,
                    sessionUsage.estimatedCostUsd,
                    sessionUsage.hasUnpriced,
                  )}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => handleResetInterview(false)}
              disabled={messages.length === 0 && !stagedChangeSet}
              className="cursor-pointer rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              New Interview
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {messages.length === 0 ? (
              <div className="mx-auto flex max-w-lg flex-col items-center justify-center space-y-4 py-8 text-center">
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold text-slate-900">
                    {target
                      ? `Ready to refine ${target.kind}/${target.id}`
                      : "Start a Career Vault interview"}
                  </h2>
                  <p className="text-xs leading-relaxed text-slate-600">
                    {target
                      ? "The interviewer already has this record's full content and your vault manifest. Start the conversation to fill gaps and stage clean updates."
                      : "Chat naturally about a role, project, achievement, or lesson learned. Drafts are staged live on the right and never written to disk until you apply them."}
                  </p>
                </div>

                <div className="flex flex-wrap justify-center gap-2">
                  {target && (
                    <button
                      type="button"
                      disabled={llmUnconfigured}
                      onClick={() =>
                        handleSendText(
                          `Let's refine ${target.kind} "${target.id}". Review what's currently there and ask me the most important questions to fill in any gaps.`,
                        )
                      }
                      className="cursor-pointer rounded-full border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Start refining this item
                    </button>
                  )}
                  {QUICK_START_PROMPTS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      disabled={llmUnconfigured}
                      onClick={() => handleSendText(chip.prompt)}
                      className="cursor-pointer rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {messages.map((msg) => {
                  const isUser = msg.role === "user";
                  const textSegments: string[] = [];
                  const toolParts: ExtractedToolPart[] = [];

                  for (const part of msg.parts) {
                    if (part.type === "text") {
                      textSegments.push(part.text);
                    } else {
                      const extracted = extractToolPart(part);
                      if (extracted) {
                        toolParts.push(extracted);
                      }
                    }
                  }

                  const combinedText = textSegments.join("");

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${
                        isUser ? "items-end" : "items-start"
                      }`}
                    >
                      <div
                        className={`max-w-[90%] rounded-lg px-3.5 py-2.5 text-sm leading-relaxed ${
                          isUser
                            ? "bg-blue-600 text-white"
                            : "border border-slate-200 bg-slate-50 text-slate-900"
                        }`}
                      >
                        {isUser ? (
                          <p className="whitespace-pre-wrap">{combinedText}</p>
                        ) : (
                          <div className="space-y-2">
                            {toolParts.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {toolParts.map((tool) => {
                                  const badge = describeToolBadge(tool);
                                  const badgeClass =
                                    badge.tone === "error"
                                      ? "border-red-200 bg-red-50 text-red-800"
                                      : badge.tone === "done"
                                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                        : "border-blue-200 bg-blue-50 text-blue-800";
                                  return (
                                    <span
                                      key={tool.toolCallId}
                                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium ${badgeClass}`}
                                    >
                                      {badge.tone === "pending" && (
                                        <span
                                          aria-hidden="true"
                                          className="inline-block h-2 w-2 animate-pulse rounded-full bg-blue-500"
                                        />
                                      )}
                                      {badge.label}
                                    </span>
                                  );
                                })}
                              </div>
                            )}

                            {combinedText.trim().length > 0 && (
                              <div className="text-sm leading-relaxed text-slate-800">
                                <Markdown
                                  components={{
                                    p: ({ children }) => (
                                      <p className="mb-2 last:mb-0">
                                        {children}
                                      </p>
                                    ),
                                    ul: ({ children }) => (
                                      <ul className="mb-2 list-disc space-y-1 pl-5 last:mb-0">
                                        {children}
                                      </ul>
                                    ),
                                    ol: ({ children }) => (
                                      <ol className="mb-2 list-decimal space-y-1 pl-5 last:mb-0">
                                        {children}
                                      </ol>
                                    ),
                                    li: ({ children }) => <li>{children}</li>,
                                    code: ({ children }) => (
                                      <code className="rounded bg-slate-200/80 px-1 py-0.5 font-mono text-xs text-slate-900">
                                        {children}
                                      </code>
                                    ),
                                    strong: ({ children }) => (
                                      <strong className="font-semibold text-slate-900">
                                        {children}
                                      </strong>
                                    ),
                                  }}
                                >
                                  {combinedText}
                                </Markdown>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {isStreaming && (
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span
                      aria-hidden="true"
                      className="inline-block h-2 w-2 animate-pulse rounded-full bg-blue-500"
                    />
                    <span>Interviewer is responding...</span>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          {chatError && (
            <div className="mx-4 mb-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
              {chatError.message}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendText(inputText);
            }}
            className="shrink-0 border-t border-slate-200 bg-slate-50/70 p-3"
          >
            <div className="flex items-end gap-2">
              <textarea
                rows={2}
                value={inputText}
                disabled={llmUnconfigured}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSendText(inputText);
                  }
                }}
                placeholder={
                  llmUnconfigured
                    ? "Configure an intake LLM in .env to start interviewing..."
                    : "Reply to the interviewer... (Enter to send, Shift+Enter for newline)"
                }
                className="min-w-0 flex-1 resize-none rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs focus:border-blue-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
              />
              {isStreaming ? (
                <button
                  type="button"
                  onClick={() => void stop()}
                  className="shrink-0 cursor-pointer rounded-md border border-red-300 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-800 hover:bg-red-100"
                >
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={llmUnconfigured || inputText.trim().length === 0}
                  className="shrink-0 cursor-pointer rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Send
                </button>
              )}
            </div>
          </form>
        </section>

        {/* Right Pane: Live Staged Proposal */}
        <section className="flex min-h-0 flex-col bg-slate-100">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
            <h2 className="text-sm font-semibold text-slate-900">
              Staged Proposal
            </h2>
            {stagedChangeSet && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                {hasUnappliedChanges ? "Unapplied changes" : "Synced"}
              </span>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {stagedChangeSet ? (
              <ProposalReviewPanel
                changeSet={stagedChangeSet}
                existing={existing}
                onChangeSetChange={(next) => {
                  setStagedChangeSet(next);
                  setHasUnappliedChanges(true);
                }}
                onApplied={() => {
                  setHasUnappliedChanges(false);
                  onVaultChanged();
                  void refreshSnapshot();
                }}
              />
            ) : (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white/70 px-6 py-10 text-center">
                <p className="text-sm font-medium text-slate-700">
                  No staged changes yet
                </p>
                <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-500">
                  As you chat with the interviewer, proposed profile updates,
                  roles, and entries will appear here with live diffs and inline
                  editing before anything is written to your Career Vault.
                </p>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
