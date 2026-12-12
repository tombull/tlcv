import {
  ENTRY_KINDS,
  type EntryRecord,
  type Profile,
  type RoleRecord,
} from "../../shared/schemas";
import type { VaultRepository, VaultWarning } from "../vault/repository";

function formatProfileSummary(profile: Profile | null): string {
  if (!profile) {
    return "No profile.yaml exists yet.";
  }

  const lines: string[] = [
    `- Full Name: ${profile.fullName}`,
    `- Email: ${profile.email}`,
  ];

  if (profile.phone) {
    lines.push(`- Phone: ${profile.phone}`);
  }
  if (profile.location) {
    lines.push(`- Location: ${profile.location}`);
  }
  if (profile.note) {
    lines.push(`- Note: ${profile.note}`);
  }

  if (profile.links && profile.links.length > 0) {
    lines.push("- Links:");
    for (const link of profile.links) {
      lines.push(`  - ${link.label}: ${link.url}`);
    }
  }

  if (profile.skills && profile.skills.length > 0) {
    lines.push("- Skills:");
    for (const group of profile.skills) {
      lines.push(`  - ${group.category}: ${group.items.join(", ")}`);
    }
  }

  if (profile.education && profile.education.length > 0) {
    lines.push("- Education:");
    for (const edu of profile.education) {
      const suffix = edu.dateRange ? ` (${edu.dateRange})` : "";
      lines.push(`  - ${edu.degree} — ${edu.institution}${suffix}`);
      if (edu.details) {
        lines.push(`    - ${edu.details}`);
      }
    }
  }

  if (profile.certifications && profile.certifications.length > 0) {
    lines.push("- Certifications:");
    for (const cert of profile.certifications) {
      const meta = [cert.issuer, cert.date].filter(Boolean).join(", ");
      lines.push(meta ? `  - ${cert.name} (${meta})` : `  - ${cert.name}`);
    }
  }

  return lines.join("\n");
}

function formatRoleFull(role: RoleRecord): string {
  const fm = role.frontmatter;
  const dateRange = `${fm.startDate}–${fm.endDate ?? "present"}`;
  const lines: string[] = [
    `### Role: ${role.id}`,
    `- Company: ${fm.company}`,
    `- Title: ${fm.title}`,
    `- Dates: ${dateRange}`,
  ];

  if (fm.dateNote) {
    lines.push(`- Date Note: ${fm.dateNote}`);
  }
  if (fm.location) {
    lines.push(`- Location: ${fm.location}`);
  }
  if (fm.companyContext) {
    lines.push(`- Company Context: ${fm.companyContext}`);
  }
  if (fm.note) {
    lines.push(`- Note: ${fm.note}`);
  }
  if (fm.skills && fm.skills.length > 0) {
    lines.push(`- Skills: ${fm.skills.join(", ")}`);
  }
  if (fm.tags && fm.tags.length > 0) {
    lines.push(`- Tags: ${fm.tags.join(", ")}`);
  }

  const trimmedBody = role.body.trim();
  lines.push("", trimmedBody.length > 0 ? trimmedBody : "(empty body)");

  return lines.join("\n");
}

function formatEntryFull(entry: EntryRecord): string {
  const fm = entry.frontmatter;
  const lines: string[] = [
    `### Entry: ${entry.id}`,
    `- Title: ${fm.title}`,
    `- Needs Refinement: ${fm.needsRefinement ? "true" : "false"}`,
  ];

  if (fm.kind) {
    lines.push(`- Kind: ${fm.kind}`);
  }
  if (fm.roleIds && fm.roleIds.length > 0) {
    lines.push(`- Role IDs: ${fm.roleIds.join(", ")}`);
  }
  if (fm.dateFuzzy) {
    lines.push(`- Date (Fuzzy): ${fm.dateFuzzy}`);
  }
  if (fm.url) {
    lines.push(`- URL: ${fm.url}`);
  }
  if (fm.tags && fm.tags.length > 0) {
    lines.push(`- Tags: ${fm.tags.join(", ")}`);
  }

  const trimmedBody = entry.body.trim();
  lines.push("", trimmedBody.length > 0 ? trimmedBody : "(empty body)");

  return lines.join("\n");
}

function formatRoleManifestLine(role: RoleRecord): string {
  const fm = role.frontmatter;
  const dateRange = `${fm.startDate}–${fm.endDate ?? "present"}`;
  const parts: string[] = [
    `- \`${role.id}\`: ${fm.title} at ${fm.company} (${dateRange})`,
  ];
  if (fm.skills && fm.skills.length > 0) {
    parts.push(`skills=[${fm.skills.join(", ")}]`);
  }
  if (fm.tags && fm.tags.length > 0) {
    parts.push(`tags=[${fm.tags.join(", ")}]`);
  }
  return parts.join(" | ");
}

function formatEntryManifestLine(entry: EntryRecord): string {
  const fm = entry.frontmatter;
  const parts: string[] = [`- \`${entry.id}\`: "${fm.title}"`];
  if (fm.kind) {
    parts.push(`kind=${fm.kind}`);
  }
  if (fm.roleIds && fm.roleIds.length > 0) {
    parts.push(`roleIds=[${fm.roleIds.join(", ")}]`);
  }
  if (fm.dateFuzzy) {
    parts.push(`dateFuzzy="${fm.dateFuzzy}"`);
  }
  parts.push(`needsRefinement=${fm.needsRefinement ? "true" : "false"}`);
  if (fm.tags && fm.tags.length > 0) {
    parts.push(`tags=[${fm.tags.join(", ")}]`);
  }
  return parts.join(" | ");
}

function formatWarningsSection(warnings: VaultWarning[]): string | null {
  if (warnings.length === 0) {
    return null;
  }
  const sorted = [...warnings].sort((a, b) => a.path.localeCompare(b.path));
  const lines = [
    "## Malformed Files (Skipped — Do Not Propose Duplicates)",
    ...sorted.map((warning) => `- \`${warning.path}\`: ${warning.message}`),
  ];
  return lines.join("\n");
}

async function loadSafeVaultParts(repo: VaultRepository): Promise<{
  profile: Profile | null;
  roles: RoleRecord[];
  entries: EntryRecord[];
  warnings: VaultWarning[];
}> {
  const [profileResult, rolesResult, entriesResult] = await Promise.all([
    repo.getProfileSafe(),
    repo.listRolesSafe(),
    repo.listEntriesSafe(),
  ]);

  const warnings: VaultWarning[] = [
    ...(profileResult.warning ? [profileResult.warning] : []),
    ...rolesResult.warnings,
    ...entriesResult.warnings,
  ];

  return {
    profile: profileResult.profile,
    roles: rolesResult.roles,
    entries: entriesResult.entries,
    warnings,
  };
}

/**
 * Deterministic full-vault prompt context used by Brain-Dump mode.
 * Includes profile summary, every valid role and entry with full Markdown bodies,
 * reference lists of valid roleIds and ENTRY_KINDS, and any malformed file warnings.
 */
export async function serializeCareerVaultContext(
  repo: VaultRepository,
): Promise<string> {
  const { profile, roles, entries, warnings } = await loadSafeVaultParts(repo);

  const validRoleIds =
    roles.length > 0 ? roles.map((role) => role.id).join(", ") : "(none)";

  const sections: string[] = [
    "# Career Vault (Full Context)",
    [
      "## Reference Lists",
      `- Valid roleIds: ${validRoleIds}`,
      `- Valid ENTRY_KINDS: ${ENTRY_KINDS.join(", ")}`,
    ].join("\n"),
    `## Profile (career/profile.yaml)\n${formatProfileSummary(profile)}`,
    [
      `## Roles (${roles.length})`,
      roles.length > 0
        ? roles.map((role) => formatRoleFull(role)).join("\n\n")
        : "(none)",
    ].join("\n\n"),
    [
      `## Entries (${entries.length})`,
      entries.length > 0
        ? entries.map((entry) => formatEntryFull(entry)).join("\n\n")
        : "(none)",
    ].join("\n\n"),
  ];

  const warningsSection = formatWarningsSection(warnings);
  if (warningsSection) {
    sections.push(warningsSection);
  }

  return sections.join("\n\n");
}

/**
 * Deterministic compact vault manifest used by Conversational Interviewer mode.
 * Omits full Markdown bodies so multi-turn prompts remain lean and prompt-cache friendly;
 * full bodies can be fetched on demand via `read_vault_item`.
 */
export async function serializeCareerVaultManifest(
  repo: VaultRepository,
): Promise<string> {
  const { profile, roles, entries, warnings } = await loadSafeVaultParts(repo);

  const validRoleIds =
    roles.length > 0 ? roles.map((role) => role.id).join(", ") : "(none)";

  const sections: string[] = [
    "# Career Vault (Compact Manifest)",
    [
      "## Reference Lists",
      `- Valid roleIds: ${validRoleIds}`,
      `- Valid ENTRY_KINDS: ${ENTRY_KINDS.join(", ")}`,
    ].join("\n"),
    `## Profile (career/profile.yaml)\n${formatProfileSummary(profile)}`,
    [
      `## Roles Manifest (${roles.length})`,
      roles.length > 0
        ? roles.map((role) => formatRoleManifestLine(role)).join("\n")
        : "(none)",
    ].join("\n"),
    [
      `## Entries Manifest (${entries.length})`,
      entries.length > 0
        ? entries.map((entry) => formatEntryManifestLine(entry)).join("\n")
        : "(none)",
    ].join("\n"),
  ];

  const warningsSection = formatWarningsSection(warnings);
  if (warningsSection) {
    sections.push(warningsSection);
  }

  return sections.join("\n\n");
}
