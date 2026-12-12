import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { VaultWarning } from "../../core/vault/repository";
import { comparePartialDatesDesc, formatDateRange } from "../../shared/dates";
import {
  ENTRY_KINDS,
  type EntryFrontmatter,
  type EntryKind,
  type EntryRecord,
  type Profile,
  type RoleFrontmatter,
} from "../../shared/schemas";
import { suggestEntrySlug, suggestRoleSlug } from "../../shared/slug";
import { MarkdownEditor } from "../components/MarkdownEditor";
import { TagListInput } from "../components/TagListInput";
import {
  ApiError,
  createEntry,
  createRole,
  deleteEntry,
  deleteRole,
  fetchEntries,
  fetchProfile,
  fetchRawCareerFile,
  fetchRole,
  fetchRoles,
  type RoleWithCount,
  saveProfile,
  saveRawCareerFile,
  updateEntry,
  updateRole,
} from "../lib/api";
import { useRoute } from "../lib/router";

export interface VaultPageProps {
  onVaultChanged: () => void;
}

type VaultTab = "profile" | "roles" | "entries";

interface KeyedLink {
  _key: string;
  label: string;
  url: string;
}

interface KeyedSkillGroup {
  _key: string;
  category: string;
  items: string[];
}

interface KeyedEducation {
  _key: string;
  degree: string;
  institution: string;
  dateRange: string;
  details: string;
}

interface KeyedCertification {
  _key: string;
  name: string;
  issuer: string;
  date: string;
  note: string;
}

interface ProfileDraft {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  note: string;
  links: KeyedLink[];
  skills: KeyedSkillGroup[];
  education: KeyedEducation[];
  certifications: KeyedCertification[];
}

interface RoleDraft {
  id: string;
  company: string;
  title: string;
  startDate: string;
  endDate: string;
  dateNote: string;
  location: string;
  companyContext: string;
  note: string;
  skills: string[];
  tags: string[];
  body: string;
}

interface EntryDraft {
  id: string;
  title: string;
  kind: EntryKind | "";
  needsRefinement: boolean;
  roleIds: string[];
  dateFuzzy: string;
  url: string;
  tags: string[];
  body: string;
}

let keyCounter = 0;
function nextKey(prefix: string): string {
  keyCounter += 1;
  return `${prefix}-${keyCounter}`;
}

function emptyProfileDraft(): ProfileDraft {
  return {
    fullName: "",
    email: "",
    phone: "",
    location: "",
    note: "",
    links: [],
    skills: [],
    education: [],
    certifications: [],
  };
}

function profileToDraft(profile: Profile | null): ProfileDraft {
  if (!profile) {
    return emptyProfileDraft();
  }
  return {
    fullName: profile.fullName,
    email: profile.email,
    phone: profile.phone ?? "",
    location: profile.location ?? "",
    note: profile.note ?? "",
    links: (profile.links ?? []).map((item) => ({
      _key: nextKey("link"),
      label: item.label,
      url: item.url,
    })),
    skills: (profile.skills ?? []).map((group) => ({
      _key: nextKey("skill"),
      category: group.category,
      items: [...group.items],
    })),
    education: (profile.education ?? []).map((item) => ({
      _key: nextKey("edu"),
      degree: item.degree,
      institution: item.institution,
      dateRange: item.dateRange ?? "",
      details: item.details ?? "",
    })),
    certifications: (profile.certifications ?? []).map((item) => ({
      _key: nextKey("cert"),
      name: item.name,
      issuer: item.issuer ?? "",
      date: item.date ?? "",
      note: item.note ?? "",
    })),
  };
}

function optStr(val: string): string | undefined {
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function draftToProfile(draft: ProfileDraft): Profile {
  const links = draft.links
    .filter((l) => l.label.trim() || l.url.trim())
    .map((l) => ({ label: l.label.trim(), url: l.url.trim() }));

  const skills = draft.skills
    .filter((s) => s.category.trim() || s.items.length > 0)
    .map((s) => ({
      category: s.category.trim(),
      items: s.items.map((i) => i.trim()).filter(Boolean),
    }));

  const education = draft.education
    .filter((e) => e.degree.trim() || e.institution.trim())
    .map((e) => ({
      degree: e.degree.trim(),
      institution: e.institution.trim(),
      ...(optStr(e.dateRange) ? { dateRange: optStr(e.dateRange) } : {}),
      ...(optStr(e.details) ? { details: optStr(e.details) } : {}),
    }));

  const certifications = draft.certifications
    .filter((c) => c.name.trim())
    .map((c) => ({
      name: c.name.trim(),
      ...(optStr(c.issuer) ? { issuer: optStr(c.issuer) } : {}),
      ...(optStr(c.date) ? { date: optStr(c.date) } : {}),
      ...(optStr(c.note) ? { note: optStr(c.note) } : {}),
    }));

  return {
    fullName: draft.fullName.trim(),
    email: draft.email.trim(),
    ...(optStr(draft.phone) ? { phone: optStr(draft.phone) } : {}),
    ...(optStr(draft.location) ? { location: optStr(draft.location) } : {}),
    ...(optStr(draft.note) ? { note: optStr(draft.note) } : {}),
    ...(links.length > 0 ? { links } : {}),
    ...(skills.length > 0 ? { skills } : {}),
    ...(education.length > 0 ? { education } : {}),
    ...(certifications.length > 0 ? { certifications } : {}),
  };
}

function emptyRoleDraft(): RoleDraft {
  return {
    id: "",
    company: "",
    title: "",
    startDate: "",
    endDate: "",
    dateNote: "",
    location: "",
    companyContext: "",
    note: "",
    skills: [],
    tags: [],
    body: "",
  };
}

function roleToDraft(role: RoleWithCount): RoleDraft {
  return {
    id: role.id,
    company: role.frontmatter.company,
    title: role.frontmatter.title,
    startDate: role.frontmatter.startDate,
    endDate: role.frontmatter.endDate ?? "",
    dateNote: role.frontmatter.dateNote ?? "",
    location: role.frontmatter.location ?? "",
    companyContext: role.frontmatter.companyContext ?? "",
    note: role.frontmatter.note ?? "",
    skills: [...(role.frontmatter.skills ?? [])],
    tags: [...(role.frontmatter.tags ?? [])],
    body: role.body,
  };
}

function draftToRoleFrontmatter(draft: RoleDraft): RoleFrontmatter {
  return {
    company: draft.company.trim(),
    title: draft.title.trim(),
    startDate: draft.startDate.trim(),
    ...(optStr(draft.endDate) ? { endDate: optStr(draft.endDate) } : {}),
    ...(optStr(draft.dateNote) ? { dateNote: optStr(draft.dateNote) } : {}),
    ...(optStr(draft.location) ? { location: optStr(draft.location) } : {}),
    ...(optStr(draft.companyContext)
      ? { companyContext: optStr(draft.companyContext) }
      : {}),
    ...(optStr(draft.note) ? { note: optStr(draft.note) } : {}),
    ...(draft.skills.length > 0 ? { skills: draft.skills } : {}),
    ...(draft.tags.length > 0 ? { tags: draft.tags } : {}),
  };
}

function emptyEntryDraft(): EntryDraft {
  return {
    id: "",
    title: "",
    kind: "",
    needsRefinement: false,
    roleIds: [],
    dateFuzzy: "",
    url: "",
    tags: [],
    body: "",
  };
}

function entryToDraft(entry: EntryRecord): EntryDraft {
  return {
    id: entry.id,
    title: entry.frontmatter.title,
    kind: entry.frontmatter.kind ?? "",
    needsRefinement: entry.frontmatter.needsRefinement,
    roleIds: [...(entry.frontmatter.roleIds ?? [])],
    dateFuzzy: entry.frontmatter.dateFuzzy ?? "",
    url: entry.frontmatter.url ?? "",
    tags: [...(entry.frontmatter.tags ?? [])],
    body: entry.body,
  };
}

function draftToEntryFrontmatter(draft: EntryDraft): EntryFrontmatter {
  return {
    title: draft.title.trim(),
    ...(draft.kind ? { kind: draft.kind } : {}),
    ...(draft.roleIds.length > 0 ? { roleIds: draft.roleIds } : {}),
    ...(optStr(draft.dateFuzzy) ? { dateFuzzy: optStr(draft.dateFuzzy) } : {}),
    ...(draft.tags.length > 0 ? { tags: draft.tags } : {}),
    ...(optStr(draft.url) ? { url: optStr(draft.url) } : {}),
    needsRefinement: draft.needsRefinement,
  };
}

function parseTabParam(raw: string | null): VaultTab {
  if (raw === "profile" || raw === "roles" || raw === "entries") {
    return raw;
  }
  return "roles";
}

function inferTabFromRawPath(rawPath: string): VaultTab {
  if (rawPath === "career/profile.yaml") {
    return "profile";
  }
  if (rawPath.startsWith("career/entries/")) {
    return "entries";
  }
  return "roles";
}

function inferSlugFromRawPath(rawPath: string): string | null {
  const match = /^career\/(?:roles|entries)\/([a-z0-9-]+)\.md$/.exec(rawPath);
  return match?.[1] ?? null;
}

export function VaultPage({ onVaultChanged }: VaultPageProps) {
  const { searchParams, navigate } = useRoute();

  const tabParam = searchParams.get("tab");
  const idParam = searchParams.get("id");
  const rawParam = searchParams.get("raw");

  const [activeTab, setActiveTab] = useState<VaultTab>(() =>
    rawParam
      ? inferTabFromRawPath(rawParam)
      : tabParam
        ? parseTabParam(tabParam)
        : "roles",
  );

  // Loaded vault data
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [roles, setRoles] = useState<RoleWithCount[]>([]);
  const [entries, setEntries] = useState<EntryRecord[]>([]);
  const [warnings, setWarnings] = useState<VaultWarning[]>([]);

  // Selection & mode
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [isCreatingRole, setIsCreatingRole] = useState(false);
  const [roleSlugManual, setRoleSlugManual] = useState(false);

  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [isCreatingEntry, setIsCreatingEntry] = useState(false);
  const [entrySlugManual, setEntrySlugManual] = useState(false);

  // Drafts
  const [profileDraft, setProfileDraft] =
    useState<ProfileDraft>(emptyProfileDraft);
  const [roleDraft, setRoleDraft] = useState<RoleDraft>(emptyRoleDraft);
  const [entryDraft, setEntryDraft] = useState<EntryDraft>(emptyEntryDraft);

  // Dirty flags & feedback
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  // Raw source mode
  const [rawPath, setRawPath] = useState<string | null>(rawParam);
  const [rawContent, setRawContent] = useState<string>("");
  const [rawLoading, setRawLoading] = useState(false);
  const [rawError, setRawError] = useState<string | null>(null);
  const [rawValidation, setRawValidation] = useState<{
    valid: boolean;
    warning?: VaultWarning;
  } | null>(null);

  // Entries filters
  const [entrySearch, setEntrySearch] = useState("");
  const [onlyNeedsRefinement, setOnlyNeedsRefinement] = useState(false);
  const [kindFilter, setKindFilter] = useState<EntryKind | "">("");
  const [roleFilter, setRoleFilter] = useState<string>("");

  // Delete role dialog
  const [deleteRoleDialog, setDeleteRoleDialog] = useState<{
    role: RoleWithCount;
    referencingEntries: EntryRecord[];
    cleanReferences: boolean;
    deleting: boolean;
  } | null>(null);

  const initialSyncedRef = useRef(false);

  const loadAllVaultData = useCallback(async (signal?: AbortSignal) => {
    setLoadError(null);
    const [profileRes, rolesRes, entriesRes] = await Promise.all([
      fetchProfile(signal),
      fetchRoles(signal),
      fetchEntries(undefined, signal),
    ]);

    const sortedRoles = [...rolesRes.roles].sort((a, b) => {
      const cmp = comparePartialDatesDesc(
        a.frontmatter.startDate,
        b.frontmatter.startDate,
      );
      return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
    });

    const combinedWarnings: VaultWarning[] = [];
    const seenPaths = new Set<string>();
    const pushWarning = (w: VaultWarning | undefined) => {
      if (w && !seenPaths.has(w.path)) {
        seenPaths.add(w.path);
        combinedWarnings.push(w);
      }
    };
    pushWarning(profileRes.warning);
    for (const w of rolesRes.warnings) pushWarning(w);
    for (const w of entriesRes.warnings) pushWarning(w);

    setProfile(profileRes.profile);
    setRoles(sortedRoles);
    setEntries(entriesRes.entries);
    setWarnings(combinedWarnings);

    return {
      profile: profileRes.profile,
      roles: sortedRoles,
      entries: entriesRes.entries,
    };
  }, []);

  // Initial load
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);

    void (async () => {
      try {
        const data = await loadAllVaultData(controller.signal);
        setProfileDraft(profileToDraft(data.profile));

        const initialRole =
          (tabParam === "roles" && idParam
            ? data.roles.find((r) => r.id === idParam)
            : null) ??
          data.roles[0] ??
          null;
        if (initialRole) {
          setSelectedRoleId(initialRole.id);
          setRoleDraft(roleToDraft(initialRole));
        }

        const initialEntry =
          (tabParam === "entries" && idParam
            ? data.entries.find((e) => e.id === idParam)
            : null) ??
          data.entries[0] ??
          null;
        if (initialEntry) {
          setSelectedEntryId(initialEntry.id);
          setEntryDraft(entryToDraft(initialEntry));
        }

        initialSyncedRef.current = true;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setLoadError(
          err instanceof Error ? err.message : "Failed to load career vault",
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    })();

    return () => controller.abort();
  }, [loadAllVaultData, tabParam, idParam]);

  // Sync URL query params after initial load (e.g. deep links or browser back/forward)
  useEffect(() => {
    if (!initialSyncedRef.current) {
      return;
    }
    if (rawParam) {
      setActiveTab(inferTabFromRawPath(rawParam));
      setRawPath(rawParam);
      return;
    }
    if (tabParam) {
      const nextTab = parseTabParam(tabParam);
      setActiveTab(nextTab);
      if (nextTab === "roles" && idParam) {
        const match = roles.find((r) => r.id === idParam);
        if (match) {
          setSelectedRoleId(match.id);
          setIsCreatingRole(false);
          setRoleDraft(roleToDraft(match));
          setRawPath(null);
        }
      } else if (nextTab === "entries" && idParam) {
        const match = entries.find((e) => e.id === idParam);
        if (match) {
          setSelectedEntryId(match.id);
          setIsCreatingEntry(false);
          setEntryDraft(entryToDraft(match));
          setRawPath(null);
        }
      }
    }
  }, [tabParam, idParam, rawParam, roles, entries]);

  // Load raw file whenever rawPath changes
  useEffect(() => {
    if (!rawPath) {
      return;
    }

    const controller = new AbortController();
    setRawLoading(true);
    setRawError(null);
    setRawValidation(null);

    void (async () => {
      try {
        const res = await fetchRawCareerFile(rawPath, controller.signal);
        setRawContent(res.content);
        setDirty(false);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setRawError(
          err instanceof Error ? err.message : "Failed to load raw file",
        );
      } finally {
        if (!controller.signal.aborted) {
          setRawLoading(false);
        }
      }
    })();

    return () => controller.abort();
  }, [rawPath]);

  function confirmDiscardIfDirty(): boolean {
    if (!dirty) {
      return true;
    }
    return window.confirm(
      "You have unsaved changes. Discard them and continue?",
    );
  }

  function clearFeedback() {
    setSaveError(null);
    setSaveNotice(null);
    setRawValidation(null);
  }

  function switchTab(nextTab: VaultTab) {
    if (nextTab === activeTab && !rawPath) {
      return;
    }
    if (!confirmDiscardIfDirty()) {
      return;
    }
    clearFeedback();
    setDirty(false);
    setRawPath(null);
    setActiveTab(nextTab);

    const params = new URLSearchParams({ tab: nextTab });
    if (nextTab === "roles" && selectedRoleId && !isCreatingRole) {
      params.set("id", selectedRoleId);
    } else if (nextTab === "entries" && selectedEntryId && !isCreatingEntry) {
      params.set("id", selectedEntryId);
    }
    navigate(`/vault?${params.toString()}`, { replace: true });
  }

  function openRawFile(targetPath: string) {
    if (rawPath === targetPath) {
      return;
    }
    if (!confirmDiscardIfDirty()) {
      return;
    }
    clearFeedback();
    setDirty(false);
    const inferredTab = inferTabFromRawPath(targetPath);
    setActiveTab(inferredTab);
    setRawPath(targetPath);
    navigate(`/vault?raw=${encodeURIComponent(targetPath)}`, { replace: true });
  }

  function exitRawMode() {
    if (!confirmDiscardIfDirty()) {
      return;
    }
    const closingPath = rawPath;
    clearFeedback();
    setDirty(false);
    setRawPath(null);

    const slug = closingPath ? inferSlugFromRawPath(closingPath) : null;
    if (activeTab === "roles" && slug) {
      const match = roles.find((r) => r.id === slug);
      if (match) {
        setSelectedRoleId(match.id);
        setIsCreatingRole(false);
        setRoleDraft(roleToDraft(match));
        navigate(`/vault?tab=roles&id=${encodeURIComponent(match.id)}`, {
          replace: true,
        });
        return;
      }
    } else if (activeTab === "entries" && slug) {
      const match = entries.find((e) => e.id === slug);
      if (match) {
        setSelectedEntryId(match.id);
        setIsCreatingEntry(false);
        setEntryDraft(entryToDraft(match));
        navigate(`/vault?tab=entries&id=${encodeURIComponent(match.id)}`, {
          replace: true,
        });
        return;
      }
    } else if (activeTab === "profile") {
      setProfileDraft(profileToDraft(profile));
    }

    navigate(`/vault?tab=${activeTab}`, { replace: true });
  }

  function selectRole(role: RoleWithCount) {
    if (role.id === selectedRoleId && !isCreatingRole && !rawPath) {
      return;
    }
    if (!confirmDiscardIfDirty()) {
      return;
    }
    clearFeedback();
    setDirty(false);
    setRawPath(null);
    setIsCreatingRole(false);
    setRoleSlugManual(false);
    setSelectedRoleId(role.id);
    setRoleDraft(roleToDraft(role));
    navigate(`/vault?tab=roles&id=${encodeURIComponent(role.id)}`, {
      replace: true,
    });
  }

  function startNewRole() {
    if (!confirmDiscardIfDirty()) {
      return;
    }
    clearFeedback();
    setDirty(false);
    setRawPath(null);
    setSelectedRoleId(null);
    setIsCreatingRole(true);
    setRoleSlugManual(false);
    setRoleDraft(emptyRoleDraft());
    navigate("/vault?tab=roles", { replace: true });
  }

  function selectEntry(entry: EntryRecord) {
    if (entry.id === selectedEntryId && !isCreatingEntry && !rawPath) {
      return;
    }
    if (!confirmDiscardIfDirty()) {
      return;
    }
    clearFeedback();
    setDirty(false);
    setRawPath(null);
    setIsCreatingEntry(false);
    setEntrySlugManual(false);
    setSelectedEntryId(entry.id);
    setEntryDraft(entryToDraft(entry));
    navigate(`/vault?tab=entries&id=${encodeURIComponent(entry.id)}`, {
      replace: true,
    });
  }

  function jumpToEntry(entryId: string) {
    const match = entries.find((e) => e.id === entryId);
    if (!match) {
      return;
    }
    if (!confirmDiscardIfDirty()) {
      return;
    }
    clearFeedback();
    setDirty(false);
    setRawPath(null);
    setActiveTab("entries");
    setIsCreatingEntry(false);
    setEntrySlugManual(false);
    setSelectedEntryId(match.id);
    setEntryDraft(entryToDraft(match));
    navigate(`/vault?tab=entries&id=${encodeURIComponent(match.id)}`);
  }

  function startNewEntry() {
    if (!confirmDiscardIfDirty()) {
      return;
    }
    clearFeedback();
    setDirty(false);
    setRawPath(null);
    setSelectedEntryId(null);
    setIsCreatingEntry(true);
    setEntrySlugManual(false);
    setEntryDraft(emptyEntryDraft());
    navigate("/vault?tab=entries", { replace: true });
  }

  // Save handlers
  async function handleSaveProfile() {
    setSaving(true);
    clearFeedback();
    try {
      const payload = draftToProfile(profileDraft);
      const res = await saveProfile(payload);
      setProfile(res.profile);
      setProfileDraft(profileToDraft(res.profile));
      setDirty(false);
      setSaveNotice("Profile saved.");
      await loadAllVaultData();
      onVaultChanged();
    } catch (err) {
      setSaveError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : "Failed to save profile",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveRole() {
    setSaving(true);
    clearFeedback();
    try {
      const frontmatter = draftToRoleFrontmatter(roleDraft);
      if (isCreatingRole) {
        const slug = roleDraft.id.trim();
        if (!slug) {
          throw new Error("Slug (filename) is required.");
        }
        const res = await createRole({
          id: slug,
          frontmatter,
          body: roleDraft.body,
        });
        const data = await loadAllVaultData();
        const saved = data.roles.find((r) => r.id === res.role.id);
        setIsCreatingRole(false);
        setRoleSlugManual(false);
        setSelectedRoleId(res.role.id);
        if (saved) {
          setRoleDraft(roleToDraft(saved));
        }
        setDirty(false);
        setSaveNotice(`Created role "${res.role.id}".`);
        navigate(`/vault?tab=roles&id=${encodeURIComponent(res.role.id)}`, {
          replace: true,
        });
        onVaultChanged();
      } else if (selectedRoleId) {
        await updateRole(selectedRoleId, {
          frontmatter,
          body: roleDraft.body,
        });
        const data = await loadAllVaultData();
        const saved = data.roles.find((r) => r.id === selectedRoleId);
        if (saved) {
          setRoleDraft(roleToDraft(saved));
        }
        setDirty(false);
        setSaveNotice("Role saved.");
        onVaultChanged();
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Failed to save role");
    } finally {
      setSaving(false);
    }
  }

  async function openDeleteRoleDialog() {
    if (!selectedRoleId) {
      return;
    }
    const role = roles.find((r) => r.id === selectedRoleId);
    if (!role) {
      return;
    }
    try {
      const detail = await fetchRole(selectedRoleId);
      setDeleteRoleDialog({
        role,
        referencingEntries: detail.referencingEntries,
        cleanReferences: true,
        deleting: false,
      });
    } catch {
      const fallbackRefs = entries.filter((e) =>
        e.frontmatter.roleIds?.includes(selectedRoleId),
      );
      setDeleteRoleDialog({
        role,
        referencingEntries: fallbackRefs,
        cleanReferences: true,
        deleting: false,
      });
    }
  }

  async function confirmDeleteRole() {
    if (!deleteRoleDialog) {
      return;
    }
    setDeleteRoleDialog((prev) => (prev ? { ...prev, deleting: true } : null));
    clearFeedback();
    try {
      await deleteRole(
        deleteRoleDialog.role.id,
        deleteRoleDialog.cleanReferences,
      );
      setDeleteRoleDialog(null);
      const data = await loadAllVaultData();
      const nextRole = data.roles[0] ?? null;
      setSelectedRoleId(nextRole?.id ?? null);
      setIsCreatingRole(false);
      setRoleDraft(nextRole ? roleToDraft(nextRole) : emptyRoleDraft());
      setDirty(false);
      setSaveNotice(`Deleted role "${deleteRoleDialog.role.id}".`);
      onVaultChanged();
    } catch (err) {
      setDeleteRoleDialog((prev) =>
        prev ? { ...prev, deleting: false } : null,
      );
      setSaveError(
        err instanceof Error ? err.message : "Failed to delete role",
      );
    }
  }

  async function handleSaveEntry() {
    setSaving(true);
    clearFeedback();
    try {
      const frontmatter = draftToEntryFrontmatter(entryDraft);
      if (isCreatingEntry) {
        const slug = entryDraft.id.trim();
        if (!slug) {
          throw new Error("Slug (filename) is required.");
        }
        const res = await createEntry({
          id: slug,
          frontmatter,
          body: entryDraft.body,
        });
        const data = await loadAllVaultData();
        const saved = data.entries.find((e) => e.id === res.entry.id);
        setIsCreatingEntry(false);
        setEntrySlugManual(false);
        setSelectedEntryId(res.entry.id);
        if (saved) {
          setEntryDraft(entryToDraft(saved));
        }
        setDirty(false);
        setSaveNotice(`Created entry "${res.entry.id}".`);
        navigate(`/vault?tab=entries&id=${encodeURIComponent(res.entry.id)}`, {
          replace: true,
        });
        onVaultChanged();
      } else if (selectedEntryId) {
        await updateEntry(selectedEntryId, {
          frontmatter,
          body: entryDraft.body,
        });
        const data = await loadAllVaultData();
        const saved = data.entries.find((e) => e.id === selectedEntryId);
        if (saved) {
          setEntryDraft(entryToDraft(saved));
        }
        setDirty(false);
        setSaveNotice("Entry saved.");
        onVaultChanged();
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Failed to save entry");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteEntry() {
    if (!selectedEntryId) {
      return;
    }
    const target = entries.find((e) => e.id === selectedEntryId);
    const confirmed = window.confirm(
      `Delete entry "${target?.frontmatter.title ?? selectedEntryId}"? This removes career/entries/${selectedEntryId}.md.`,
    );
    if (!confirmed) {
      return;
    }
    setSaving(true);
    clearFeedback();
    try {
      await deleteEntry(selectedEntryId);
      const data = await loadAllVaultData();
      const nextEntry = data.entries[0] ?? null;
      setSelectedEntryId(nextEntry?.id ?? null);
      setIsCreatingEntry(false);
      setEntryDraft(nextEntry ? entryToDraft(nextEntry) : emptyEntryDraft());
      setDirty(false);
      setSaveNotice(`Deleted entry "${selectedEntryId}".`);
      onVaultChanged();
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to delete entry",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveRaw() {
    if (!rawPath) {
      return;
    }
    setSaving(true);
    clearFeedback();
    try {
      const res = await saveRawCareerFile(rawPath, rawContent);
      setRawValidation({ valid: res.valid, warning: res.warning });
      setDirty(false);
      const data = await loadAllVaultData();
      if (rawPath === "career/profile.yaml") {
        setProfileDraft(profileToDraft(data.profile));
      }
      onVaultChanged();
      if (res.valid) {
        setSaveNotice(`Saved and validated ${rawPath}.`);
      }
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to save raw file",
      );
    } finally {
      setSaving(false);
    }
  }

  // Computed data
  const needsRefinementCount = useMemo(
    () => entries.filter((e) => e.frontmatter.needsRefinement).length,
    [entries],
  );

  const filteredEntries = useMemo(() => {
    const q = entrySearch.trim().toLowerCase();
    return entries.filter((entry) => {
      if (onlyNeedsRefinement && !entry.frontmatter.needsRefinement) {
        return false;
      }
      if (kindFilter && entry.frontmatter.kind !== kindFilter) {
        return false;
      }
      if (roleFilter && !entry.frontmatter.roleIds?.includes(roleFilter)) {
        return false;
      }
      if (q) {
        const haystack = [
          entry.id,
          entry.frontmatter.title,
          entry.body,
          ...(entry.frontmatter.tags ?? []),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [entries, entrySearch, onlyNeedsRefinement, kindFilter, roleFilter]);

  const linkedEntriesForSelectedRole = useMemo(() => {
    if (!selectedRoleId || isCreatingRole) {
      return [];
    }
    return entries.filter((e) =>
      e.frontmatter.roleIds?.includes(selectedRoleId),
    );
  }, [entries, selectedRoleId, isCreatingRole]);

  const roleById = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);

  // Field IDs for a11y
  const profileFullNameId = useId();
  const profileEmailId = useId();
  const profilePhoneId = useId();
  const profileLocationId = useId();
  const profileNoteId = useId();

  const roleSlugId = useId();
  const roleCompanyId = useId();
  const roleTitleId = useId();
  const roleStartId = useId();
  const roleEndId = useId();
  const roleDateNoteId = useId();
  const roleLocationId = useId();
  const roleContextId = useId();
  const roleNoteId = useId();

  const entrySlugId = useId();
  const entryTitleId = useId();
  const entryKindId = useId();
  const entryDateFuzzyId = useId();
  const entryUrlId = useId();
  const rawTextareaId = useId();

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center bg-slate-100 p-6">
        <div className="rounded-lg border border-slate-200 bg-white px-6 py-4 text-sm text-slate-600 shadow-xs">
          Loading career vault...
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex flex-1 items-center justify-center bg-slate-100 p-6">
        <div className="max-w-lg rounded-lg border border-red-200 bg-red-50 px-6 py-4 text-sm text-red-800">
          <p className="font-semibold">Unable to load career vault</p>
          <p className="mt-1 text-xs text-red-700">{loadError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-100 text-slate-900">
      {/* Sub-navigation bar */}
      <div className="shrink-0 border-b border-slate-200 bg-white px-4 py-2">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1" role="tablist">
            {(
              [
                {
                  id: "profile" as const,
                  label: "Profile",
                  count: profile ? 1 : 0,
                },
                { id: "roles" as const, label: "Roles", count: roles.length },
                {
                  id: "entries" as const,
                  label: "Entries",
                  count: entries.length,
                },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => switchTab(tab.id)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "bg-slate-100 text-slate-900 ring-1 ring-slate-200"
                      : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="rounded-full bg-slate-200/70 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700">
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-xs">
            {dirty && (
              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-medium text-amber-800 ring-1 ring-amber-200">
                Unsaved changes
              </span>
            )}
            {saveNotice && (
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700 ring-1 ring-emerald-200">
                {saveNotice}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Malformed files warnings banner */}
      {warnings.length > 0 && (
        <div className="shrink-0 border-b border-amber-200 bg-amber-50 px-4 py-2.5">
          <div className="mx-auto max-w-7xl space-y-1.5">
            <div className="text-xs font-semibold text-amber-950">
              Malformed vault files ({warnings.length}) — repair in Raw Source
              mode:
            </div>
            <ul className="space-y-1">
              {warnings.map((w) => (
                <li
                  key={w.path}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-white/80 px-3 py-1.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-mono font-semibold text-amber-950">
                      {w.path}
                    </span>
                    <span className="ml-2 text-amber-800">{w.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openRawFile(w.path)}
                    className="shrink-0 cursor-pointer rounded-md border border-amber-300 bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-950 hover:bg-amber-200"
                  >
                    Fix in Raw Editor
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Main content area */}
      <div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col p-4">
        {saveError && (
          <div className="mb-3 shrink-0 rounded-md border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700">
            {saveError}
          </div>
        )}

        {/* Raw Source Editor Mode */}
        {rawPath ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-medium text-slate-700 ring-1 ring-slate-200">
                  {rawPath}
                </span>
                <span className="text-xs text-slate-500">Raw Source Mode</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={exitRawMode}
                  className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Structured Editor
                </button>
                <button
                  type="button"
                  disabled={saving || rawLoading}
                  onClick={() => void handleSaveRaw()}
                  className="cursor-pointer rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save Raw File"}
                </button>
              </div>
            </div>

            {rawError && (
              <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">
                {rawError}
              </div>
            )}

            {rawValidation && (
              <div
                className={`border-b px-4 py-2 text-xs ${
                  rawValidation.valid
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-amber-200 bg-amber-50 text-amber-900"
                }`}
              >
                {rawValidation.valid
                  ? "File saved and passes schema validation."
                  : `Saved to disk, but validation still reports: ${rawValidation.warning?.message ?? "Invalid format"}`}
              </div>
            )}

            <div className="flex min-h-0 flex-1 flex-col p-4">
              <label htmlFor={rawTextareaId} className="sr-only">
                Raw file contents for {rawPath}
              </label>
              {rawLoading ? (
                <p className="text-sm text-slate-500">Loading raw file...</p>
              ) : (
                <textarea
                  id={rawTextareaId}
                  value={rawContent}
                  onChange={(e) => {
                    setRawContent(e.target.value);
                    setDirty(true);
                    setSaveNotice(null);
                  }}
                  spellCheck={false}
                  className="min-h-0 flex-1 resize-none rounded-md border border-slate-300 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
                />
              )}
            </div>
          </div>
        ) : activeTab === "profile" ? (
          /* PROFILE VIEW */
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
              <div>
                <h1 className="text-sm font-semibold text-slate-900">
                  Career Profile
                </h1>
                <p className="text-xs text-slate-500">
                  {profile
                    ? "career/profile.yaml"
                    : "No profile.yaml yet — fill out the form below to create it."}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {profile && (
                  <button
                    type="button"
                    onClick={() => openRawFile("career/profile.yaml")}
                    className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Raw Source
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveProfile()}
                  className="cursor-pointer rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save Profile"}
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-6 overflow-y-auto p-5">
              {/* Contact & Basics */}
              <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor={profileFullNameId}
                    className="block text-xs font-medium text-slate-700"
                  >
                    Full Name *
                  </label>
                  <input
                    id={profileFullNameId}
                    type="text"
                    value={profileDraft.fullName}
                    onChange={(e) => {
                      setProfileDraft((p) => ({
                        ...p,
                        fullName: e.target.value,
                      }));
                      setDirty(true);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor={profileEmailId}
                    className="block text-xs font-medium text-slate-700"
                  >
                    Email *
                  </label>
                  <input
                    id={profileEmailId}
                    type="email"
                    value={profileDraft.email}
                    onChange={(e) => {
                      setProfileDraft((p) => ({ ...p, email: e.target.value }));
                      setDirty(true);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor={profilePhoneId}
                    className="block text-xs font-medium text-slate-700"
                  >
                    Phone
                  </label>
                  <input
                    id={profilePhoneId}
                    type="text"
                    value={profileDraft.phone}
                    onChange={(e) => {
                      setProfileDraft((p) => ({ ...p, phone: e.target.value }));
                      setDirty(true);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor={profileLocationId}
                    className="block text-xs font-medium text-slate-700"
                  >
                    Location
                  </label>
                  <input
                    id={profileLocationId}
                    type="text"
                    value={profileDraft.location}
                    onChange={(e) => {
                      setProfileDraft((p) => ({
                        ...p,
                        location: e.target.value,
                      }));
                      setDirty(true);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor={profileNoteId}
                    className="block text-xs font-medium text-slate-700"
                  >
                    Private Note
                  </label>
                  <textarea
                    id={profileNoteId}
                    rows={2}
                    value={profileDraft.note}
                    onChange={(e) => {
                      setProfileDraft((p) => ({ ...p, note: e.target.value }));
                      setDirty(true);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </section>

              {/* Links */}
              <section className="space-y-2.5 border-t border-slate-100 pt-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold tracking-wide text-slate-600 uppercase">
                    Links
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileDraft((p) => ({
                        ...p,
                        links: [
                          ...p.links,
                          { _key: nextKey("link"), label: "", url: "" },
                        ],
                      }));
                      setDirty(true);
                    }}
                    className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    + Add Link
                  </button>
                </div>
                {profileDraft.links.length === 0 ? (
                  <p className="text-xs text-slate-400">No links added yet.</p>
                ) : (
                  <div className="space-y-2">
                    {profileDraft.links.map((link) => (
                      <div
                        key={link._key}
                        className="grid grid-cols-1 gap-2 rounded-md border border-slate-200 bg-slate-50/70 p-2.5 sm:grid-cols-[1fr_2fr_auto]"
                      >
                        <input
                          type="text"
                          aria-label="Link label"
                          placeholder="Label (e.g. GitHub)"
                          value={link.label}
                          onChange={(e) => {
                            const val = e.target.value;
                            setProfileDraft((p) => ({
                              ...p,
                              links: p.links.map((l) =>
                                l._key === link._key ? { ...l, label: val } : l,
                              ),
                            }));
                            setDirty(true);
                          }}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                        />
                        <input
                          type="url"
                          aria-label="Link URL"
                          placeholder="https://..."
                          value={link.url}
                          onChange={(e) => {
                            const val = e.target.value;
                            setProfileDraft((p) => ({
                              ...p,
                              links: p.links.map((l) =>
                                l._key === link._key ? { ...l, url: val } : l,
                              ),
                            }));
                            setDirty(true);
                          }}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setProfileDraft((p) => ({
                              ...p,
                              links: p.links.filter(
                                (l) => l._key !== link._key,
                              ),
                            }));
                            setDirty(true);
                          }}
                          className="cursor-pointer rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-red-600 hover:bg-red-50"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Skills */}
              <section className="space-y-2.5 border-t border-slate-100 pt-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold tracking-wide text-slate-600 uppercase">
                    Skill Groups
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileDraft((p) => ({
                        ...p,
                        skills: [
                          ...p.skills,
                          { _key: nextKey("skill"), category: "", items: [] },
                        ],
                      }));
                      setDirty(true);
                    }}
                    className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    + Add Skill Group
                  </button>
                </div>
                {profileDraft.skills.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No skill groups added yet.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {profileDraft.skills.map((group) => (
                      <div
                        key={group._key}
                        className="space-y-2 rounded-md border border-slate-200 bg-slate-50/70 p-3"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            aria-label="Skill category"
                            placeholder="Category (e.g. Languages, Infrastructure)"
                            value={group.category}
                            onChange={(e) => {
                              const val = e.target.value;
                              setProfileDraft((p) => ({
                                ...p,
                                skills: p.skills.map((g) =>
                                  g._key === group._key
                                    ? { ...g, category: val }
                                    : g,
                                ),
                              }));
                              setDirty(true);
                            }}
                            className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setProfileDraft((p) => ({
                                ...p,
                                skills: p.skills.filter(
                                  (g) => g._key !== group._key,
                                ),
                              }));
                              setDirty(true);
                            }}
                            className="cursor-pointer rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50"
                          >
                            Remove
                          </button>
                        </div>
                        <TagListInput
                          values={group.items}
                          placeholder="Add skill and press Enter..."
                          onChange={(items) => {
                            setProfileDraft((p) => ({
                              ...p,
                              skills: p.skills.map((g) =>
                                g._key === group._key ? { ...g, items } : g,
                              ),
                            }));
                            setDirty(true);
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Education */}
              <section className="space-y-2.5 border-t border-slate-100 pt-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold tracking-wide text-slate-600 uppercase">
                    Education
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileDraft((p) => ({
                        ...p,
                        education: [
                          ...p.education,
                          {
                            _key: nextKey("edu"),
                            degree: "",
                            institution: "",
                            dateRange: "",
                            details: "",
                          },
                        ],
                      }));
                      setDirty(true);
                    }}
                    className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    + Add Education
                  </button>
                </div>
                {profileDraft.education.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No education entries added yet.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {profileDraft.education.map((edu) => (
                      <div
                        key={edu._key}
                        className="space-y-2 rounded-md border border-slate-200 bg-slate-50/70 p-3"
                      >
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            aria-label="Degree"
                            placeholder="Degree (e.g. B.S. Computer Science)"
                            value={edu.degree}
                            onChange={(e) => {
                              const val = e.target.value;
                              setProfileDraft((p) => ({
                                ...p,
                                education: p.education.map((item) =>
                                  item._key === edu._key
                                    ? { ...item, degree: val }
                                    : item,
                                ),
                              }));
                              setDirty(true);
                            }}
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                          />
                          <input
                            type="text"
                            aria-label="Institution"
                            placeholder="Institution"
                            value={edu.institution}
                            onChange={(e) => {
                              const val = e.target.value;
                              setProfileDraft((p) => ({
                                ...p,
                                education: p.education.map((item) =>
                                  item._key === edu._key
                                    ? { ...item, institution: val }
                                    : item,
                                ),
                              }));
                              setDirty(true);
                            }}
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                          />
                          <input
                            type="text"
                            aria-label="Date range"
                            placeholder="Date range (e.g. 2012 – 2016)"
                            value={edu.dateRange}
                            onChange={(e) => {
                              const val = e.target.value;
                              setProfileDraft((p) => ({
                                ...p,
                                education: p.education.map((item) =>
                                  item._key === edu._key
                                    ? { ...item, dateRange: val }
                                    : item,
                                ),
                              }));
                              setDirty(true);
                            }}
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                          />
                          <input
                            type="text"
                            aria-label="Details"
                            placeholder="Details / Honors (optional)"
                            value={edu.details}
                            onChange={(e) => {
                              const val = e.target.value;
                              setProfileDraft((p) => ({
                                ...p,
                                education: p.education.map((item) =>
                                  item._key === edu._key
                                    ? { ...item, details: val }
                                    : item,
                                ),
                              }));
                              setDirty(true);
                            }}
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                          />
                        </div>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              setProfileDraft((p) => ({
                                ...p,
                                education: p.education.filter(
                                  (item) => item._key !== edu._key,
                                ),
                              }));
                              setDirty(true);
                            }}
                            className="cursor-pointer rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-red-600 hover:bg-red-50"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Certifications */}
              <section className="space-y-2.5 border-t border-slate-100 pt-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold tracking-wide text-slate-600 uppercase">
                    Certifications
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileDraft((p) => ({
                        ...p,
                        certifications: [
                          ...p.certifications,
                          {
                            _key: nextKey("cert"),
                            name: "",
                            issuer: "",
                            date: "",
                            note: "",
                          },
                        ],
                      }));
                      setDirty(true);
                    }}
                    className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    + Add Certification
                  </button>
                </div>
                {profileDraft.certifications.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No certifications added yet.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {profileDraft.certifications.map((cert) => (
                      <div
                        key={cert._key}
                        className="space-y-2 rounded-md border border-slate-200 bg-slate-50/70 p-3"
                      >
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            aria-label="Certification name"
                            placeholder="Certification name"
                            value={cert.name}
                            onChange={(e) => {
                              const val = e.target.value;
                              setProfileDraft((p) => ({
                                ...p,
                                certifications: p.certifications.map((item) =>
                                  item._key === cert._key
                                    ? { ...item, name: val }
                                    : item,
                                ),
                              }));
                              setDirty(true);
                            }}
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                          />
                          <input
                            type="text"
                            aria-label="Issuer"
                            placeholder="Issuer (optional)"
                            value={cert.issuer}
                            onChange={(e) => {
                              const val = e.target.value;
                              setProfileDraft((p) => ({
                                ...p,
                                certifications: p.certifications.map((item) =>
                                  item._key === cert._key
                                    ? { ...item, issuer: val }
                                    : item,
                                ),
                              }));
                              setDirty(true);
                            }}
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                          />
                          <input
                            type="text"
                            aria-label="Date"
                            placeholder="Date (optional)"
                            value={cert.date}
                            onChange={(e) => {
                              const val = e.target.value;
                              setProfileDraft((p) => ({
                                ...p,
                                certifications: p.certifications.map((item) =>
                                  item._key === cert._key
                                    ? { ...item, date: val }
                                    : item,
                                ),
                              }));
                              setDirty(true);
                            }}
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                          />
                          <input
                            type="text"
                            aria-label="Note"
                            placeholder="Note (optional)"
                            value={cert.note}
                            onChange={(e) => {
                              const val = e.target.value;
                              setProfileDraft((p) => ({
                                ...p,
                                certifications: p.certifications.map((item) =>
                                  item._key === cert._key
                                    ? { ...item, note: val }
                                    : item,
                                ),
                              }));
                              setDirty(true);
                            }}
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                          />
                        </div>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              setProfileDraft((p) => ({
                                ...p,
                                certifications: p.certifications.filter(
                                  (item) => item._key !== cert._key,
                                ),
                              }));
                              setDirty(true);
                            }}
                            className="cursor-pointer rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-red-600 hover:bg-red-50"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        ) : activeTab === "roles" ? (
          /* ROLES VIEW */
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[320px_1fr]">
            {/* Left list */}
            <aside className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs">
              <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5">
                <h2 className="text-xs font-semibold tracking-wide text-slate-600 uppercase">
                  Roles ({roles.length})
                </h2>
                <button
                  type="button"
                  onClick={startNewRole}
                  className="cursor-pointer rounded-md bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800"
                >
                  + New Role
                </button>
              </div>
              <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
                {roles.length === 0 ? (
                  <p className="p-4 text-xs text-slate-500">
                    No roles yet. Click &ldquo;+ New Role&rdquo; to add one.
                  </p>
                ) : (
                  roles.map((role) => {
                    const selected =
                      !isCreatingRole && selectedRoleId === role.id;
                    return (
                      <button
                        key={role.id}
                        type="button"
                        onClick={() => selectRole(role)}
                        className={`block w-full cursor-pointer px-3.5 py-3 text-left transition-colors ${
                          selected
                            ? "bg-blue-50/70 ring-1 ring-inset ring-blue-200"
                            : "hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold text-slate-900">
                              {role.frontmatter.title}
                            </div>
                            <div className="truncate text-xs text-slate-600">
                              {role.frontmatter.company}
                            </div>
                          </div>
                          <span
                            title={`${role.linkedEntryCount} linked entries`}
                            className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600 ring-1 ring-slate-200"
                          >
                            {role.linkedEntryCount}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500">
                          {formatDateRange(
                            role.frontmatter.startDate,
                            role.frontmatter.endDate,
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Right editor */}
            <section className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs">
              {!isCreatingRole && !selectedRoleId ? (
                <div className="flex flex-1 items-center justify-center p-8 text-sm text-slate-500">
                  Select a role or click &ldquo;+ New Role&rdquo; to begin.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
                    <div className="flex items-center gap-2">
                      <h1 className="text-sm font-semibold text-slate-900">
                        {isCreatingRole ? "New Role" : "Edit Role"}
                      </h1>
                      {!isCreatingRole && selectedRoleId && (
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600 ring-1 ring-slate-200">
                          career/roles/{selectedRoleId}.md
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!isCreatingRole && selectedRoleId && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              openRawFile(`career/roles/${selectedRoleId}.md`)
                            }
                            className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Raw Source
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                `/intake/interviewer?refine=${encodeURIComponent(`role:${selectedRoleId}`)}`,
                              )
                            }
                            className="cursor-pointer rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-100"
                          >
                            Refine with Interviewer
                          </button>
                          <button
                            type="button"
                            onClick={() => void openDeleteRoleDialog()}
                            className="cursor-pointer rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                          >
                            Delete
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveRole()}
                        className="cursor-pointer rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {saving ? "Saving..." : "Save"}
                      </button>
                    </div>
                  </div>

                  <div className="flex-1 space-y-4 overflow-y-auto p-5">
                    {isCreatingRole && (
                      <div>
                        <label
                          htmlFor={roleSlugId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Slug (filename) *
                        </label>
                        <div className="mt-1 flex items-center gap-1.5">
                          <span className="font-mono text-xs text-slate-400">
                            career/roles/
                          </span>
                          <input
                            id={roleSlugId}
                            type="text"
                            value={roleDraft.id}
                            placeholder="2023-acme-corp"
                            onChange={(e) => {
                              setRoleSlugManual(true);
                              setRoleDraft((r) => ({
                                ...r,
                                id: e.target.value,
                              }));
                              setDirty(true);
                            }}
                            className="flex-1 rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                          />
                          <span className="font-mono text-xs text-slate-400">
                            .md
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor={roleCompanyId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Company *
                        </label>
                        <input
                          id={roleCompanyId}
                          type="text"
                          value={roleDraft.company}
                          onChange={(e) => {
                            const company = e.target.value;
                            setRoleDraft((r) => ({
                              ...r,
                              company,
                              ...(isCreatingRole && !roleSlugManual
                                ? { id: suggestRoleSlug(r.startDate, company) }
                                : {}),
                            }));
                            setDirty(true);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={roleTitleId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Title *
                        </label>
                        <input
                          id={roleTitleId}
                          type="text"
                          value={roleDraft.title}
                          onChange={(e) => {
                            setRoleDraft((r) => ({
                              ...r,
                              title: e.target.value,
                            }));
                            setDirty(true);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={roleStartId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Start Date (YYYY or YYYY-MM) *
                        </label>
                        <input
                          id={roleStartId}
                          type="text"
                          placeholder="2023-01"
                          value={roleDraft.startDate}
                          onChange={(e) => {
                            const startDate = e.target.value;
                            setRoleDraft((r) => ({
                              ...r,
                              startDate,
                              ...(isCreatingRole && !roleSlugManual
                                ? { id: suggestRoleSlug(startDate, r.company) }
                                : {}),
                            }));
                            setDirty(true);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={roleEndId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          End Date (blank = Present)
                        </label>
                        <input
                          id={roleEndId}
                          type="text"
                          placeholder="2025-06"
                          value={roleDraft.endDate}
                          onChange={(e) => {
                            setRoleDraft((r) => ({
                              ...r,
                              endDate: e.target.value,
                            }));
                            setDirty(true);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={roleDateNoteId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Date Note
                        </label>
                        <input
                          id={roleDateNoteId}
                          type="text"
                          placeholder="e.g. Acquired by ExampleCorp in 2024"
                          value={roleDraft.dateNote}
                          onChange={(e) => {
                            setRoleDraft((r) => ({
                              ...r,
                              dateNote: e.target.value,
                            }));
                            setDirty(true);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={roleLocationId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Location
                        </label>
                        <input
                          id={roleLocationId}
                          type="text"
                          placeholder="Remote / San Francisco, CA"
                          value={roleDraft.location}
                          onChange={(e) => {
                            setRoleDraft((r) => ({
                              ...r,
                              location: e.target.value,
                            }));
                            setDirty(true);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label
                          htmlFor={roleContextId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Company Context
                        </label>
                        <input
                          id={roleContextId}
                          type="text"
                          placeholder="Series B fintech, 120 engineers..."
                          value={roleDraft.companyContext}
                          onChange={(e) => {
                            setRoleDraft((r) => ({
                              ...r,
                              companyContext: e.target.value,
                            }));
                            setDirty(true);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label
                          htmlFor={roleNoteId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Private Note
                        </label>
                        <input
                          id={roleNoteId}
                          type="text"
                          value={roleDraft.note}
                          onChange={(e) => {
                            setRoleDraft((r) => ({
                              ...r,
                              note: e.target.value,
                            }));
                            setDirty(true);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <TagListInput
                        label="Skills"
                        values={roleDraft.skills}
                        placeholder="Add skill..."
                        onChange={(skills) => {
                          setRoleDraft((r) => ({ ...r, skills }));
                          setDirty(true);
                        }}
                      />
                      <TagListInput
                        label="Tags"
                        values={roleDraft.tags}
                        placeholder="Add tag..."
                        onChange={(tags) => {
                          setRoleDraft((r) => ({ ...r, tags }));
                          setDirty(true);
                        }}
                      />
                    </div>

                    <MarkdownEditor
                      label="Role Overview & Notes (Markdown)"
                      value={roleDraft.body}
                      onChange={(body) => {
                        setRoleDraft((r) => ({ ...r, body }));
                        setDirty(true);
                      }}
                    />

                    {/* Linked entries footer */}
                    {!isCreatingRole && selectedRoleId && (
                      <div className="border-t border-slate-100 pt-4">
                        <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                          Linked Entries ({linkedEntriesForSelectedRole.length})
                        </h3>
                        {linkedEntriesForSelectedRole.length === 0 ? (
                          <p className="mt-1.5 text-xs text-slate-400">
                            No entries reference this role yet.
                          </p>
                        ) : (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {linkedEntriesForSelectedRole.map((entry) => (
                              <button
                                key={entry.id}
                                type="button"
                                onClick={() => jumpToEntry(entry.id)}
                                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800"
                              >
                                <span>{entry.frontmatter.title}</span>
                                {entry.frontmatter.needsRefinement && (
                                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        ) : (
          /* ENTRIES VIEW */
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[340px_1fr]">
            {/* Left list + filters */}
            <aside className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs">
              <div className="space-y-2.5 border-b border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold tracking-wide text-slate-600 uppercase">
                    Entries ({filteredEntries.length}/{entries.length})
                  </h2>
                  <button
                    type="button"
                    onClick={startNewEntry}
                    className="cursor-pointer rounded-md bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    + New Entry
                  </button>
                </div>

                <input
                  type="search"
                  aria-label="Search entries"
                  value={entrySearch}
                  onChange={(e) => setEntrySearch(e.target.value)}
                  placeholder="Search title, body, tags..."
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs shadow-2xs focus:border-blue-500 focus:outline-none"
                />

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={onlyNeedsRefinement}
                    onClick={() => setOnlyNeedsRefinement((v) => !v)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                      onlyNeedsRefinement
                        ? "border-amber-300 bg-amber-100 text-amber-950"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <span>Needs Refinement</span>
                    <span className="rounded-full bg-white/80 px-1.5 py-0.25 font-mono text-[11px]">
                      {needsRefinementCount}
                    </span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    aria-label="Filter by kind"
                    value={kindFilter}
                    onChange={(e) =>
                      setKindFilter(e.target.value as EntryKind | "")
                    }
                    className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
                  >
                    <option value="">All kinds</option>
                    {ENTRY_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {kind}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Filter by role"
                    value={roleFilter}
                    onChange={(e) => setRoleFilter(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
                  >
                    <option value="">All roles</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.frontmatter.company} — {r.frontmatter.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
                {filteredEntries.length === 0 ? (
                  <p className="p-4 text-xs text-slate-500">
                    No matching entries.
                  </p>
                ) : (
                  filteredEntries.map((entry) => {
                    const selected =
                      !isCreatingEntry && selectedEntryId === entry.id;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => selectEntry(entry)}
                        className={`block w-full cursor-pointer px-3.5 py-3 text-left transition-colors ${
                          selected
                            ? "bg-blue-50/70 ring-1 ring-inset ring-blue-200"
                            : "hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 text-sm font-semibold text-slate-900">
                            {entry.frontmatter.title}
                          </div>
                          {entry.frontmatter.needsRefinement && (
                            <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900 ring-1 ring-amber-300">
                              Refine
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                          {entry.frontmatter.kind && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                              {entry.frontmatter.kind}
                            </span>
                          )}
                          {(entry.frontmatter.roleIds ?? []).map((rid) => {
                            const role = roleById.get(rid);
                            return (
                              <span key={rid} className="truncate">
                                {role ? role.frontmatter.company : rid}
                              </span>
                            );
                          })}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Right editor */}
            <section className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs">
              {!isCreatingEntry && !selectedEntryId ? (
                <div className="flex flex-1 items-center justify-center p-8 text-sm text-slate-500">
                  Select an entry or click &ldquo;+ New Entry&rdquo; to begin.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
                    <div className="flex items-center gap-2">
                      <h1 className="text-sm font-semibold text-slate-900">
                        {isCreatingEntry ? "New Entry" : "Edit Entry"}
                      </h1>
                      {!isCreatingEntry && selectedEntryId && (
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600 ring-1 ring-slate-200">
                          career/entries/{selectedEntryId}.md
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!isCreatingEntry && selectedEntryId && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              openRawFile(
                                `career/entries/${selectedEntryId}.md`,
                              )
                            }
                            className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Raw Source
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                `/intake/interviewer?refine=${encodeURIComponent(`entry:${selectedEntryId}`)}`,
                              )
                            }
                            className="cursor-pointer rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-100"
                          >
                            Refine with Interviewer
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteEntry()}
                            className="cursor-pointer rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                          >
                            Delete
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveEntry()}
                        className="cursor-pointer rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {saving ? "Saving..." : "Save"}
                      </button>
                    </div>
                  </div>

                  <div className="flex-1 space-y-4 overflow-y-auto p-5">
                    {isCreatingEntry && (
                      <div>
                        <label
                          htmlFor={entrySlugId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Slug (filename) *
                        </label>
                        <div className="mt-1 flex items-center gap-1.5">
                          <span className="font-mono text-xs text-slate-400">
                            career/entries/
                          </span>
                          <input
                            id={entrySlugId}
                            type="text"
                            value={entryDraft.id}
                            placeholder="led-payments-migration"
                            onChange={(e) => {
                              setEntrySlugManual(true);
                              setEntryDraft((prev) => ({
                                ...prev,
                                id: e.target.value,
                              }));
                              setDirty(true);
                            }}
                            className="flex-1 rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                          />
                          <span className="font-mono text-xs text-slate-400">
                            .md
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="sm:col-span-2">
                        <label
                          htmlFor={entryTitleId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Title *
                        </label>
                        <input
                          id={entryTitleId}
                          type="text"
                          value={entryDraft.title}
                          onChange={(e) => {
                            const title = e.target.value;
                            setEntryDraft((prev) => ({
                              ...prev,
                              title,
                              ...(isCreatingEntry && !entrySlugManual
                                ? { id: suggestEntrySlug(title) }
                                : {}),
                            }));
                            setDirty(true);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={entryKindId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Kind
                        </label>
                        <select
                          id={entryKindId}
                          value={entryDraft.kind}
                          onChange={(e) => {
                            setEntryDraft((prev) => ({
                              ...prev,
                              kind: e.target.value as EntryKind | "",
                            }));
                            setDirty(true);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                        >
                          <option value="">Unspecified</option>
                          {ENTRY_KINDS.map((kind) => (
                            <option key={kind} value={kind}>
                              {kind}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-end">
                        <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700">
                          <input
                            type="checkbox"
                            checked={entryDraft.needsRefinement}
                            onChange={(e) => {
                              setEntryDraft((prev) => ({
                                ...prev,
                                needsRefinement: e.target.checked,
                              }));
                              setDirty(true);
                            }}
                            className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                          />
                          <span>
                            Needs refinement (incomplete / missing metrics)
                          </span>
                        </label>
                      </div>

                      <div>
                        <label
                          htmlFor={entryDateFuzzyId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Approximate Date
                        </label>
                        <input
                          id={entryDateFuzzyId}
                          type="text"
                          placeholder="e.g. Q3 2023, Late 2022"
                          value={entryDraft.dateFuzzy}
                          onChange={(e) => {
                            setEntryDraft((prev) => ({
                              ...prev,
                              dateFuzzy: e.target.value,
                            }));
                            setDirty(true);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={entryUrlId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Reference URL
                        </label>
                        <input
                          id={entryUrlId}
                          type="url"
                          placeholder="https://..."
                          value={entryDraft.url}
                          onChange={(e) => {
                            setEntryDraft((prev) => ({
                              ...prev,
                              url: e.target.value,
                            }));
                            setDirty(true);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm shadow-2xs focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Linked roles picker */}
                    <fieldset className="space-y-1.5">
                      <legend className="text-xs font-medium text-slate-700">
                        Linked Roles
                      </legend>
                      {roles.length === 0 ? (
                        <p className="text-xs text-slate-400">
                          No roles exist in the vault yet.
                        </p>
                      ) : (
                        <div className="grid max-h-36 grid-cols-1 gap-1.5 overflow-y-auto rounded-md border border-slate-200 bg-slate-50/70 p-2.5 sm:grid-cols-2">
                          {roles.map((role) => {
                            const checked = entryDraft.roleIds.includes(
                              role.id,
                            );
                            return (
                              <label
                                key={role.id}
                                className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs text-slate-700 hover:bg-white"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const nextChecked = e.target.checked;
                                    setEntryDraft((prev) => ({
                                      ...prev,
                                      roleIds: nextChecked
                                        ? [...prev.roleIds, role.id]
                                        : prev.roleIds.filter(
                                            (id) => id !== role.id,
                                          ),
                                    }));
                                    setDirty(true);
                                  }}
                                  className="h-3.5 w-3.5 rounded border-slate-300"
                                />
                                <span className="truncate">
                                  {role.frontmatter.company} —{" "}
                                  {role.frontmatter.title}{" "}
                                  <span className="font-mono text-[11px] text-slate-400">
                                    ({role.id})
                                  </span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </fieldset>

                    <TagListInput
                      label="Tags"
                      values={entryDraft.tags}
                      placeholder="Add tag..."
                      onChange={(tags) => {
                        setEntryDraft((prev) => ({ ...prev, tags }));
                        setDirty(true);
                      }}
                    />

                    <MarkdownEditor
                      label="Story & Details (Markdown)"
                      value={entryDraft.body}
                      onChange={(body) => {
                        setEntryDraft((prev) => ({ ...prev, body }));
                        setDirty(true);
                      }}
                    />
                  </div>
                </>
              )}
            </section>
          </div>
        )}
      </div>

      {/* Delete Role Dialog */}
      {deleteRoleDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Delete role confirmation"
        >
          <div className="w-full max-w-md space-y-4 rounded-lg border border-slate-200 bg-white p-5 shadow-xl">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Delete Role?
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                This will permanently remove{" "}
                <code className="font-mono">
                  career/roles/{deleteRoleDialog.role.id}.md
                </code>{" "}
                ({deleteRoleDialog.role.frontmatter.title} at{" "}
                {deleteRoleDialog.role.frontmatter.company}).
              </p>
            </div>

            {deleteRoleDialog.referencingEntries.length > 0 && (
              <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3">
                <p className="text-xs font-medium text-amber-950">
                  Referenced by {deleteRoleDialog.referencingEntries.length}{" "}
                  {deleteRoleDialog.referencingEntries.length === 1
                    ? "entry"
                    : "entries"}
                  :
                </p>
                <ul className="max-h-32 space-y-1 overflow-y-auto text-xs text-amber-900">
                  {deleteRoleDialog.referencingEntries.map((entry) => (
                    <li key={entry.id} className="truncate">
                      • {entry.frontmatter.title}{" "}
                      <span className="font-mono text-[11px] opacity-75">
                        ({entry.id})
                      </span>
                    </li>
                  ))}
                </ul>
                <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs font-medium text-amber-950">
                  <input
                    type="checkbox"
                    checked={deleteRoleDialog.cleanReferences}
                    onChange={(e) =>
                      setDeleteRoleDialog((prev) =>
                        prev
                          ? { ...prev, cleanReferences: e.target.checked }
                          : null,
                      )
                    }
                    className="h-4 w-4 rounded border-amber-400"
                  />
                  <span>
                    Remove this role link from{" "}
                    {deleteRoleDialog.referencingEntries.length} referencing{" "}
                    {deleteRoleDialog.referencingEntries.length === 1
                      ? "entry"
                      : "entries"}
                  </span>
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deleteRoleDialog.deleting}
                onClick={() => setDeleteRoleDialog(null)}
                className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteRoleDialog.deleting}
                onClick={() => void confirmDeleteRole()}
                className="cursor-pointer rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deleteRoleDialog.deleting ? "Deleting..." : "Delete Role"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
