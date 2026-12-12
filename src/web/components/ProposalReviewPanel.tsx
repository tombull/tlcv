import { useEffect, useId, useMemo, useRef, useState } from "react";
import { stringify as stringifyYaml } from "yaml";
import type { ExistingVaultSnapshot } from "../../core/intake/brain-dump";
import { serializeMarkdownWithFrontmatter } from "../../core/vault/frontmatter";
import type { ApplyVaultChangesResult } from "../../core/vault/repository";
import {
  mergeProfilePatch,
  resolveUpdatedBody,
} from "../../shared/profile-merge";
import {
  type ApplyVaultChangesRequest,
  type BodyMode,
  ENTRY_KINDS,
  type EntryFrontmatter,
  type EntryKind,
  type ProfilePatch,
  type ProposedEntryChange,
  type ProposedRoleChange,
  type RoleFrontmatter,
  type VaultChangeSet,
} from "../../shared/schemas";
import { ApiError, applyVaultChanges } from "../lib/api";
import { navigateTo } from "../lib/router";
import { DiffViewer } from "./DiffViewer";
import { MarkdownEditor } from "./MarkdownEditor";
import { TagListInput } from "./TagListInput";

export interface ProposalReviewPanelProps {
  changeSet: VaultChangeSet;
  existing: ExistingVaultSnapshot;
  onApplied: (result: ApplyVaultChangesResult) => void;
  onChangeSetChange?: (next: VaultChangeSet) => void;
}

interface RoleOption {
  id: string;
  company: string;
  title: string;
  isProposed: boolean;
}

function optionalString(raw: string): string | undefined {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function optionalList(items: string[]): string[] | undefined {
  return items.length > 0 ? items : undefined;
}

function AmbiguitiesCallout({ items }: { items?: string[] }) {
  if (!items || items.length === 0) {
    return null;
  }

  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
      <div className="font-semibold text-amber-900">
        Flagged ambiguities ({items.length})
      </div>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {items.map((msg) => (
          <li key={msg}>{msg}</li>
        ))}
      </ul>
    </div>
  );
}

function ActionBadge({ action }: { action: "create" | "update" }) {
  if (action === "create") {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200">
        Create
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800 ring-1 ring-blue-200">
      Update
    </span>
  );
}

function BodyModeSelector({
  bodyMode,
  onChange,
}: {
  bodyMode: BodyMode;
  onChange: (next: BodyMode) => void;
}) {
  return (
    <div className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
      <span className="px-1.5 font-medium text-slate-500">Body:</span>
      <button
        type="button"
        onClick={() => onChange("append")}
        className={`cursor-pointer rounded px-2 py-0.5 font-medium transition-colors ${
          bodyMode === "append"
            ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200"
            : "text-slate-600 hover:text-slate-900"
        }`}
      >
        Append
      </button>
      <button
        type="button"
        onClick={() => onChange("replace")}
        className={`cursor-pointer rounded px-2 py-0.5 font-medium transition-colors ${
          bodyMode === "replace"
            ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200"
            : "text-slate-600 hover:text-slate-900"
        }`}
      >
        Replace
      </button>
    </div>
  );
}

function ProfileProposalCard({
  summary,
  patch,
  ambiguities,
  existingProfile,
  selected,
  onToggleSelected,
  onPatchChange,
}: {
  summary: string;
  patch: ProfilePatch;
  ambiguities?: string[];
  existingProfile: ExistingVaultSnapshot["profile"];
  selected: boolean;
  onToggleSelected: () => void;
  onPatchChange: (nextPatch: ProfilePatch) => void;
}) {
  const [expanded, setExpanded] = useState(!existingProfile);
  const idPrefix = useId();

  const mergeResult = useMemo(
    () => mergeProfilePatch(existingProfile, patch),
    [existingProfile, patch],
  );

  const beforeYaml = useMemo(
    () => (existingProfile ? stringifyYaml(existingProfile) : ""),
    [existingProfile],
  );
  const afterYaml = useMemo(
    () => stringifyYaml(mergeResult.merged),
    [mergeResult.merged],
  );

  function updateField(
    field: "fullName" | "email" | "phone" | "location" | "note",
    value: string,
  ) {
    const nextPatch: ProfilePatch = { ...patch };
    if (field === "fullName" || field === "email") {
      nextPatch[field] = value;
    } else {
      const cleaned = optionalString(value);
      if (cleaned !== undefined) {
        nextPatch[field] = cleaned;
      } else {
        delete nextPatch[field];
      }
    }
    onPatchChange(nextPatch);
  }

  return (
    <section
      className={`rounded-lg border bg-white shadow-2xs transition-opacity ${
        selected
          ? "border-slate-200"
          : "border-slate-200/70 bg-slate-50/50 opacity-70"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelected}
            aria-label="Include profile update"
            className="mt-0.5 h-4 w-4 cursor-pointer rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ActionBadge action={existingProfile ? "update" : "create"} />
              <h3 className="text-sm font-semibold text-slate-900">
                Profile (profile.yaml)
              </h3>
              {!mergeResult.complete && (
                <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 ring-1 ring-amber-300">
                  Requires fullName &amp; email
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600">{summary}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="cursor-pointer rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          {expanded ? "Hide fields" : "Edit fields"}
        </button>
      </div>

      <div className="space-y-3 p-4">
        <AmbiguitiesCallout items={ambiguities} />

        {!mergeResult.complete && (
          <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
            Creating a new profile requires a non-empty{" "}
            <code className="font-mono">fullName</code> and a valid{" "}
            <code className="font-mono">email</code>. Fill them in below before
            applying.
          </div>
        )}

        {expanded && (
          <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50/60 p-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`${idPrefix}-fullName`}
                className="block text-xs font-medium text-slate-700"
              >
                Full Name *
              </label>
              <input
                id={`${idPrefix}-fullName`}
                type="text"
                value={mergeResult.merged.fullName ?? ""}
                onChange={(e) => updateField("fullName", e.target.value)}
                placeholder="Jane Doe"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-email`}
                className="block text-xs font-medium text-slate-700"
              >
                Email *
              </label>
              <input
                id={`${idPrefix}-email`}
                type="email"
                value={mergeResult.merged.email ?? ""}
                onChange={(e) => updateField("email", e.target.value)}
                placeholder="jane@example.com"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-phone`}
                className="block text-xs font-medium text-slate-700"
              >
                Phone
              </label>
              <input
                id={`${idPrefix}-phone`}
                type="text"
                value={mergeResult.merged.phone ?? ""}
                onChange={(e) => updateField("phone", e.target.value)}
                placeholder="+1 555-0100"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-location`}
                className="block text-xs font-medium text-slate-700"
              >
                Location
              </label>
              <input
                id={`${idPrefix}-location`}
                type="text"
                value={mergeResult.merged.location ?? ""}
                onChange={(e) => updateField("location", e.target.value)}
                placeholder="London, UK"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor={`${idPrefix}-note`}
                className="block text-xs font-medium text-slate-700"
              >
                Note
              </label>
              <input
                id={`${idPrefix}-note`}
                type="text"
                value={mergeResult.merged.note ?? ""}
                onChange={(e) => updateField("note", e.target.value)}
                placeholder="Short positioning note..."
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>
        )}

        <DiffViewer
          before={beforeYaml}
          after={afterYaml}
          label="career/profile.yaml"
        />
      </div>
    </section>
  );
}

function RoleProposalCard({
  role,
  existingRole,
  selected,
  onToggleSelected,
  onChange,
}: {
  role: ProposedRoleChange;
  existingRole?: ExistingVaultSnapshot["rolesById"][string];
  selected: boolean;
  onToggleSelected: () => void;
  onChange: (next: ProposedRoleChange) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const idPrefix = useId();

  function updateFrontmatter(patch: Partial<RoleFrontmatter>) {
    onChange({
      ...role,
      frontmatter: {
        ...role.frontmatter,
        ...patch,
      },
    });
  }

  const diffPreview = useMemo(() => {
    if (role.action !== "update" || !existingRole) {
      return null;
    }
    const before = serializeMarkdownWithFrontmatter(
      existingRole.frontmatter,
      existingRole.body,
    );
    const effectiveBody = resolveUpdatedBody(
      existingRole.body,
      role.body,
      role.bodyMode,
    );
    const after = serializeMarkdownWithFrontmatter(
      role.frontmatter,
      effectiveBody,
    );
    return { before, after };
  }, [existingRole, role.action, role.body, role.bodyMode, role.frontmatter]);

  return (
    <section
      className={`rounded-lg border bg-white shadow-2xs transition-opacity ${
        selected
          ? "border-slate-200"
          : "border-slate-200/70 bg-slate-50/50 opacity-70"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelected}
            aria-label={`Include role ${role.frontmatter.title} at ${role.frontmatter.company}`}
            className="mt-0.5 h-4 w-4 cursor-pointer rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ActionBadge action={role.action} />
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                role/{role.id}
              </span>
              {role.action === "update" && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  {role.bodyMode === "append" ? "Append body" : "Replace body"}
                </span>
              )}
            </div>
            <h4 className="text-sm font-semibold text-slate-900">
              {role.frontmatter.title}{" "}
              <span className="font-normal text-slate-500">at</span>{" "}
              {role.frontmatter.company}
            </h4>
            <p className="text-xs text-slate-500">
              {role.frontmatter.startDate} –{" "}
              {role.frontmatter.endDate ?? "Present"}
              {role.frontmatter.location
                ? ` · ${role.frontmatter.location}`
                : ""}
            </p>
            <p className="text-xs text-slate-600">{role.rationale}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {role.action === "update" && (
            <BodyModeSelector
              bodyMode={role.bodyMode}
              onChange={(bodyMode) => onChange({ ...role, bodyMode })}
            />
          )}
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="cursor-pointer rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {expanded ? "Hide editor" : "Edit"}
          </button>
        </div>
      </div>

      <div className="space-y-3 p-4">
        <AmbiguitiesCallout items={role.ambiguities} />

        {expanded && (
          <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50/60 p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                {role.action === "create" ? (
                  <div>
                    <label
                      htmlFor={`${idPrefix}-slug`}
                      className="block text-xs font-medium text-slate-700"
                    >
                      Slug (filename)
                    </label>
                    <input
                      id={`${idPrefix}-slug`}
                      type="text"
                      value={role.id}
                      onChange={(e) =>
                        onChange({ ...role, id: e.target.value })
                      }
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <span className="font-medium text-slate-700">File:</span>
                    <code className="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-slate-800">
                      career/roles/{role.id}.md
                    </code>
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-company`}
                  className="block text-xs font-medium text-slate-700"
                >
                  Company *
                </label>
                <input
                  id={`${idPrefix}-company`}
                  type="text"
                  value={role.frontmatter.company}
                  onChange={(e) =>
                    updateFrontmatter({ company: e.target.value })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-title`}
                  className="block text-xs font-medium text-slate-700"
                >
                  Title *
                </label>
                <input
                  id={`${idPrefix}-title`}
                  type="text"
                  value={role.frontmatter.title}
                  onChange={(e) => updateFrontmatter({ title: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-startDate`}
                  className="block text-xs font-medium text-slate-700"
                >
                  Start Date (YYYY or YYYY-MM) *
                </label>
                <input
                  id={`${idPrefix}-startDate`}
                  type="text"
                  value={role.frontmatter.startDate}
                  onChange={(e) =>
                    updateFrontmatter({ startDate: e.target.value })
                  }
                  placeholder="2022-03"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-endDate`}
                  className="block text-xs font-medium text-slate-700"
                >
                  End Date (leave blank if current)
                </label>
                <input
                  id={`${idPrefix}-endDate`}
                  type="text"
                  value={role.frontmatter.endDate ?? ""}
                  onChange={(e) =>
                    updateFrontmatter({
                      endDate: optionalString(e.target.value),
                    })
                  }
                  placeholder="2024-09"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-dateNote`}
                  className="block text-xs font-medium text-slate-700"
                >
                  Date Note
                </label>
                <input
                  id={`${idPrefix}-dateNote`}
                  type="text"
                  value={role.frontmatter.dateNote ?? ""}
                  onChange={(e) =>
                    updateFrontmatter({
                      dateNote: optionalString(e.target.value),
                    })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-location`}
                  className="block text-xs font-medium text-slate-700"
                >
                  Location
                </label>
                <input
                  id={`${idPrefix}-location`}
                  type="text"
                  value={role.frontmatter.location ?? ""}
                  onChange={(e) =>
                    updateFrontmatter({
                      location: optionalString(e.target.value),
                    })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor={`${idPrefix}-companyContext`}
                  className="block text-xs font-medium text-slate-700"
                >
                  Company Context
                </label>
                <input
                  id={`${idPrefix}-companyContext`}
                  type="text"
                  value={role.frontmatter.companyContext ?? ""}
                  onChange={(e) =>
                    updateFrontmatter({
                      companyContext: optionalString(e.target.value),
                    })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor={`${idPrefix}-note`}
                  className="block text-xs font-medium text-slate-700"
                >
                  Note
                </label>
                <input
                  id={`${idPrefix}-note`}
                  type="text"
                  value={role.frontmatter.note ?? ""}
                  onChange={(e) =>
                    updateFrontmatter({ note: optionalString(e.target.value) })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <TagListInput
                  label="Skills"
                  values={role.frontmatter.skills ?? []}
                  onChange={(skills) =>
                    updateFrontmatter({ skills: optionalList(skills) })
                  }
                  placeholder="Add skill and press Enter..."
                />
              </div>

              <div className="sm:col-span-2">
                <TagListInput
                  label="Tags"
                  values={role.frontmatter.tags ?? []}
                  onChange={(tags) =>
                    updateFrontmatter({ tags: optionalList(tags) })
                  }
                  placeholder="Add tag and press Enter..."
                />
              </div>
            </div>

            <MarkdownEditor
              label={
                role.action === "update" && role.bodyMode === "append"
                  ? "Markdown body (appended to existing)"
                  : "Markdown body"
              }
              value={role.body}
              onChange={(body) => onChange({ ...role, body })}
              rows={8}
            />
          </div>
        )}

        {diffPreview ? (
          <DiffViewer
            before={diffPreview.before}
            after={diffPreview.after}
            label={`career/roles/${role.id}.md`}
          />
        ) : (
          !expanded &&
          role.body.trim().length > 0 && (
            <pre className="max-h-40 overflow-auto rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs whitespace-pre-wrap text-slate-700">
              {role.body}
            </pre>
          )
        )}
      </div>
    </section>
  );
}

function EntryProposalCard({
  entry,
  existingEntry,
  roleOptions,
  selected,
  onToggleSelected,
  onChange,
}: {
  entry: ProposedEntryChange;
  existingEntry?: ExistingVaultSnapshot["entriesById"][string];
  roleOptions: RoleOption[];
  selected: boolean;
  onToggleSelected: () => void;
  onChange: (next: ProposedEntryChange) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const idPrefix = useId();

  function updateFrontmatter(patch: Partial<EntryFrontmatter>) {
    onChange({
      ...entry,
      frontmatter: {
        ...entry.frontmatter,
        ...patch,
      },
    });
  }

  function toggleRoleId(roleId: string) {
    const current = entry.frontmatter.roleIds ?? [];
    const next = current.includes(roleId)
      ? current.filter((id) => id !== roleId)
      : [...current, roleId];
    updateFrontmatter({ roleIds: optionalList(next) });
  }

  const diffPreview = useMemo(() => {
    if (entry.action !== "update" || !existingEntry) {
      return null;
    }
    const before = serializeMarkdownWithFrontmatter(
      existingEntry.frontmatter,
      existingEntry.body,
    );
    const effectiveBody = resolveUpdatedBody(
      existingEntry.body,
      entry.body,
      entry.bodyMode,
    );
    const after = serializeMarkdownWithFrontmatter(
      entry.frontmatter,
      effectiveBody,
    );
    return { before, after };
  }, [
    entry.action,
    entry.body,
    entry.bodyMode,
    entry.frontmatter,
    existingEntry,
  ]);

  const selectedRoleIds = entry.frontmatter.roleIds ?? [];

  return (
    <section
      className={`rounded-lg border bg-white shadow-2xs transition-opacity ${
        selected
          ? "border-slate-200"
          : "border-slate-200/70 bg-slate-50/50 opacity-70"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelected}
            aria-label={`Include entry ${entry.frontmatter.title}`}
            className="mt-0.5 h-4 w-4 cursor-pointer rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ActionBadge action={entry.action} />
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                entry/{entry.id}
              </span>
              {entry.frontmatter.kind && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                  {entry.frontmatter.kind}
                </span>
              )}
              {entry.frontmatter.needsRefinement && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 ring-1 ring-amber-300">
                  Needs refinement
                </span>
              )}
              {entry.action === "update" && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  {entry.bodyMode === "append" ? "Append body" : "Replace body"}
                </span>
              )}
            </div>
            <h4 className="text-sm font-semibold text-slate-900">
              {entry.frontmatter.title}
            </h4>
            <p className="text-xs text-slate-600">{entry.rationale}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {entry.action === "update" && (
            <BodyModeSelector
              bodyMode={entry.bodyMode}
              onChange={(bodyMode) => onChange({ ...entry, bodyMode })}
            />
          )}
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="cursor-pointer rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {expanded ? "Hide editor" : "Edit"}
          </button>
        </div>
      </div>

      <div className="space-y-3 p-4">
        <AmbiguitiesCallout items={entry.ambiguities} />

        {expanded && (
          <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50/60 p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                {entry.action === "create" ? (
                  <div>
                    <label
                      htmlFor={`${idPrefix}-slug`}
                      className="block text-xs font-medium text-slate-700"
                    >
                      Slug (filename)
                    </label>
                    <input
                      id={`${idPrefix}-slug`}
                      type="text"
                      value={entry.id}
                      onChange={(e) =>
                        onChange({ ...entry, id: e.target.value })
                      }
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <span className="font-medium text-slate-700">File:</span>
                    <code className="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-slate-800">
                      career/entries/{entry.id}.md
                    </code>
                  </div>
                )}
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor={`${idPrefix}-title`}
                  className="block text-xs font-medium text-slate-700"
                >
                  Title *
                </label>
                <input
                  id={`${idPrefix}-title`}
                  type="text"
                  value={entry.frontmatter.title}
                  onChange={(e) => updateFrontmatter({ title: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-kind`}
                  className="block text-xs font-medium text-slate-700"
                >
                  Kind
                </label>
                <select
                  id={`${idPrefix}-kind`}
                  value={entry.frontmatter.kind ?? ""}
                  onChange={(e) =>
                    updateFrontmatter({
                      kind: (e.target.value || undefined) as
                        | EntryKind
                        | undefined,
                    })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                >
                  <option value="">Unspecified</option>
                  {ENTRY_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {kind}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-dateFuzzy`}
                  className="block text-xs font-medium text-slate-700"
                >
                  Date (fuzzy)
                </label>
                <input
                  id={`${idPrefix}-dateFuzzy`}
                  type="text"
                  value={entry.frontmatter.dateFuzzy ?? ""}
                  onChange={(e) =>
                    updateFrontmatter({
                      dateFuzzy: optionalString(e.target.value),
                    })
                  }
                  placeholder="e.g. Q2 2023, late 2021"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor={`${idPrefix}-url`}
                  className="block text-xs font-medium text-slate-700"
                >
                  URL
                </label>
                <input
                  id={`${idPrefix}-url`}
                  type="url"
                  value={entry.frontmatter.url ?? ""}
                  onChange={(e) =>
                    updateFrontmatter({ url: optionalString(e.target.value) })
                  }
                  placeholder="https://..."
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={entry.frontmatter.needsRefinement}
                    onChange={(e) =>
                      updateFrontmatter({ needsRefinement: e.target.checked })
                    }
                    className="h-4 w-4 cursor-pointer rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                  />
                  <span>Needs refinement</span>
                </label>
              </div>

              <div className="sm:col-span-2">
                <span className="block text-xs font-medium text-slate-700">
                  Linked Roles
                </span>
                {roleOptions.length === 0 ? (
                  <p className="mt-1 text-xs text-slate-500 italic">
                    No roles available in vault or proposal yet.
                  </p>
                ) : (
                  <div className="mt-1 max-h-36 space-y-1 overflow-y-auto rounded-md border border-slate-200 bg-white p-2">
                    {roleOptions.map((opt) => (
                      <label
                        key={opt.id}
                        className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={selectedRoleIds.includes(opt.id)}
                          onChange={() => toggleRoleId(opt.id)}
                          className="h-3.5 w-3.5 cursor-pointer rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        <span className="min-w-0 truncate text-slate-800">
                          {opt.company} — {opt.title}{" "}
                          <span className="font-mono text-slate-400">
                            ({opt.id})
                          </span>
                        </span>
                        {opt.isProposed && (
                          <span className="ml-auto shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                            new
                          </span>
                        )}
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <div className="sm:col-span-2">
                <TagListInput
                  label="Tags"
                  values={entry.frontmatter.tags ?? []}
                  onChange={(tags) =>
                    updateFrontmatter({ tags: optionalList(tags) })
                  }
                  placeholder="Add tag and press Enter..."
                />
              </div>
            </div>

            <MarkdownEditor
              label={
                entry.action === "update" && entry.bodyMode === "append"
                  ? "Markdown body (appended to existing)"
                  : "Markdown body"
              }
              value={entry.body}
              onChange={(body) => onChange({ ...entry, body })}
              rows={8}
            />
          </div>
        )}

        {diffPreview ? (
          <DiffViewer
            before={diffPreview.before}
            after={diffPreview.after}
            label={`career/entries/${entry.id}.md`}
          />
        ) : (
          !expanded &&
          entry.body.trim().length > 0 && (
            <pre className="max-h-40 overflow-auto rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs whitespace-pre-wrap text-slate-700">
              {entry.body}
            </pre>
          )
        )}
      </div>
    </section>
  );
}

function nextStableKeys(
  count: number,
  prefix: string,
  counter: { current: number },
): string[] {
  const keys: string[] = [];
  for (let i = 0; i < count; i += 1) {
    counter.current += 1;
    keys.push(`${prefix}-${counter.current}`);
  }
  return keys;
}

export function ProposalReviewPanel({
  changeSet,
  existing,
  onApplied,
  onChangeSetChange,
}: ProposalReviewPanelProps) {
  const keyCounterRef = useRef(0);
  const [draft, setDraft] = useState<VaultChangeSet>(changeSet);
  const [roleKeys, setRoleKeys] = useState<string[]>(() =>
    nextStableKeys(changeSet.roles.length, "role", keyCounterRef),
  );
  const [entryKeys, setEntryKeys] = useState<string[]>(() =>
    nextStableKeys(changeSet.entries.length, "entry", keyCounterRef),
  );
  const [profileSelected, setProfileSelected] = useState(true);
  const [deselectedRoleIndices, setDeselectedRoleIndices] = useState<
    Set<number>
  >(() => new Set());
  const [deselectedEntryIndices, setDeselectedEntryIndices] = useState<
    Set<number>
  >(() => new Set());
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applyResult, setApplyResult] =
    useState<ApplyVaultChangesResult | null>(null);

  const lastEmittedRef = useRef<VaultChangeSet | null>(null);

  useEffect(() => {
    if (changeSet === lastEmittedRef.current) {
      return;
    }
    setDraft(changeSet);
    setRoleKeys(nextStableKeys(changeSet.roles.length, "role", keyCounterRef));
    setEntryKeys(
      nextStableKeys(changeSet.entries.length, "entry", keyCounterRef),
    );
    setProfileSelected(true);
    setDeselectedRoleIndices(new Set());
    setDeselectedEntryIndices(new Set());
    setApplyError(null);
    setApplyResult(null);
  }, [changeSet]);

  function commitDraft(next: VaultChangeSet) {
    lastEmittedRef.current = next;
    setDraft(next);
    setApplyError(null);
    onChangeSetChange?.(next);
  }

  const roleOptions = useMemo<RoleOption[]>(() => {
    const map = new Map<string, RoleOption>();
    for (const role of Object.values(existing.rolesById)) {
      map.set(role.id, {
        id: role.id,
        company: role.frontmatter.company,
        title: role.frontmatter.title,
        isProposed: false,
      });
    }
    for (const role of draft.roles) {
      if (!map.has(role.id)) {
        map.set(role.id, {
          id: role.id,
          company: role.frontmatter.company,
          title: role.frontmatter.title,
          isProposed: true,
        });
      }
    }
    return [...map.values()];
  }, [draft.roles, existing.rolesById]);

  const hasProfileUpdate = Boolean(draft.profileUpdate);
  const selectedRoleCount = draft.roles.reduce(
    (acc, _, idx) => acc + (deselectedRoleIndices.has(idx) ? 0 : 1),
    0,
  );
  const selectedEntryCount = draft.entries.reduce(
    (acc, _, idx) => acc + (deselectedEntryIndices.has(idx) ? 0 : 1),
    0,
  );
  const totalProposedCount =
    (hasProfileUpdate ? 1 : 0) + draft.roles.length + draft.entries.length;
  const totalSelectedCount =
    (hasProfileUpdate && profileSelected ? 1 : 0) +
    selectedRoleCount +
    selectedEntryCount;

  async function handleApply() {
    setApplyError(null);
    setApplyResult(null);

    const request: ApplyVaultChangesRequest = {};

    if (draft.profileUpdate && profileSelected) {
      const merged = mergeProfilePatch(
        existing.profile,
        draft.profileUpdate.patch,
      );
      if (!merged.complete || !merged.profile) {
        setApplyError(
          "Profile update is incomplete: please provide a valid fullName and email before applying.",
        );
        return;
      }
      request.profile = merged.profile;
    }

    const chosenRoles = draft.roles
      .filter((_, idx) => !deselectedRoleIndices.has(idx))
      .map((role) => ({
        action: role.action,
        id: role.id.trim(),
        frontmatter: role.frontmatter,
        bodyMode: role.bodyMode,
        body: role.body,
      }));
    if (chosenRoles.length > 0) {
      request.roles = chosenRoles;
    }

    const chosenEntries = draft.entries
      .filter((_, idx) => !deselectedEntryIndices.has(idx))
      .map((entry) => ({
        action: entry.action,
        id: entry.id.trim(),
        frontmatter: entry.frontmatter,
        bodyMode: entry.bodyMode,
        body: entry.body,
      }));
    if (chosenEntries.length > 0) {
      request.entries = chosenEntries;
    }

    setApplying(true);
    try {
      const result = await applyVaultChanges(request);
      setApplyResult(result);
      onApplied(result);
    } catch (err) {
      if (err instanceof ApiError) {
        setApplyError(err.message);
      } else {
        setApplyError(
          err instanceof Error ? err.message : "Failed to apply vault changes",
        );
      }
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="space-y-4">
      {draft.notes && draft.notes.trim().length > 0 && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-950">
          <div className="font-semibold text-blue-900">Extractor Notes</div>
          <p className="mt-1 whitespace-pre-wrap leading-relaxed">
            {draft.notes}
          </p>
        </div>
      )}

      {applyError && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900">
          <div className="font-semibold">Could not apply selected changes</div>
          <p className="mt-1">{applyError}</p>
        </div>
      )}

      {applyResult && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-950">
          <div className="font-semibold text-emerald-900">
            Applied to Career Vault
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {applyResult.applied.profileUpdated && (
              <button
                type="button"
                onClick={() => navigateTo("/vault?tab=profile")}
                className="cursor-pointer rounded-md border border-emerald-300 bg-white px-2 py-1 font-medium text-emerald-900 hover:bg-emerald-100"
              >
                Open Profile →
              </button>
            )}
            {applyResult.applied.rolesCreated.map((id) => (
              <button
                key={`rc-${id}`}
                type="button"
                onClick={() =>
                  navigateTo(`/vault?tab=roles&id=${encodeURIComponent(id)}`)
                }
                className="cursor-pointer rounded-md border border-emerald-300 bg-white px-2 py-1 font-mono text-emerald-900 hover:bg-emerald-100"
              >
                + role/{id} →
              </button>
            ))}
            {applyResult.applied.rolesUpdated.map((id) => (
              <button
                key={`ru-${id}`}
                type="button"
                onClick={() =>
                  navigateTo(`/vault?tab=roles&id=${encodeURIComponent(id)}`)
                }
                className="cursor-pointer rounded-md border border-emerald-300 bg-white px-2 py-1 font-mono text-emerald-900 hover:bg-emerald-100"
              >
                ~ role/{id} →
              </button>
            ))}
            {applyResult.applied.entriesCreated.map((id) => (
              <button
                key={`ec-${id}`}
                type="button"
                onClick={() =>
                  navigateTo(`/vault?tab=entries&id=${encodeURIComponent(id)}`)
                }
                className="cursor-pointer rounded-md border border-emerald-300 bg-white px-2 py-1 font-mono text-emerald-900 hover:bg-emerald-100"
              >
                + entry/{id} →
              </button>
            ))}
            {applyResult.applied.entriesUpdated.map((id) => (
              <button
                key={`eu-${id}`}
                type="button"
                onClick={() =>
                  navigateTo(`/vault?tab=entries&id=${encodeURIComponent(id)}`)
                }
                className="cursor-pointer rounded-md border border-emerald-300 bg-white px-2 py-1 font-mono text-emerald-900 hover:bg-emerald-100"
              >
                ~ entry/{id} →
              </button>
            ))}
          </div>
        </div>
      )}

      {totalProposedCount === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white px-6 py-8 text-center text-sm text-slate-500">
          No profile, role, or entry changes were proposed in this draft.
        </div>
      ) : (
        <>
          {draft.profileUpdate && (
            <ProfileProposalCard
              summary={draft.profileUpdate.summary}
              patch={draft.profileUpdate.patch}
              ambiguities={draft.profileUpdate.ambiguities}
              existingProfile={existing.profile}
              selected={profileSelected}
              onToggleSelected={() => setProfileSelected((prev) => !prev)}
              onPatchChange={(nextPatch) => {
                if (!draft.profileUpdate) {
                  return;
                }
                commitDraft({
                  ...draft,
                  profileUpdate: {
                    ...draft.profileUpdate,
                    patch: nextPatch,
                  },
                });
              }}
            />
          )}

          {draft.roles.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                Roles ({draft.roles.length})
              </h3>
              {draft.roles.map((role, idx) => (
                <RoleProposalCard
                  key={roleKeys[idx] ?? `role-fallback-${role.id}`}
                  role={role}
                  existingRole={existing.rolesById[role.id]}
                  selected={!deselectedRoleIndices.has(idx)}
                  onToggleSelected={() => {
                    setDeselectedRoleIndices((prev) => {
                      const next = new Set(prev);
                      if (next.has(idx)) {
                        next.delete(idx);
                      } else {
                        next.add(idx);
                      }
                      return next;
                    });
                  }}
                  onChange={(updated) => {
                    const nextRoles = draft.roles.map((item, i) =>
                      i === idx ? updated : item,
                    );
                    commitDraft({ ...draft, roles: nextRoles });
                  }}
                />
              ))}
            </div>
          )}

          {draft.entries.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                Entries ({draft.entries.length})
              </h3>
              {draft.entries.map((entry, idx) => (
                <EntryProposalCard
                  key={entryKeys[idx] ?? `entry-fallback-${entry.id}`}
                  entry={entry}
                  existingEntry={existing.entriesById[entry.id]}
                  roleOptions={roleOptions}
                  selected={!deselectedEntryIndices.has(idx)}
                  onToggleSelected={() => {
                    setDeselectedEntryIndices((prev) => {
                      const next = new Set(prev);
                      if (next.has(idx)) {
                        next.delete(idx);
                      } else {
                        next.add(idx);
                      }
                      return next;
                    });
                  }}
                  onChange={(updated) => {
                    const nextEntries = draft.entries.map((item, i) =>
                      i === idx ? updated : item,
                    );
                    commitDraft({ ...draft, entries: nextEntries });
                  }}
                />
              ))}
            </div>
          )}

          <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white/95 px-4 py-3 shadow-xs backdrop-blur-xs">
            <span className="text-xs text-slate-600">
              <strong className="font-semibold text-slate-900">
                {totalSelectedCount}
              </strong>{" "}
              of {totalProposedCount}{" "}
              {totalProposedCount === 1 ? "item" : "items"} selected
            </span>
            <button
              type="button"
              disabled={applying || totalSelectedCount === 0}
              onClick={() => void handleApply()}
              className="cursor-pointer rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {applying
                ? "Applying to Vault..."
                : `Apply Selected to Vault (${totalSelectedCount})`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
