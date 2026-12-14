import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { listTemplates } from "../../core/templates";
import type { StarterRulesetPreset } from "../../core/vault/presets";
import type { VaultWarning } from "../../core/vault/repository";
import { BUILTIN_FIDELITY_CHECKS } from "../../shared/fidelity-checks";
import {
  BUILT_IN_SECTION_KEYS,
  type DecisionPolarity,
  type FidelityRuleOverride,
  type RuleScope,
  type Ruleset,
  type RulesetInput,
  type RulesetRecord,
} from "../../shared/schemas";
import { ensureUniqueSlug, slugify } from "../../shared/slug";
import {
  createRuleset,
  deleteRuleset,
  fetchRawRuleset,
  fetchRulesetPresets,
  fetchRulesets,
  saveRawRuleset,
  updateRuleset,
} from "../lib/api";
import { useRoute } from "../lib/router";

export interface RulesetsPageProps {
  onVaultChanged: () => void;
}

const SECTION_LABELS: Record<string, string> = {
  summary: "Summary",
  skills: "Skills",
  experience: "Experience",
  earlierCareer: "Earlier Career",
  projects: "Projects",
  education: "Education",
  certifications: "Certifications",
};

function formatSectionLabel(key: string): string {
  if (key in SECTION_LABELS) {
    return SECTION_LABELS[key] ?? key;
  }
  if (key.startsWith("custom:")) {
    return `Custom: ${key.slice("custom:".length)}`;
  }
  return key;
}

interface FidelityOverrideDraft {
  enabled: boolean;
  autoReviseThreshold: string;
  passThreshold: string;
}

interface FuzzyRuleDraft {
  _key: string;
  id: string;
  idManual: boolean;
  description: string;
  criterion: string;
  polarity: DecisionPolarity;
  scope: RuleScope;
  trueDescription: string;
  falseDescription: string;
  autoReviseThreshold: string;
  passThreshold: string;
}

interface RulesetDraft {
  id: string;
  name: string;
  description: string;
  template: string;
  maxTurns: number;
  defaultSectionOrder: string[];
  directives: string;
  maxPages: string;
  requiredSections: string[];
  strictDateFidelity: boolean;
  fidelityEnabled: boolean;
  defaultAutoReviseThreshold: string;
  defaultPassThreshold: string;
  fidelityOverrides: Record<string, FidelityOverrideDraft>;
  fuzzyRules: FuzzyRuleDraft[];
}

let draftKeyCounter = 0;
function nextKey(prefix: string): string {
  draftKeyCounter += 1;
  return `${prefix}-${draftKeyCounter}`;
}

function defaultFidelityOverrides(): Record<string, FidelityOverrideDraft> {
  const result: Record<string, FidelityOverrideDraft> = {};
  for (const check of BUILTIN_FIDELITY_CHECKS) {
    result[check.id] = {
      enabled: true,
      autoReviseThreshold: "",
      passThreshold: "",
    };
  }
  return result;
}

function emptyRulesetDraft(defaultTemplate: string): RulesetDraft {
  return {
    id: "",
    name: "",
    description: "",
    template: defaultTemplate,
    maxTurns: 3,
    defaultSectionOrder: [...BUILT_IN_SECTION_KEYS],
    directives: "",
    maxPages: "2",
    requiredSections: ["summary", "experience"],
    strictDateFidelity: true,
    fidelityEnabled: true,
    defaultAutoReviseThreshold: "0.25",
    defaultPassThreshold: "0.75",
    fidelityOverrides: defaultFidelityOverrides(),
    fuzzyRules: [],
  };
}

function rulesetToDraft(id: string, data: Ruleset): RulesetDraft {
  const overrides = defaultFidelityOverrides();
  if (data.fidelityChecks.overrides) {
    for (const [checkId, ov] of Object.entries(data.fidelityChecks.overrides)) {
      overrides[checkId] = {
        enabled: ov.enabled ?? true,
        autoReviseThreshold:
          ov.autoReviseThreshold !== undefined
            ? String(ov.autoReviseThreshold)
            : "",
        passThreshold:
          ov.passThreshold !== undefined ? String(ov.passThreshold) : "",
      };
    }
  }

  return {
    id,
    name: data.name,
    description: data.description ?? "",
    template: data.template,
    maxTurns: data.maxTurns,
    defaultSectionOrder: data.defaultSectionOrder
      ? [...data.defaultSectionOrder]
      : [...BUILT_IN_SECTION_KEYS],
    directives: data.directives,
    maxPages:
      data.deterministicRules.maxPages !== undefined
        ? String(data.deterministicRules.maxPages)
        : "",
    requiredSections: [...(data.deterministicRules.requiredSections ?? [])],
    strictDateFidelity: data.deterministicRules.strictDateFidelity ?? false,
    fidelityEnabled: data.fidelityChecks.enabled,
    defaultAutoReviseThreshold: String(
      data.fidelityChecks.defaultAutoReviseThreshold,
    ),
    defaultPassThreshold: String(data.fidelityChecks.defaultPassThreshold),
    fidelityOverrides: overrides,
    fuzzyRules: (data.fuzzyRules ?? []).map((rule) => ({
      _key: nextKey("fuzzy"),
      id: rule.id,
      idManual: true,
      description: rule.description,
      criterion: rule.criterion,
      polarity: rule.polarity,
      scope: rule.scope,
      trueDescription: rule.trueDescription ?? "",
      falseDescription: rule.falseDescription ?? "",
      autoReviseThreshold: String(rule.autoReviseThreshold),
      passThreshold: String(rule.passThreshold),
    })),
  };
}

function optStr(val: string): string | undefined {
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseUnitThreshold(
  raw: string,
  label: string,
  fallback?: number,
): number {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (fallback !== undefined) {
      return fallback;
    }
    throw new Error(`${label} is required.`);
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 1) {
    throw new Error(`${label} must be a number between 0 and 1.`);
  }
  return num;
}

function parseOptionalUnitThreshold(
  raw: string,
  label: string,
): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 1) {
    throw new Error(`${label} must be a number between 0 and 1.`);
  }
  return num;
}

function draftToRulesetInput(draft: RulesetDraft): RulesetInput {
  const name = draft.name.trim();
  if (!name) {
    throw new Error("Ruleset name is required.");
  }
  const directives = draft.directives.trim();
  if (!directives) {
    throw new Error("Directives are required.");
  }

  let maxPages: number | undefined;
  const trimmedPages = draft.maxPages.trim();
  if (trimmedPages.length > 0) {
    const parsed = Number(trimmedPages);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new Error("Max pages must be a positive whole number.");
    }
    maxPages = parsed;
  }

  const defaultAutoRevise = parseUnitThreshold(
    draft.defaultAutoReviseThreshold,
    "Default auto-revise threshold",
    0.25,
  );
  const defaultPass = parseUnitThreshold(
    draft.defaultPassThreshold,
    "Default pass threshold",
    0.75,
  );
  if (defaultAutoRevise > defaultPass) {
    throw new Error(
      "Default auto-revise threshold must be <= default pass threshold.",
    );
  }

  const overrides: Record<string, FidelityRuleOverride> = {};
  for (const check of BUILTIN_FIDELITY_CHECKS) {
    const ov = draft.fidelityOverrides[check.id];
    if (!ov) {
      continue;
    }
    const autoRevise = parseOptionalUnitThreshold(
      ov.autoReviseThreshold,
      `${check.id} auto-revise threshold`,
    );
    const pass = parseOptionalUnitThreshold(
      ov.passThreshold,
      `${check.id} pass threshold`,
    );
    if (autoRevise !== undefined && pass !== undefined && autoRevise > pass) {
      throw new Error(
        `Fidelity check "${check.id}": auto-revise threshold must be <= pass threshold.`,
      );
    }
    const entry: FidelityRuleOverride = {};
    if (!ov.enabled) {
      entry.enabled = false;
    }
    if (autoRevise !== undefined) {
      entry.autoReviseThreshold = autoRevise;
    }
    if (pass !== undefined) {
      entry.passThreshold = pass;
    }
    if (Object.keys(entry).length > 0) {
      overrides[check.id] = entry;
    }
  }

  const seenRuleIds = new Set<string>();
  const fuzzyRules = draft.fuzzyRules.map((rule, index) => {
    const ruleId = rule.id.trim();
    if (!ruleId) {
      throw new Error(`Qualitative rule #${index + 1} requires an ID slug.`);
    }
    if (seenRuleIds.has(ruleId)) {
      throw new Error(`Duplicate qualitative rule ID "${ruleId}".`);
    }
    seenRuleIds.add(ruleId);

    const description = rule.description.trim();
    if (!description) {
      throw new Error(`Qualitative rule "${ruleId}" requires a description.`);
    }
    const criterion = rule.criterion.trim();
    if (!criterion) {
      throw new Error(`Qualitative rule "${ruleId}" requires a criterion.`);
    }

    const autoRevise = parseUnitThreshold(
      rule.autoReviseThreshold,
      `Rule "${ruleId}" auto-revise threshold`,
      0.25,
    );
    const pass = parseUnitThreshold(
      rule.passThreshold,
      `Rule "${ruleId}" pass threshold`,
      0.75,
    );
    if (autoRevise > pass) {
      throw new Error(
        `Rule "${ruleId}": auto-revise threshold must be <= pass threshold.`,
      );
    }

    return {
      id: ruleId,
      description,
      criterion,
      polarity: rule.polarity,
      scope: rule.scope,
      ...(optStr(rule.trueDescription)
        ? { trueDescription: optStr(rule.trueDescription) }
        : {}),
      ...(optStr(rule.falseDescription)
        ? { falseDescription: optStr(rule.falseDescription) }
        : {}),
      autoReviseThreshold: autoRevise,
      passThreshold: pass,
    };
  });

  return {
    name,
    ...(optStr(draft.description)
      ? { description: optStr(draft.description) }
      : {}),
    template: draft.template,
    maxTurns: draft.maxTurns,
    ...(draft.defaultSectionOrder.length > 0
      ? { defaultSectionOrder: draft.defaultSectionOrder }
      : {}),
    directives,
    deterministicRules: {
      ...(maxPages !== undefined ? { maxPages } : {}),
      ...(draft.requiredSections.length > 0
        ? { requiredSections: draft.requiredSections }
        : {}),
      strictDateFidelity: draft.strictDateFidelity,
    },
    fidelityChecks: {
      enabled: draft.fidelityEnabled,
      defaultAutoReviseThreshold: defaultAutoRevise,
      defaultPassThreshold: defaultPass,
      ...(Object.keys(overrides).length > 0 ? { overrides } : {}),
    },
    ...(fuzzyRules.length > 0 ? { fuzzyRules } : {}),
  };
}

function inferRulesetSlugFromPath(path: string): string | null {
  const match = /^rulesets\/([a-z0-9-]+)\.yaml$/.exec(path);
  return match?.[1] ?? null;
}

export function RulesetsPage({ onVaultChanged }: RulesetsPageProps) {
  const { searchParams, navigate } = useRoute();
  const idParam = searchParams.get("id");

  const templates = useMemo(() => listTemplates(), []);
  const defaultTemplateId = templates[0]?.id ?? "generic";

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rulesets, setRulesets] = useState<RulesetRecord[]>([]);
  const [warnings, setWarnings] = useState<VaultWarning[]>([]);
  const [presets, setPresets] = useState<StarterRulesetPreset[]>([]);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [slugManual, setSlugManual] = useState(false);
  const [draft, setDraft] = useState<RulesetDraft>(() =>
    emptyRulesetDraft(defaultTemplateId),
  );
  const [dirty, setDirty] = useState(false);

  // Raw YAML mode state
  const [rawTargetId, setRawTargetId] = useState<string | null>(null);
  const [rawPath, setRawPath] = useState<string | null>(null);
  const [rawContent, setRawContent] = useState("");
  const [rawLoading, setRawLoading] = useState(false);
  const [rawError, setRawError] = useState<string | null>(null);
  const [rawValidation, setRawValidation] = useState<{
    valid: boolean;
    error?: string;
  } | null>(null);

  // Section & fidelity UI state
  const [customSectionInput, setCustomSectionInput] = useState("");
  const [fidelityExpanded, setFidelityExpanded] = useState(false);

  // Feedback
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const presetMenuRef = useRef<HTMLDivElement | null>(null);
  const initialLoadedRef = useRef(false);

  const existingIds = useMemo(
    () => new Set(rulesets.map((r) => r.id)),
    [rulesets],
  );

  const clearFeedback = useCallback(() => {
    setSaveError(null);
    setSaveNotice(null);
  }, []);

  const confirmDiscardIfDirty = useCallback((): boolean => {
    if (!dirty) {
      return true;
    }
    return window.confirm("You have unsaved changes. Discard them?");
  }, [dirty]);

  const loadRulesetsList = useCallback(async (signal?: AbortSignal) => {
    const res = await fetchRulesets(signal);
    setRulesets(res.rulesets);
    setWarnings(res.warnings);
    return res;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);

    void (async () => {
      try {
        const [listRes, presetsRes] = await Promise.all([
          fetchRulesets(controller.signal),
          fetchRulesetPresets(controller.signal),
        ]);
        if (controller.signal.aborted) {
          return;
        }
        setRulesets(listRes.rulesets);
        setWarnings(listRes.warnings);
        setPresets(presetsRes.presets);

        if (!initialLoadedRef.current) {
          initialLoadedRef.current = true;
          const initialMatch =
            (idParam ? listRes.rulesets.find((r) => r.id === idParam) : null) ??
            listRes.rulesets[0] ??
            null;
          if (initialMatch) {
            setSelectedId(initialMatch.id);
            setIsCreating(false);
            setDraft(rulesetToDraft(initialMatch.id, initialMatch.data));
          } else {
            setSelectedId(null);
            setIsCreating(true);
            setDraft(emptyRulesetDraft(defaultTemplateId));
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setLoadError(
            err instanceof Error ? err.message : "Failed to load rulesets",
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    })();

    return () => controller.abort();
  }, [defaultTemplateId, idParam]);

  useEffect(() => {
    if (!presetMenuOpen) {
      return;
    }
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        presetMenuRef.current &&
        !presetMenuRef.current.contains(event.target as Node)
      ) {
        setPresetMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [presetMenuOpen]);

  const selectRuleset = useCallback(
    (record: RulesetRecord) => {
      if (!confirmDiscardIfDirty()) {
        return;
      }
      clearFeedback();
      setRawTargetId(null);
      setRawPath(null);
      setRawValidation(null);
      setRawError(null);
      setIsCreating(false);
      setSlugManual(false);
      setSelectedId(record.id);
      setDraft(rulesetToDraft(record.id, record.data));
      setDirty(false);
      navigate(`/rulesets?id=${encodeURIComponent(record.id)}`, {
        replace: true,
      });
    },
    [clearFeedback, confirmDiscardIfDirty, navigate],
  );

  const startNewRuleset = useCallback(() => {
    if (!confirmDiscardIfDirty()) {
      return;
    }
    clearFeedback();
    setPresetMenuOpen(false);
    setRawTargetId(null);
    setRawPath(null);
    setRawValidation(null);
    setRawError(null);
    setSelectedId(null);
    setIsCreating(true);
    setSlugManual(false);
    setDraft(emptyRulesetDraft(defaultTemplateId));
    setDirty(false);
  }, [clearFeedback, confirmDiscardIfDirty, defaultTemplateId]);

  const startFromPreset = useCallback(
    (preset: StarterRulesetPreset) => {
      if (!confirmDiscardIfDirty()) {
        return;
      }
      clearFeedback();
      setPresetMenuOpen(false);
      setRawTargetId(null);
      setRawPath(null);
      setRawValidation(null);
      setRawError(null);
      setSelectedId(null);
      setIsCreating(true);
      setSlugManual(true);
      const uniqueId = ensureUniqueSlug(preset.id, existingIds);
      setDraft(rulesetToDraft(uniqueId, preset.data));
      setDirty(true);
    },
    [clearFeedback, confirmDiscardIfDirty, existingIds],
  );

  const openRawEditor = useCallback(
    async (id: string) => {
      if (!confirmDiscardIfDirty()) {
        return;
      }
      clearFeedback();
      setRawTargetId(id);
      setRawPath(`rulesets/${id}.yaml`);
      setRawContent("");
      setRawError(null);
      setRawValidation(null);
      setRawLoading(true);
      setDirty(false);

      try {
        const res = await fetchRawRuleset(id);
        setRawPath(res.path);
        setRawContent(res.raw);
      } catch (err) {
        setRawError(
          err instanceof Error ? err.message : "Failed to load raw ruleset",
        );
      } finally {
        setRawLoading(false);
      }
    },
    [clearFeedback, confirmDiscardIfDirty],
  );

  const exitRawMode = useCallback(() => {
    if (!confirmDiscardIfDirty()) {
      return;
    }
    clearFeedback();
    const targetId = rawTargetId;
    setRawTargetId(null);
    setRawPath(null);
    setRawValidation(null);
    setRawError(null);
    setDirty(false);

    if (targetId) {
      const matched = rulesets.find((r) => r.id === targetId);
      if (matched) {
        setSelectedId(matched.id);
        setIsCreating(false);
        setDraft(rulesetToDraft(matched.id, matched.data));
      }
    }
  }, [clearFeedback, confirmDiscardIfDirty, rawTargetId, rulesets]);

  const handleSaveStructured = async () => {
    setSaving(true);
    clearFeedback();
    try {
      const payloadData = draftToRulesetInput(draft);
      if (isCreating) {
        const slug = draft.id.trim();
        if (!slug) {
          throw new Error("Ruleset slug (filename) is required.");
        }
        const saved = await createRuleset({ id: slug, data: payloadData });
        const listRes = await loadRulesetsList();
        const fresh = listRes.rulesets.find((r) => r.id === saved.id) ?? saved;
        setIsCreating(false);
        setSlugManual(false);
        setSelectedId(fresh.id);
        setDraft(rulesetToDraft(fresh.id, fresh.data));
        setDirty(false);
        setSaveNotice(`Created ruleset "${fresh.id}".`);
        navigate(`/rulesets?id=${encodeURIComponent(fresh.id)}`, {
          replace: true,
        });
        onVaultChanged();
      } else if (selectedId) {
        const saved = await updateRuleset(selectedId, payloadData);
        const listRes = await loadRulesetsList();
        const fresh =
          listRes.rulesets.find((r) => r.id === selectedId) ?? saved;
        setDraft(rulesetToDraft(fresh.id, fresh.data));
        setDirty(false);
        setSaveNotice("Ruleset saved.");
        onVaultChanged();
      }
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to save ruleset",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRaw = async () => {
    if (!rawTargetId) {
      return;
    }
    setSaving(true);
    clearFeedback();
    setRawError(null);
    try {
      const res = await saveRawRuleset(rawTargetId, rawContent);
      setRawValidation({ valid: res.valid, error: res.error });
      setDirty(false);
      await loadRulesetsList();
      if (res.valid && res.ruleset) {
        setSelectedId(res.ruleset.id);
        setIsCreating(false);
        setDraft(rulesetToDraft(res.ruleset.id, res.ruleset.data));
        setSaveNotice(`Saved and validated ${res.path}.`);
      }
      onVaultChanged();
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to save raw ruleset",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedId) {
      return;
    }
    const target = rulesets.find((r) => r.id === selectedId);
    const confirmed = window.confirm(
      `Delete ruleset "${target?.data.name ?? selectedId}"? This removes rulesets/${selectedId}.yaml.`,
    );
    if (!confirmed) {
      return;
    }
    setSaving(true);
    clearFeedback();
    try {
      await deleteRuleset(selectedId);
      const listRes = await loadRulesetsList();
      const next = listRes.rulesets[0] ?? null;
      if (next) {
        setSelectedId(next.id);
        setIsCreating(false);
        setDraft(rulesetToDraft(next.id, next.data));
        navigate(`/rulesets?id=${encodeURIComponent(next.id)}`, {
          replace: true,
        });
      } else {
        setSelectedId(null);
        setIsCreating(true);
        setDraft(emptyRulesetDraft(defaultTemplateId));
        navigate("/rulesets", { replace: true });
      }
      setDirty(false);
      setSaveNotice(`Deleted ruleset "${selectedId}".`);
      onVaultChanged();
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to delete ruleset",
      );
    } finally {
      setSaving(false);
    }
  };

  const updateDraft = useCallback(
    (updater: (prev: RulesetDraft) => RulesetDraft) => {
      setDraft(updater);
      setDirty(true);
      setSaveNotice(null);
    },
    [],
  );

  // Section order helpers
  const toggleSectionInOrder = (key: string) => {
    updateDraft((prev) => {
      const exists = prev.defaultSectionOrder.includes(key);
      return {
        ...prev,
        defaultSectionOrder: exists
          ? prev.defaultSectionOrder.filter((k) => k !== key)
          : [...prev.defaultSectionOrder, key],
      };
    });
  };

  const moveSectionOrder = (index: number, delta: -1 | 1) => {
    updateDraft((prev) => {
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= prev.defaultSectionOrder.length) {
        return prev;
      }
      const next = [...prev.defaultSectionOrder];
      const current = next[index];
      const target = next[nextIndex];
      if (!current || !target) {
        return prev;
      }
      next[index] = target;
      next[nextIndex] = current;
      return { ...prev, defaultSectionOrder: next };
    });
  };

  const addCustomSectionKey = () => {
    const cleaned = customSectionInput.trim().replace(/^custom:/, "");
    if (!cleaned) {
      return;
    }
    const key = `custom:${slugify(cleaned)}`;
    setCustomSectionInput("");
    updateDraft((prev) => {
      if (prev.defaultSectionOrder.includes(key)) {
        return prev;
      }
      return {
        ...prev,
        defaultSectionOrder: [...prev.defaultSectionOrder, key],
      };
    });
  };

  const toggleRequiredSection = (key: string) => {
    updateDraft((prev) => {
      const exists = prev.requiredSections.includes(key);
      return {
        ...prev,
        requiredSections: exists
          ? prev.requiredSections.filter((k) => k !== key)
          : [...prev.requiredSections, key],
      };
    });
  };

  const availableRequiredSections = useMemo(() => {
    const keys = new Set<string>(BUILT_IN_SECTION_KEYS);
    for (const k of draft.defaultSectionOrder) {
      keys.add(k);
    }
    for (const k of draft.requiredSections) {
      keys.add(k);
    }
    return [...keys];
  }, [draft.defaultSectionOrder, draft.requiredSections]);

  // Fuzzy rule helpers
  const addFuzzyRule = () => {
    updateDraft((prev) => ({
      ...prev,
      fuzzyRules: [
        ...prev.fuzzyRules,
        {
          _key: nextKey("fuzzy"),
          id: "",
          idManual: false,
          description: "",
          criterion: "",
          polarity: "positive",
          scope: "cv",
          trueDescription: "",
          falseDescription: "",
          autoReviseThreshold: "0.25",
          passThreshold: "0.75",
        },
      ],
    }));
  };

  const updateFuzzyRule = (
    key: string,
    updater: (rule: FuzzyRuleDraft) => FuzzyRuleDraft,
  ) => {
    updateDraft((prev) => ({
      ...prev,
      fuzzyRules: prev.fuzzyRules.map((r) => (r._key === key ? updater(r) : r)),
    }));
  };

  const removeFuzzyRule = (key: string) => {
    updateDraft((prev) => ({
      ...prev,
      fuzzyRules: prev.fuzzyRules.filter((r) => r._key !== key),
    }));
  };

  // Field IDs for a11y
  const slugFieldId = useId();
  const nameFieldId = useId();
  const descFieldId = useId();
  const templateFieldId = useId();
  const maxTurnsFieldId = useId();
  const customSectionFieldId = useId();
  const directivesFieldId = useId();
  const maxPagesFieldId = useId();
  const strictDatesFieldId = useId();
  const fidelityEnabledFieldId = useId();
  const defaultAutoReviseFieldId = useId();
  const defaultPassFieldId = useId();
  const rawTextareaId = useId();

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center bg-slate-100 p-6">
        <div className="rounded-lg border border-slate-200 bg-white px-6 py-4 text-sm text-slate-600 shadow-xs">
          Loading rulesets...
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex flex-1 items-center justify-center bg-slate-100 p-6">
        <div className="max-w-lg rounded-lg border border-red-200 bg-red-50 px-6 py-4 text-sm text-red-800">
          <p className="font-semibold">Unable to load rulesets</p>
          <p className="mt-1 text-xs text-red-700">{loadError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-100 text-slate-900">
      {/* Top Warnings Banner for malformed rulesets/*.yaml */}
      {warnings.length > 0 && (
        <div className="shrink-0 border-b border-amber-200 bg-amber-50 px-4 py-2.5">
          <div className="mx-auto max-w-7xl space-y-1.5">
            <div className="text-xs font-semibold text-amber-950">
              Malformed ruleset files ({warnings.length}) — repair in Raw YAML
              mode:
            </div>
            <ul className="space-y-1">
              {warnings.map((w) => {
                const slug = inferRulesetSlugFromPath(w.path);
                return (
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
                    {slug && (
                      <button
                        type="button"
                        onClick={() => void openRawEditor(slug)}
                        className="shrink-0 cursor-pointer rounded-md border border-amber-300 bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-950 hover:bg-amber-200"
                      >
                        Fix in Raw Editor
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      {/* Main master-detail workspace */}
      <div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 gap-4 p-4">
        {/* Left Sidebar */}
        <aside className="flex w-72 shrink-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs">
          <div className="border-b border-slate-200 p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h1 className="text-sm font-semibold text-slate-900">
                  Rulesets
                </h1>
                <p className="text-[11px] text-slate-500">
                  {rulesets.length} saved in{" "}
                  <code className="font-mono">rulesets/</code>
                </p>
              </div>
            </div>

            <div className="mt-2.5 flex items-center gap-1.5">
              <button
                type="button"
                onClick={startNewRuleset}
                className="flex-1 cursor-pointer rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                + New Ruleset
              </button>

              <div className="relative" ref={presetMenuRef}>
                <button
                  type="button"
                  onClick={() => setPresetMenuOpen((o) => !o)}
                  aria-expanded={presetMenuOpen}
                  aria-haspopup="menu"
                  className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  New from Preset ▾
                </button>
                {presetMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 z-20 mt-1 w-64 rounded-md border border-slate-200 bg-white py-1 shadow-lg"
                  >
                    {presets.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-slate-500">
                        No presets available.
                      </div>
                    ) : (
                      presets.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          role="menuitem"
                          onClick={() => startFromPreset(preset)}
                          className="block w-full cursor-pointer px-3 py-2 text-left hover:bg-slate-50"
                        >
                          <div className="text-xs font-semibold text-slate-900">
                            {preset.data.name}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                            <span className="font-mono">{preset.id}</span>
                            <span>·</span>
                            <span>{preset.data.template}</span>
                            {preset.data.deterministicRules.maxPages && (
                              <>
                                <span>·</span>
                                <span>
                                  {preset.data.deterministicRules.maxPages}p
                                </span>
                              </>
                            )}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {rulesets.length === 0 ? (
              <div className="rounded-md border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                No rulesets yet. Create one or start from a preset above.
              </div>
            ) : (
              <ul className="space-y-1">
                {rulesets.map((item) => {
                  const active =
                    !isCreating &&
                    (rawTargetId
                      ? rawTargetId === item.id
                      : selectedId === item.id);
                  const fuzzyCount = item.data.fuzzyRules?.length ?? 0;
                  const maxPages = item.data.deterministicRules.maxPages;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => selectRuleset(item)}
                        className={`w-full cursor-pointer rounded-md border px-3 py-2 text-left transition-colors ${
                          active
                            ? "border-slate-900 bg-slate-900 text-white"
                            : "border-transparent bg-white text-slate-800 hover:border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        <div className="truncate text-xs font-semibold">
                          {item.data.name}
                        </div>
                        <div
                          className={`mt-0.5 truncate font-mono text-[11px] ${
                            active ? "text-slate-300" : "text-slate-500"
                          }`}
                        >
                          {item.id}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              active
                                ? "bg-slate-800 text-slate-200"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {item.data.template}
                          </span>
                          {maxPages !== undefined && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                active
                                  ? "bg-slate-800 text-slate-200"
                                  : "bg-blue-50 text-blue-700"
                              }`}
                            >
                              {maxPages}p max
                            </span>
                          )}
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              active
                                ? "bg-slate-800 text-slate-200"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {fuzzyCount} fuzzy{" "}
                            {fuzzyCount === 1 ? "rule" : "rules"}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* Right Editor Pane */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs">
          {/* Raw YAML Mode */}
          {rawTargetId ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-medium text-slate-700 ring-1 ring-slate-200">
                    {rawPath ?? `rulesets/${rawTargetId}.yaml`}
                  </span>
                  <span className="text-xs text-slate-500">Raw YAML Mode</span>
                  {dirty && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200">
                      Unsaved changes
                    </span>
                  )}
                  {saveNotice && (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200">
                      {saveNotice}
                    </span>
                  )}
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
                    {saving ? "Saving..." : "Save Raw YAML"}
                  </button>
                </div>
              </div>

              {(saveError || rawError) && (
                <div className="border-b border-red-200 bg-red-50 px-5 py-2 text-xs text-red-700">
                  {saveError ?? rawError}
                </div>
              )}

              {rawValidation && (
                <div
                  className={`border-b px-5 py-2 text-xs ${
                    rawValidation.valid
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-amber-200 bg-amber-50 text-amber-900"
                  }`}
                >
                  {rawValidation.valid
                    ? "YAML saved and passes ruleset schema validation."
                    : `Saved to disk, but validation reports: ${rawValidation.error ?? "Invalid YAML"}`}
                </div>
              )}

              <div className="flex min-h-0 flex-1 flex-col p-4">
                <label htmlFor={rawTextareaId} className="sr-only">
                  Raw YAML contents for {rawPath ?? rawTargetId}
                </label>
                {rawLoading ? (
                  <p className="text-sm text-slate-500">Loading raw YAML...</p>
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
            </>
          ) : (
            /* Structured Editor Mode */
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">
                    {isCreating
                      ? "New Ruleset"
                      : draft.name || selectedId || "Ruleset"}
                  </h2>
                  {!isCreating && selectedId && (
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600 ring-1 ring-slate-200">
                      rulesets/{selectedId}.yaml
                    </span>
                  )}
                  {dirty && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200">
                      Unsaved changes
                    </span>
                  )}
                  {saveNotice && (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200">
                      {saveNotice}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {!isCreating && selectedId && (
                    <>
                      <button
                        type="button"
                        onClick={() => void openRawEditor(selectedId)}
                        className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Raw YAML
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleDelete()}
                        className="cursor-pointer rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Delete
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveStructured()}
                    className="cursor-pointer rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {saving
                      ? "Saving..."
                      : isCreating
                        ? "Create Ruleset"
                        : "Save"}
                  </button>
                </div>
              </div>

              {saveError && (
                <div className="border-b border-red-200 bg-red-50 px-5 py-2 text-xs text-red-700">
                  {saveError}
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-y-auto p-5">
                <div className="mx-auto max-w-3xl space-y-6">
                  {/* Core Settings */}
                  <section className="space-y-4">
                    <h3 className="border-b border-slate-200 pb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Core Settings
                    </h3>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor={nameFieldId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Name *
                        </label>
                        <input
                          id={nameFieldId}
                          type="text"
                          value={draft.name}
                          onChange={(e) => {
                            const nextName = e.target.value;
                            updateDraft((prev) => ({
                              ...prev,
                              name: nextName,
                              id:
                                isCreating && !slugManual
                                  ? nextName.trim()
                                    ? ensureUniqueSlug(
                                        slugify(nextName),
                                        existingIds,
                                      )
                                    : ""
                                  : prev.id,
                            }));
                          }}
                          placeholder="e.g. Principal Engineer (2-Page)"
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={slugFieldId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Slug (filename) {isCreating ? "*" : ""}
                        </label>
                        {isCreating ? (
                          <div className="mt-1 flex items-center rounded-md border border-slate-300 focus-within:border-blue-500">
                            <span className="select-none bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-500">
                              rulesets/
                            </span>
                            <input
                              id={slugFieldId}
                              type="text"
                              value={draft.id}
                              onChange={(e) => {
                                setSlugManual(true);
                                updateDraft((prev) => ({
                                  ...prev,
                                  id: e.target.value,
                                }));
                              }}
                              placeholder="principal-2p"
                              className="min-w-0 flex-1 px-2 py-1.5 font-mono text-xs text-slate-900 focus:outline-none"
                            />
                            <span className="select-none bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-500">
                              .yaml
                            </span>
                          </div>
                        ) : (
                          <div className="mt-1 flex items-center rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-600">
                            rulesets/{draft.id}.yaml
                          </div>
                        )}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor={descFieldId}
                        className="block text-xs font-medium text-slate-700"
                      >
                        Description
                      </label>
                      <input
                        id={descFieldId}
                        type="text"
                        value={draft.description}
                        onChange={(e) =>
                          updateDraft((prev) => ({
                            ...prev,
                            description: e.target.value,
                          }))
                        }
                        placeholder="Short summary of when to use this ruleset"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor={templateFieldId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          CV Template
                        </label>
                        <select
                          id={templateFieldId}
                          value={draft.template}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              template: e.target.value,
                            }))
                          }
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                        >
                          {templates.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name} ({t.id})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor={maxTurnsFieldId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Max Auto-Revision Turns (1–6)
                        </label>
                        <input
                          id={maxTurnsFieldId}
                          type="number"
                          min={1}
                          max={6}
                          step={1}
                          value={draft.maxTurns}
                          onChange={(e) => {
                            const val = Math.max(
                              1,
                              Math.min(6, Number(e.target.value) || 1),
                            );
                            updateDraft((prev) => ({
                              ...prev,
                              maxTurns: val,
                            }));
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Default Section Order */}
                    <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50/70 p-3">
                      <div className="text-xs font-medium text-slate-700">
                        Default Section Order
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Toggle built-in sections, reorder them, or add custom
                        section keys (
                        <code className="font-mono">custom:&lt;slug&gt;</code>).
                      </p>

                      {/* Built-in toggle pills */}
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {BUILT_IN_SECTION_KEYS.map((key) => {
                          const included =
                            draft.defaultSectionOrder.includes(key);
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => toggleSectionInOrder(key)}
                              className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                                included
                                  ? "bg-slate-900 text-white"
                                  : "border border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
                              }`}
                            >
                              {included ? "✓ " : "+ "}
                              {formatSectionLabel(key)}
                            </button>
                          );
                        })}
                      </div>

                      {/* Ordered list */}
                      {draft.defaultSectionOrder.length > 0 && (
                        <ul className="mt-2 space-y-1">
                          {draft.defaultSectionOrder.map((key, index) => (
                            <li
                              key={key}
                              className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs"
                            >
                              <div className="flex items-center gap-2">
                                <span className="w-4 font-mono text-[11px] text-slate-400">
                                  {index + 1}.
                                </span>
                                <span className="font-medium text-slate-800">
                                  {formatSectionLabel(key)}
                                </span>
                                <span className="font-mono text-[11px] text-slate-400">
                                  {key}
                                </span>
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={index === 0}
                                  onClick={() => moveSectionOrder(index, -1)}
                                  title="Move up"
                                  className="cursor-pointer rounded border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  ↑
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    index ===
                                    draft.defaultSectionOrder.length - 1
                                  }
                                  onClick={() => moveSectionOrder(index, 1)}
                                  title="Move down"
                                  className="cursor-pointer rounded border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  ↓
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleSectionInOrder(key)}
                                  title="Remove from order"
                                  className="cursor-pointer rounded border border-slate-200 px-1.5 py-0.5 text-[11px] text-red-600 hover:bg-red-50"
                                >
                                  ×
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}

                      {/* Add custom section */}
                      <div className="flex items-center gap-2 pt-1">
                        <label
                          htmlFor={customSectionFieldId}
                          className="sr-only"
                        >
                          Add custom section slug
                        </label>
                        <input
                          id={customSectionFieldId}
                          type="text"
                          value={customSectionInput}
                          onChange={(e) =>
                            setCustomSectionInput(e.target.value)
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              addCustomSectionKey();
                            }
                          }}
                          placeholder="Add custom section slug (e.g. advisory-domains)"
                          className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={addCustomSectionKey}
                          className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          + Add custom:
                        </button>
                      </div>
                    </div>
                  </section>

                  {/* Directives */}
                  <section className="space-y-2">
                    <h3 className="border-b border-slate-200 pb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Generation Directives *
                    </h3>
                    <label htmlFor={directivesFieldId} className="sr-only">
                      Generation directives
                    </label>
                    <textarea
                      id={directivesFieldId}
                      rows={6}
                      value={draft.directives}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          directives: e.target.value,
                        }))
                      }
                      placeholder="Describe tone, page density, emphasis, compression rules, and framing instructions for the drafting LLM..."
                      className="w-full rounded-md border border-slate-300 p-3 text-sm leading-relaxed text-slate-900 focus:border-blue-500 focus:outline-none"
                    />
                  </section>

                  {/* Deterministic Rules */}
                  <section className="space-y-4">
                    <h3 className="border-b border-slate-200 pb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Deterministic Rules
                    </h3>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor={maxPagesFieldId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Max Pages (optional)
                        </label>
                        <input
                          id={maxPagesFieldId}
                          type="number"
                          min={1}
                          step={1}
                          value={draft.maxPages}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              maxPages: e.target.value,
                            }))
                          }
                          placeholder="No limit"
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                        />
                        <p className="mt-1 text-[11px] text-slate-500">
                          Verified against exact rendered PDF page count.
                        </p>
                      </div>

                      <div className="flex items-start pt-5">
                        <label
                          htmlFor={strictDatesFieldId}
                          className="flex cursor-pointer items-start gap-2.5 text-xs"
                        >
                          <input
                            id={strictDatesFieldId}
                            type="checkbox"
                            checked={draft.strictDateFidelity}
                            onChange={(e) =>
                              updateDraft((prev) => ({
                                ...prev,
                                strictDateFidelity: e.target.checked,
                              }))
                            }
                            className="mt-0.5 rounded border-slate-300"
                          />
                          <span>
                            <span className="font-medium text-slate-800">
                              Strict Date Fidelity
                            </span>
                            <span className="mt-0.5 block text-[11px] text-slate-500">
                              Programmatically verify every experience role's
                              start/end dates against the career vault.
                            </span>
                          </span>
                        </label>
                      </div>
                    </div>

                    <div>
                      <div className="text-xs font-medium text-slate-700">
                        Required Sections
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {availableRequiredSections.map((key) => {
                          const checked = draft.requiredSections.includes(key);
                          return (
                            <label
                              key={key}
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleRequiredSection(key)}
                                className="rounded border-slate-300"
                              />
                              <span>{formatSectionLabel(key)}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </section>

                  {/* Factual Fidelity (noul) Checks */}
                  <section className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-1.5">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Factual Fidelity (noul) Checks
                      </h3>
                      <label
                        htmlFor={fidelityEnabledFieldId}
                        className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700"
                      >
                        <input
                          id={fidelityEnabledFieldId}
                          type="checkbox"
                          checked={draft.fidelityEnabled}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              fidelityEnabled: e.target.checked,
                            }))
                          }
                          className="rounded border-slate-300"
                        />
                        <span>Enabled</span>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor={defaultAutoReviseFieldId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Default Auto-Revise Threshold (0–1)
                        </label>
                        <input
                          id={defaultAutoReviseFieldId}
                          type="number"
                          min={0}
                          max={1}
                          step={0.05}
                          disabled={!draft.fidelityEnabled}
                          value={draft.defaultAutoReviseThreshold}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              defaultAutoReviseThreshold: e.target.value,
                            }))
                          }
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                        />
                        <p className="mt-1 text-[11px] text-slate-500">
                          Scores below this trigger automatic revision (default
                          0.25).
                        </p>
                      </div>

                      <div>
                        <label
                          htmlFor={defaultPassFieldId}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Default Pass Threshold (0–1)
                        </label>
                        <input
                          id={defaultPassFieldId}
                          type="number"
                          min={0}
                          max={1}
                          step={0.05}
                          disabled={!draft.fidelityEnabled}
                          value={draft.defaultPassThreshold}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              defaultPassThreshold: e.target.value,
                            }))
                          }
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                        />
                        <p className="mt-1 text-[11px] text-slate-500">
                          Scores between auto-revise and pass are highlighted
                          for human focus (default 0.75).
                        </p>
                      </div>
                    </div>

                    {/* Expandable table of built-in fidelity checks */}
                    <div className="rounded-md border border-slate-200 bg-slate-50/70">
                      <button
                        type="button"
                        onClick={() => setFidelityExpanded((v) => !v)}
                        className="flex w-full cursor-pointer items-center justify-between px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <span>
                          Built-in Fidelity Checks (
                          {BUILTIN_FIDELITY_CHECKS.length}) & Per-Check
                          Overrides
                        </span>
                        <span className="text-slate-500">
                          {fidelityExpanded ? "Hide ▴" : "Configure ▾"}
                        </span>
                      </button>

                      {fidelityExpanded && (
                        <div className="divide-y divide-slate-200 border-t border-slate-200 bg-white">
                          {BUILTIN_FIDELITY_CHECKS.map((check) => {
                            const ov = draft.fidelityOverrides[check.id] ?? {
                              enabled: true,
                              autoReviseThreshold: "",
                              passThreshold: "",
                            };
                            const isDisabled = !draft.fidelityEnabled;
                            return (
                              <div
                                key={check.id}
                                className="space-y-2 p-3 text-xs"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono font-semibold text-slate-800">
                                      <input
                                        type="checkbox"
                                        disabled={isDisabled}
                                        checked={ov.enabled}
                                        onChange={(e) =>
                                          updateDraft((prev) => ({
                                            ...prev,
                                            fidelityOverrides: {
                                              ...prev.fidelityOverrides,
                                              [check.id]: {
                                                ...ov,
                                                enabled: e.target.checked,
                                              },
                                            },
                                          }))
                                        }
                                        className="rounded border-slate-300"
                                      />
                                      <span>{check.id}</span>
                                    </label>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                        check.polarity === "positive"
                                          ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                                          : "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                                      }`}
                                    >
                                      polarity: {check.polarity}
                                    </span>
                                    <span className="text-[11px] text-slate-500">
                                      {check.appliesTo === "all"
                                        ? "All sections"
                                        : check.appliesTo.join(", ")}
                                    </span>
                                  </div>
                                </div>

                                <p className="text-slate-700">
                                  {check.instructions}
                                </p>
                                <div className="grid grid-cols-1 gap-1 text-[11px] text-slate-500 sm:grid-cols-2">
                                  <div>
                                    <span className="font-medium text-slate-600">
                                      True:
                                    </span>{" "}
                                    {check.trueDescription}
                                  </div>
                                  <div>
                                    <span className="font-medium text-slate-600">
                                      False:
                                    </span>{" "}
                                    {check.falseDescription}
                                  </div>
                                </div>

                                <div className="grid grid-cols-2 gap-3 pt-1 sm:max-w-sm">
                                  <div>
                                    <label className="block text-[11px] text-slate-500">
                                      Auto-Revise Override
                                      <input
                                        type="number"
                                        min={0}
                                        max={1}
                                        step={0.05}
                                        disabled={isDisabled || !ov.enabled}
                                        value={ov.autoReviseThreshold}
                                        placeholder={
                                          draft.defaultAutoReviseThreshold ||
                                          "0.25"
                                        }
                                        onChange={(e) =>
                                          updateDraft((prev) => ({
                                            ...prev,
                                            fidelityOverrides: {
                                              ...prev.fidelityOverrides,
                                              [check.id]: {
                                                ...ov,
                                                autoReviseThreshold:
                                                  e.target.value,
                                              },
                                            },
                                          }))
                                        }
                                        className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 text-xs text-slate-900 focus:border-blue-500 focus:outline-none disabled:bg-slate-100"
                                      />
                                    </label>
                                  </div>
                                  <div>
                                    <label className="block text-[11px] text-slate-500">
                                      Pass Override
                                      <input
                                        type="number"
                                        min={0}
                                        max={1}
                                        step={0.05}
                                        disabled={isDisabled || !ov.enabled}
                                        value={ov.passThreshold}
                                        placeholder={
                                          draft.defaultPassThreshold || "0.75"
                                        }
                                        onChange={(e) =>
                                          updateDraft((prev) => ({
                                            ...prev,
                                            fidelityOverrides: {
                                              ...prev.fidelityOverrides,
                                              [check.id]: {
                                                ...ov,
                                                passThreshold: e.target.value,
                                              },
                                            },
                                          }))
                                        }
                                        className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 text-xs text-slate-900 focus:border-blue-500 focus:outline-none disabled:bg-slate-100"
                                      />
                                    </label>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </section>

                  {/* Qualitative Rules (fuzzyRules) */}
                  <section className="space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Qualitative Rules ({draft.fuzzyRules.length})
                      </h3>
                      <button
                        type="button"
                        onClick={addFuzzyRule}
                        className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        + Add Rule
                      </button>
                    </div>

                    {draft.fuzzyRules.length === 0 ? (
                      <p className="rounded-md border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                        No custom qualitative rules yet. Click "+ Add Rule" to
                        add CV-level or section-level criteria evaluated by the
                        decision model.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {draft.fuzzyRules.map((rule, index) => (
                          <div
                            key={rule._key}
                            className="space-y-3 rounded-md border border-slate-200 bg-slate-50/70 p-3.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-700">
                                Rule #{index + 1}
                                {rule.id ? ` — ${rule.id}` : ""}
                              </span>
                              <button
                                type="button"
                                onClick={() => removeFuzzyRule(rule._key)}
                                className="cursor-pointer rounded border border-red-200 bg-white px-2 py-0.5 text-[11px] font-medium text-red-600 hover:bg-red-50"
                              >
                                Remove
                              </button>
                            </div>

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <label className="block text-xs font-medium text-slate-700">
                                Rule ID (slug) *
                                <input
                                  type="text"
                                  value={rule.id}
                                  onChange={(e) =>
                                    updateFuzzyRule(rule._key, (r) => ({
                                      ...r,
                                      id: e.target.value,
                                      idManual: true,
                                    }))
                                  }
                                  placeholder="e.g. impact-first-bullets"
                                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                                />
                              </label>

                              <label className="block text-xs font-medium text-slate-700">
                                Description *
                                <input
                                  type="text"
                                  value={rule.description}
                                  onChange={(e) => {
                                    const nextDesc = e.target.value;
                                    updateFuzzyRule(rule._key, (r) => ({
                                      ...r,
                                      description: nextDesc,
                                      id: !r.idManual
                                        ? nextDesc.trim()
                                          ? slugify(nextDesc).slice(0, 40)
                                          : ""
                                        : r.id,
                                    }));
                                  }}
                                  placeholder="Short human-readable summary"
                                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                                />
                              </label>
                            </div>

                            <label className="block text-xs font-medium text-slate-700">
                              Evaluation Criterion / Question *
                              <textarea
                                rows={2}
                                value={rule.criterion}
                                onChange={(e) =>
                                  updateFuzzyRule(rule._key, (r) => ({
                                    ...r,
                                    criterion: e.target.value,
                                  }))
                                }
                                placeholder="Clear yes/no criterion evaluated against the CV or section..."
                                className="mt-1 w-full rounded-md border border-slate-300 bg-white p-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                              />
                            </label>

                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                              <label className="block text-xs font-medium text-slate-700">
                                Polarity
                                <select
                                  value={rule.polarity}
                                  onChange={(e) =>
                                    updateFuzzyRule(rule._key, (r) => ({
                                      ...r,
                                      polarity: e.target
                                        .value as DecisionPolarity,
                                    }))
                                  }
                                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                                >
                                  <option value="positive">
                                    positive (true = pass)
                                  </option>
                                  <option value="negative">
                                    negative (false = pass)
                                  </option>
                                </select>
                              </label>

                              <label className="block text-xs font-medium text-slate-700">
                                Scope
                                <select
                                  value={rule.scope}
                                  onChange={(e) =>
                                    updateFuzzyRule(rule._key, (r) => ({
                                      ...r,
                                      scope: e.target.value as RuleScope,
                                    }))
                                  }
                                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                                >
                                  <option value="cv">Whole CV (cv)</option>
                                  <option value="section">
                                    Per Section (section)
                                  </option>
                                </select>
                              </label>

                              <label className="block text-xs font-medium text-slate-700">
                                Auto-Revise (&lt;)
                                <input
                                  type="number"
                                  min={0}
                                  max={1}
                                  step={0.05}
                                  value={rule.autoReviseThreshold}
                                  onChange={(e) =>
                                    updateFuzzyRule(rule._key, (r) => ({
                                      ...r,
                                      autoReviseThreshold: e.target.value,
                                    }))
                                  }
                                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                                />
                              </label>

                              <label className="block text-xs font-medium text-slate-700">
                                Pass (&ge;)
                                <input
                                  type="number"
                                  min={0}
                                  max={1}
                                  step={0.05}
                                  value={rule.passThreshold}
                                  onChange={(e) =>
                                    updateFuzzyRule(rule._key, (r) => ({
                                      ...r,
                                      passThreshold: e.target.value,
                                    }))
                                  }
                                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                                />
                              </label>
                            </div>

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <label className="block text-[11px] text-slate-600">
                                True Description (optional)
                                <input
                                  type="text"
                                  value={rule.trueDescription}
                                  onChange={(e) =>
                                    updateFuzzyRule(rule._key, (r) => ({
                                      ...r,
                                      trueDescription: e.target.value,
                                    }))
                                  }
                                  placeholder="What 'true' looks like..."
                                  className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                                />
                              </label>

                              <label className="block text-[11px] text-slate-600">
                                False Description (optional)
                                <input
                                  type="text"
                                  value={rule.falseDescription}
                                  onChange={(e) =>
                                    updateFuzzyRule(rule._key, (r) => ({
                                      ...r,
                                      falseDescription: e.target.value,
                                    }))
                                  }
                                  placeholder="What 'false' looks like..."
                                  className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                                />
                              </label>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
