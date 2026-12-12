import { generateText, Output } from "ai";
import {
  type EntryRecord,
  type LlmUsageEvent,
  type Profile,
  type RoleRecord,
  type VaultChangeSet,
  VaultChangeSetSchema,
} from "../../shared/schemas";
import type { LlmRegistry, UsageTracker } from "../llm";
import type { VaultRepository } from "../vault/repository";
import { serializeCareerVaultContext } from "./context";
import { normalizeChangeSet } from "./normalize";

export const MAX_BRAIN_DUMP_CHARS = 200_000;

export class BrainDumpInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrainDumpInputError";
  }
}

export interface BrainDumpInput {
  text: string;
  filename?: string;
  hint?: string;
  vaultRepo: VaultRepository;
  llmRegistry: LlmRegistry;
  usageTracker: UsageTracker;
}

export interface ExistingVaultSnapshot {
  profile: Profile | null;
  rolesById: Record<string, RoleRecord>;
  entriesById: Record<string, EntryRecord>;
}

export interface BrainDumpResult {
  changeSet: VaultChangeSet;
  existing: ExistingVaultSnapshot;
  usage: LlmUsageEvent;
}

const BRAIN_DUMP_INSTRUCTIONS = `
## Task: Career Vault Intake Extraction (Brain-Dump Mode)

You are extracting structured career vault updates from raw user-supplied notes, anecdotes, or old CVs.
Your output MUST conform strictly to the \`VaultChangeSet\` schema.

### Grounding & Accuracy Rules
- NEVER invent dates, metrics, job titles, employers, URLs, or outcomes that are not explicitly supported by the user input or the existing career vault above.
- If a date, role attribution, metric, or outcome is missing or vague, record a clear note in the item's \`ambiguities\` array, set \`needsRefinement: true\` on incomplete entries, and optionally include a \`## Notes to Refine\` section at the end of the Markdown body.
- Do NOT propose duplicates for files listed under "Malformed Files".

### Create vs. Update & \`bodyMode\` Rules
- Prefer \`action: "update"\` when the input clearly expands, clarifies, or adds details to an existing role or entry in the vault (using that existing record's exact \`id\`).
- For \`action: "update"\`:
  - Use \`bodyMode: "append"\` whenever adding net-new bullets, anecdotes, or sections so the existing Markdown body is preserved verbatim without risk of truncation.
  - Use \`bodyMode: "replace"\` only when reorganizing, rewriting, or removing obsolete notes across the existing body.
- Use \`action: "create"\` (with \`bodyMode: "replace"\`) for genuinely distinct new roles or entries, using lowercase kebab-case slugs (e.g. \`YYYY-company-name\` for roles, concise kebab-case title for entries).

### Frontmatter & Narrative Structure
- Extract structured metadata cleanly into YAML frontmatter:
  - Roles: \`company\`, \`title\`, \`startDate\` / \`endDate\` (\`YYYY\` or \`YYYY-MM\`), \`dateNote\`, \`location\`, \`companyContext\`, \`note\`, \`skills\`, \`tags\`.
  - Entries: \`title\`, \`kind\` (from Valid ENTRY_KINDS), \`roleIds\` (referencing existing vault role IDs or newly created role IDs in this same proposal), \`dateFuzzy\`, \`url\`, \`tags\`, \`needsRefinement\`.
- Put narrative achievements, architecture details, and context into the Markdown \`body\`.
- Only include \`profileUpdate\` if the input contains net-new or updated profile information (contact details, links, education, certifications, skills).
`.trim();

function buildUserPrompt(input: BrainDumpInput): string {
  const parts: string[] = [];
  if (input.filename?.trim()) {
    parts.push(`Source filename: ${input.filename.trim()}`);
  }
  if (input.hint?.trim()) {
    parts.push(`User context hint: ${input.hint.trim()}`);
  }
  parts.push("Raw input to extract:", "---", input.text.trim(), "---");
  return parts.join("\n\n");
}

export async function runBrainDump(
  input: BrainDumpInput,
): Promise<BrainDumpResult> {
  const trimmed = input.text.trim();
  if (trimmed.length === 0) {
    throw new BrainDumpInputError("Brain-dump text must not be empty");
  }
  if (input.text.length > MAX_BRAIN_DUMP_CHARS) {
    throw new BrainDumpInputError(
      `Brain-dump text exceeds maximum length of ${MAX_BRAIN_DUMP_CHARS} characters`,
    );
  }

  const resolved = input.llmRegistry.getModel("intake");

  const [vaultContext, profileResult, rolesResult, entriesResult] =
    await Promise.all([
      serializeCareerVaultContext(input.vaultRepo),
      input.vaultRepo.getProfileSafe(),
      input.vaultRepo.listRolesSafe(),
      input.vaultRepo.listEntriesSafe(),
    ]);

  const rolesById: Record<string, RoleRecord> = {};
  for (const role of rolesResult.roles) {
    rolesById[role.id] = role;
  }

  const entriesById: Record<string, EntryRecord> = {};
  for (const entry of entriesResult.entries) {
    entriesById[entry.id] = entry;
  }

  // Static vault context goes first to maximize provider prompt caching.
  const system = `${vaultContext}\n\n${BRAIN_DUMP_INSTRUCTIONS}`;
  const prompt = buildUserPrompt(input);

  const startedAt = Date.now();
  const result = await generateText({
    model: resolved.model,
    output: Output.object({ schema: VaultChangeSetSchema }),
    system,
    prompt,
  });
  const durationMs = Date.now() - startedAt;

  const changeSet = normalizeChangeSet(result.output, {
    roleIds: new Set(Object.keys(rolesById)),
    entryIds: new Set(Object.keys(entriesById)),
  });

  const usage = await input.usageTracker.record({
    role: "intake",
    operation: "brain-dump",
    provider: resolved.provider,
    modelId: resolved.modelId,
    usage: result.totalUsage ?? result.usage,
    providerMetadata: result.providerMetadata,
    durationMs,
  });

  return {
    changeSet,
    existing: {
      profile: profileResult.profile,
      rolesById,
      entriesById,
    },
    usage,
  };
}
