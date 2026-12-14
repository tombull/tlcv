import type { ExistingVaultSnapshot } from "../../core/intake/brain-dump";
import type { LlmStatus } from "../../core/llm/types";
import type { StarterRulesetPreset } from "../../core/vault/presets";
import type {
  ApplyVaultChangesResult,
  VaultSummary,
  VaultWarning,
} from "../../core/vault/repository";
import {
  type ApplyVaultChangesRequest,
  type EntryFrontmatter,
  type EntryKind,
  type EntryRecord,
  type GenerateCvRequest,
  type GenerateSseEvent,
  GenerateSseEventSchema,
  type LlmUsageEvent,
  type LlmUsageRange,
  type LlmUsageSummary,
  type Profile,
  type RoleFrontmatter,
  type RoleRecord,
  type RulesetInput,
  type RulesetRecord,
  type VaultChangeSet,
} from "../../shared/schemas";

export class ApiError extends Error {
  readonly status: number;
  readonly body?: unknown;

  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

export interface HealthResponse {
  ok: boolean;
  dataDir: string;
}

export interface ProfileResponse {
  profile: Profile | null;
  warning?: VaultWarning;
}

export interface RoleWithCount extends RoleRecord {
  linkedEntryCount: number;
}

export interface RolesListResponse {
  roles: RoleWithCount[];
  warnings: VaultWarning[];
}

export interface RoleDetailResponse {
  role: RoleRecord;
  referencingEntries: EntryRecord[];
}

export interface EntriesListResponse {
  entries: EntryRecord[];
  warnings: VaultWarning[];
}

export interface EntryFilters {
  needsRefinement?: boolean;
  kind?: EntryKind;
  roleId?: string;
}

export interface RawCareerFileResponse {
  path: string;
  content: string;
}

export interface SaveRawCareerFileResponse {
  path: string;
  valid: boolean;
  warning?: VaultWarning;
}

export interface BrainDumpRequest {
  text: string;
  filename?: string;
  hint?: string;
}

export interface BrainDumpResponse {
  changeSet: VaultChangeSet;
  existing: ExistingVaultSnapshot;
  usage: LlmUsageEvent;
}

function extractErrorMessage(body: unknown, status: number): string {
  if (body && typeof body === "object") {
    const record = body as { error?: unknown; issues?: unknown };
    if (typeof record.error === "string" && record.error.trim().length > 0) {
      if (Array.isArray(record.issues) && record.issues.length > 0) {
        const firstIssue = record.issues[0] as {
          path?: unknown;
          message?: unknown;
        };
        const pathStr = Array.isArray(firstIssue?.path)
          ? firstIssue.path.join(".")
          : "";
        const issueMsg =
          typeof firstIssue?.message === "string" ? firstIssue.message : "";
        if (issueMsg) {
          return pathStr
            ? `${record.error}: ${pathStr} — ${issueMsg}`
            : `${record.error}: ${issueMsg}`;
        }
      }
      return record.error;
    }
  }
  return `Request failed (HTTP ${status})`;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(extractErrorMessage(body, res.status), res.status, body);
  }
  return body as T;
}

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return requestJson<HealthResponse>("/api/health", { signal });
}

export function fetchVaultSummary(signal?: AbortSignal): Promise<VaultSummary> {
  return requestJson<VaultSummary>("/api/vault/summary", { signal });
}

export function fetchProfile(signal?: AbortSignal): Promise<ProfileResponse> {
  return requestJson<ProfileResponse>("/api/vault/profile", { signal });
}

export function saveProfile(profile: Profile): Promise<{ profile: Profile }> {
  return requestJson<{ profile: Profile }>("/api/vault/profile", {
    method: "PUT",
    body: JSON.stringify(profile),
  });
}

export function fetchRoles(signal?: AbortSignal): Promise<RolesListResponse> {
  return requestJson<RolesListResponse>("/api/vault/roles", { signal });
}

export function fetchRole(
  id: string,
  signal?: AbortSignal,
): Promise<RoleDetailResponse> {
  return requestJson<RoleDetailResponse>(
    `/api/vault/roles/${encodeURIComponent(id)}`,
    { signal },
  );
}

export function createRole(payload: {
  id: string;
  frontmatter: RoleFrontmatter;
  body: string;
}): Promise<{ role: RoleRecord }> {
  return requestJson<{ role: RoleRecord }>("/api/vault/roles", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateRole(
  id: string,
  payload: { frontmatter: RoleFrontmatter; body: string },
): Promise<{ role: RoleRecord }> {
  return requestJson<{ role: RoleRecord }>(
    `/api/vault/roles/${encodeURIComponent(id)}`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
  );
}

export function deleteRole(
  id: string,
  cleanReferences: boolean,
): Promise<{ deleted: true; cleanedEntryIds: string[] }> {
  const params = new URLSearchParams({
    cleanReferences: cleanReferences ? "true" : "false",
  });
  return requestJson<{ deleted: true; cleanedEntryIds: string[] }>(
    `/api/vault/roles/${encodeURIComponent(id)}?${params.toString()}`,
    { method: "DELETE" },
  );
}

export function fetchEntries(
  filters?: EntryFilters,
  signal?: AbortSignal,
): Promise<EntriesListResponse> {
  const params = new URLSearchParams();
  if (filters?.needsRefinement !== undefined) {
    params.set("needsRefinement", filters.needsRefinement ? "true" : "false");
  }
  if (filters?.kind) {
    params.set("kind", filters.kind);
  }
  if (filters?.roleId) {
    params.set("roleId", filters.roleId);
  }
  const query = params.toString();
  return requestJson<EntriesListResponse>(
    `/api/vault/entries${query ? `?${query}` : ""}`,
    { signal },
  );
}

export function fetchEntry(
  id: string,
  signal?: AbortSignal,
): Promise<{ entry: EntryRecord }> {
  return requestJson<{ entry: EntryRecord }>(
    `/api/vault/entries/${encodeURIComponent(id)}`,
    { signal },
  );
}

export function createEntry(payload: {
  id: string;
  frontmatter: EntryFrontmatter;
  body: string;
}): Promise<{ entry: EntryRecord }> {
  return requestJson<{ entry: EntryRecord }>("/api/vault/entries", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateEntry(
  id: string,
  payload: { frontmatter: EntryFrontmatter; body: string },
): Promise<{ entry: EntryRecord }> {
  return requestJson<{ entry: EntryRecord }>(
    `/api/vault/entries/${encodeURIComponent(id)}`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
  );
}

export function deleteEntry(id: string): Promise<{ deleted: true }> {
  return requestJson<{ deleted: true }>(
    `/api/vault/entries/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

export function fetchRawCareerFile(
  path: string,
  signal?: AbortSignal,
): Promise<RawCareerFileResponse> {
  const params = new URLSearchParams({ path });
  return requestJson<RawCareerFileResponse>(
    `/api/vault/raw?${params.toString()}`,
    { signal },
  );
}

export function saveRawCareerFile(
  path: string,
  content: string,
): Promise<SaveRawCareerFileResponse> {
  return requestJson<SaveRawCareerFileResponse>("/api/vault/raw", {
    method: "PUT",
    body: JSON.stringify({ path, content }),
  });
}

export function applyVaultChanges(
  request: ApplyVaultChangesRequest,
): Promise<ApplyVaultChangesResult> {
  return requestJson<ApplyVaultChangesResult>("/api/vault/apply", {
    method: "POST",
    body: JSON.stringify(request),
  });
}

export function fetchLlmStatus(signal?: AbortSignal): Promise<LlmStatus> {
  return requestJson<LlmStatus>("/api/llm/status", { signal });
}

export function fetchLlmUsage(
  range: LlmUsageRange,
  signal?: AbortSignal,
): Promise<LlmUsageSummary> {
  const params = new URLSearchParams({ range });
  return requestJson<LlmUsageSummary>(`/api/llm/usage?${params.toString()}`, {
    signal,
  });
}

export function submitBrainDump(
  payload: BrainDumpRequest,
): Promise<BrainDumpResponse> {
  return requestJson<BrainDumpResponse>("/api/intake/brain-dump", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export interface RulesetsListResponse {
  rulesets: RulesetRecord[];
  warnings: VaultWarning[];
}

export interface RulesetPresetsResponse {
  presets: StarterRulesetPreset[];
}

export interface RawRulesetResponse {
  id: string;
  path: string;
  raw: string;
}

export interface SaveRawRulesetResponse {
  id: string;
  path: string;
  valid: boolean;
  error?: string;
  ruleset?: RulesetRecord;
}

export function fetchRulesets(
  signal?: AbortSignal,
): Promise<RulesetsListResponse> {
  return requestJson<RulesetsListResponse>("/api/rulesets", { signal });
}

export function fetchRulesetPresets(
  signal?: AbortSignal,
): Promise<RulesetPresetsResponse> {
  return requestJson<RulesetPresetsResponse>("/api/rulesets/presets", {
    signal,
  });
}

export function fetchRuleset(
  id: string,
  signal?: AbortSignal,
): Promise<RulesetRecord> {
  return requestJson<RulesetRecord>(`/api/rulesets/${encodeURIComponent(id)}`, {
    signal,
  });
}

export function createRuleset(payload: {
  id: string;
  data: RulesetInput;
}): Promise<RulesetRecord> {
  return requestJson<RulesetRecord>("/api/rulesets", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateRuleset(
  id: string,
  data: RulesetInput,
): Promise<RulesetRecord> {
  return requestJson<RulesetRecord>(`/api/rulesets/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

export function deleteRuleset(id: string): Promise<{ deleted: true }> {
  return requestJson<{ deleted: true }>(
    `/api/rulesets/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

export function fetchRawRuleset(
  id: string,
  signal?: AbortSignal,
): Promise<RawRulesetResponse> {
  return requestJson<RawRulesetResponse>(
    `/api/rulesets/${encodeURIComponent(id)}/raw`,
    { signal },
  );
}

export function saveRawRuleset(
  id: string,
  raw: string,
): Promise<SaveRawRulesetResponse> {
  return requestJson<SaveRawRulesetResponse>(
    `/api/rulesets/${encodeURIComponent(id)}/raw`,
    {
      method: "PUT",
      body: JSON.stringify({ raw }),
    },
  );
}

function parseSseFrame(frame: string): GenerateSseEvent | null {
  const dataLines: string[] = [];
  for (const line of frame.split(/\r?\n/)) {
    if (line.startsWith("data:")) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  }
  if (dataLines.length === 0) {
    return null;
  }
  const rawData = dataLines.join("\n").trim();
  if (!rawData) {
    return null;
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawData);
  } catch {
    return null;
  }
  const parsed = GenerateSseEventSchema.safeParse(parsedJson);
  return parsed.success ? parsed.data : null;
}

export async function streamGenerateCv(
  payload: GenerateCvRequest,
  options: {
    onEvent: (event: GenerateSseEvent) => void;
    signal?: AbortSignal;
  },
): Promise<void> {
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(payload),
    signal: options.signal,
  });

  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    throw new ApiError(extractErrorMessage(body, res.status), res.status, body);
  }

  if (!res.body) {
    throw new ApiError("Missing SSE response stream", res.status);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const event = parseSseFrame(frame);
        if (event) {
          options.onEvent(event);
        }
      }
    }

    buffer += decoder.decode();
    if (buffer.trim().length > 0) {
      for (const frame of buffer.split(/\r?\n\r?\n/)) {
        const event = parseSseFrame(frame);
        if (event) {
          options.onEvent(event);
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
