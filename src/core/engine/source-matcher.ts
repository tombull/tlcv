import type {
  CustomSection,
  CvDocument,
  CvExperienceRole,
  EntryRecord,
  PartialDate,
  Profile,
  RoleRecord,
  SectionRef,
} from "../../shared/schemas";
import { isSectionPopulated, resolveSectionOrder } from "../templates/order";

export interface VaultSnapshotData {
  profile: Profile | null;
  roles: RoleRecord[];
  entries: EntryRecord[];
}

export interface SectionEvaluationTarget {
  sectionRef: SectionRef;
  sectionText: string;
  sourceContext: string;
  sourcePaths: string[];
}

const CORPORATE_SUFFIXES = new Set([
  "inc",
  "incorporated",
  "corp",
  "corporation",
  "llc",
  "ltd",
  "limited",
  "co",
  "company",
  "gmbh",
  "plc",
  "lp",
  "llp",
  "group",
  "holdings",
]);

export function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenize(value: string): string[] {
  const normalized = normalizeName(value);
  if (!normalized) {
    return [];
  }
  return normalized.split(" ").filter((token) => token.length >= 2);
}

function coreCompanyTokens(value: string): string[] {
  const tokens = tokenize(value);
  const filtered = tokens.filter((token) => !CORPORATE_SUFFIXES.has(token));
  return filtered.length > 0 ? filtered : tokens;
}

function tokenOverlapRatio(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) {
    return 0;
  }
  const setA = new Set(a);
  const setB = new Set(b);
  let shared = 0;
  for (const token of setA) {
    if (setB.has(token)) {
      shared += 1;
    }
  }
  if (shared === 0) {
    return 0;
  }
  return shared / Math.max(setA.size, setB.size);
}

function partialDateToMonths(date: PartialDate, isEnd: boolean): number {
  const year = Number(date.slice(0, 4));
  const month = date.length === 7 ? Number(date.slice(5, 7)) : isEnd ? 12 : 1;
  return year * 12 + month;
}

function dateRangesOverlap(
  aStart: PartialDate,
  aEnd: PartialDate | undefined,
  bStart: PartialDate,
  bEnd: PartialDate | undefined,
): boolean {
  const startA = partialDateToMonths(aStart, false);
  const endA = aEnd ? partialDateToMonths(aEnd, true) : Number.MAX_SAFE_INTEGER;
  const startB = partialDateToMonths(bStart, false);
  const endB = bEnd ? partialDateToMonths(bEnd, true) : Number.MAX_SAFE_INTEGER;
  return startA <= endB && startB <= endA;
}

export function matchExperienceRoleToVault(
  expRole: CvExperienceRole,
  vaultRoles: RoleRecord[],
): RoleRecord | null {
  const expCompanyNorm = normalizeName(expRole.company);
  const expCompanyTokens = coreCompanyTokens(expRole.company);
  const expTitleTokens = tokenize(expRole.title);

  let bestRole: RoleRecord | null = null;
  let bestScore = 0;

  for (const vaultRole of vaultRoles) {
    const fm = vaultRole.frontmatter;
    const vaultCompanyNorm = normalizeName(fm.company);
    const vaultCompanyTokens = coreCompanyTokens(fm.company);
    const vaultTitleTokens = tokenize(fm.title);

    let companyScore = 0;
    if (expCompanyNorm && expCompanyNorm === vaultCompanyNorm) {
      companyScore = 60;
    } else if (
      expCompanyNorm.length >= 3 &&
      vaultCompanyNorm.length >= 3 &&
      (expCompanyNorm.includes(vaultCompanyNorm) ||
        vaultCompanyNorm.includes(expCompanyNorm))
    ) {
      companyScore = 40;
    } else {
      const companyOverlap = tokenOverlapRatio(
        expCompanyTokens,
        vaultCompanyTokens,
      );
      if (companyOverlap >= 0.5) {
        companyScore = Math.round(companyOverlap * 35);
      }
    }

    // Require at least some company match so invented companies never falsely
    // match an unrelated vault role via common titles or overlapping dates.
    if (companyScore === 0) {
      continue;
    }

    let dateScore = 0;
    if (expRole.startDate === fm.startDate) {
      dateScore += 20;
    } else if (expRole.startDate.slice(0, 4) === fm.startDate.slice(0, 4)) {
      dateScore += 10;
    }

    if ((expRole.endDate ?? undefined) === (fm.endDate ?? undefined)) {
      dateScore += 15;
    } else if (
      expRole.endDate &&
      fm.endDate &&
      expRole.endDate.slice(0, 4) === fm.endDate.slice(0, 4)
    ) {
      dateScore += 7;
    }

    if (
      dateScore === 0 &&
      dateRangesOverlap(
        expRole.startDate,
        expRole.endDate,
        fm.startDate,
        fm.endDate,
      )
    ) {
      dateScore += 8;
    }

    const titleScore = Math.round(
      tokenOverlapRatio(expTitleTokens, vaultTitleTokens) * 15,
    );

    const totalScore = companyScore + dateScore + titleScore;
    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestRole = vaultRole;
    }
  }

  // Minimum threshold ensures weak coincidental matches return null.
  return bestScore >= 40 ? bestRole : null;
}

function formatProfileSource(profile: Profile | null): string {
  if (!profile) {
    return "No career/profile.yaml exists in the vault.";
  }

  const lines: string[] = [
    "### career/profile.yaml",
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
      const range = edu.dateRange ? ` (${edu.dateRange})` : "";
      lines.push(`  - ${edu.degree} — ${edu.institution}${range}`);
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

function formatRoleSource(role: RoleRecord): string {
  const fm = role.frontmatter;
  const lines: string[] = [
    `### career/roles/${role.id}.md`,
    `- Company: ${fm.company}`,
    `- Title: ${fm.title}`,
    `- Dates: ${fm.startDate} – ${fm.endDate ?? "present"}`,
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
  const body = role.body.trim();
  if (body) {
    lines.push("", body);
  }
  return lines.join("\n");
}

function formatRoleCompactSummary(role: RoleRecord): string {
  const fm = role.frontmatter;
  const skills =
    fm.skills && fm.skills.length > 0
      ? ` | skills: ${fm.skills.join(", ")}`
      : "";
  return `- career/roles/${role.id}.md: ${fm.title} at ${fm.company} (${fm.startDate} – ${fm.endDate ?? "present"})${skills}`;
}

function formatEntrySource(entry: EntryRecord): string {
  const fm = entry.frontmatter;
  const lines: string[] = [
    `### career/entries/${entry.id}.md`,
    `- Title: ${fm.title}`,
  ];
  if (fm.kind) {
    lines.push(`- Kind: ${fm.kind}`);
  }
  if (fm.roleIds && fm.roleIds.length > 0) {
    lines.push(`- Role IDs: ${fm.roleIds.join(", ")}`);
  }
  if (fm.dateFuzzy) {
    lines.push(`- Date: ${fm.dateFuzzy}`);
  }
  if (fm.url) {
    lines.push(`- URL: ${fm.url}`);
  }
  if (fm.tags && fm.tags.length > 0) {
    lines.push(`- Tags: ${fm.tags.join(", ")}`);
  }
  const body = entry.body.trim();
  if (body) {
    lines.push("", body);
  }
  return lines.join("\n");
}

function collectAllVaultSourcePaths(vaultData: VaultSnapshotData): string[] {
  const paths: string[] = [];
  if (vaultData.profile) {
    paths.push("career/profile.yaml");
  }
  for (const role of vaultData.roles) {
    paths.push(`career/roles/${role.id}.md`);
  }
  for (const entry of vaultData.entries) {
    paths.push(`career/entries/${entry.id}.md`);
  }
  return paths;
}

function formatHeaderText(cv: CvDocument): string {
  const { header } = cv;
  const lines: string[] = [`Full Name: ${header.fullName}`];
  if (header.headline) {
    lines.push(`Headline: ${header.headline}`);
  }
  lines.push(`Email: ${header.contact.email}`);
  if (header.contact.phone) {
    lines.push(`Phone: ${header.contact.phone}`);
  }
  if (header.contact.location) {
    lines.push(`Location: ${header.contact.location}`);
  }
  if (header.contact.links && header.contact.links.length > 0) {
    lines.push(
      `Links: ${header.contact.links.map((l) => `${l.label} (${l.url})`).join(", ")}`,
    );
  }
  if (header.note) {
    lines.push(`Note: ${header.note}`);
  }
  return lines.join("\n");
}

function formatSummaryText(cv: CvDocument): string {
  const lines: string[] = [];
  if (cv.summary?.text) {
    lines.push(cv.summary.text);
  }
  if (cv.summary?.highlights && cv.summary.highlights.length > 0) {
    for (const highlight of cv.summary.highlights) {
      lines.push(`- ${highlight}`);
    }
  }
  return lines.join("\n");
}

function formatSkillsText(cv: CvDocument): string {
  return (cv.skills?.groups ?? [])
    .map((group) => `- ${group.category}: ${group.items.join(", ")}`)
    .join("\n");
}

function formatExperienceRoleText(role: CvExperienceRole): string {
  const lines: string[] = [
    `Title: ${role.title}`,
    `Company: ${role.company}`,
    `Dates: ${role.startDate} – ${role.endDate ?? "present"}`,
  ];
  if (role.dateNote) {
    lines.push(`Date Note: ${role.dateNote}`);
  }
  if (role.location) {
    lines.push(`Location: ${role.location}`);
  }
  if (role.companyContext) {
    lines.push(`Company Context: ${role.companyContext}`);
  }
  if (role.note) {
    lines.push(`Note: ${role.note}`);
  }
  if (role.summary) {
    lines.push(`Summary: ${role.summary}`);
  }
  lines.push("Achievements:");
  for (const achievement of role.achievements) {
    lines.push(`- ${achievement}`);
  }
  if (role.technologies && role.technologies.length > 0) {
    lines.push(`Technologies: ${role.technologies.join(", ")}`);
  }
  return lines.join("\n");
}

function formatEarlierCareerText(cv: CvDocument): string {
  if (!cv.earlierCareer) {
    return "";
  }
  const lines: string[] = [];
  if (cv.earlierCareer.intro) {
    lines.push(cv.earlierCareer.intro);
  }
  for (const role of cv.earlierCareer.roles) {
    const note = role.note ? ` — ${role.note}` : "";
    lines.push(`- ${role.title} at ${role.company} (${role.dateRange})${note}`);
  }
  return lines.join("\n");
}

function formatProjectsText(cv: CvDocument): string {
  return (cv.projects ?? [])
    .map((project) => {
      const headerParts = [project.name];
      if (project.role) {
        headerParts.push(`(${project.role})`);
      }
      if (project.dateRange) {
        headerParts.push(`[${project.dateRange}]`);
      }
      const lines: string[] = [
        `- ${headerParts.join(" ")}: ${project.description}`,
      ];
      if (project.url) {
        lines.push(`  URL: ${project.url}`);
      }
      if (project.highlights && project.highlights.length > 0) {
        for (const h of project.highlights) {
          lines.push(`  * ${h}`);
        }
      }
      if (project.note) {
        lines.push(`  Note: ${project.note}`);
      }
      return lines.join("\n");
    })
    .join("\n");
}

function formatEducationText(cv: CvDocument): string {
  return (cv.education ?? [])
    .map((edu) => {
      const range = edu.dateRange ? ` (${edu.dateRange})` : "";
      const details = edu.details ? ` — ${edu.details}` : "";
      return `- ${edu.degree}, ${edu.institution}${range}${details}`;
    })
    .join("\n");
}

function formatCertificationsText(cv: CvDocument): string {
  return (cv.certifications ?? [])
    .map((cert) => {
      const meta = [cert.issuer, cert.date].filter(Boolean).join(", ");
      return meta ? `- ${cert.name} (${meta})` : `- ${cert.name}`;
    })
    .join("\n");
}

function formatCustomSectionText(section: CustomSection): string {
  const lines: string[] = [`Heading: ${section.heading}`];
  if (section.intro) {
    lines.push(`Intro: ${section.intro}`);
  }
  switch (section.kind) {
    case "prose":
      if (section.pullQuote) {
        lines.push(`Pull Quote: ${section.pullQuote}`);
      }
      lines.push(section.body);
      break;
    case "keyValue":
      for (const entry of section.entries) {
        lines.push(`- ${entry.label}: ${entry.value}`);
      }
      break;
    case "cards":
      for (const card of section.entries) {
        const badge = card.badge ? ` [${card.badge}]` : "";
        lines.push(`- ${card.title}${badge}: ${card.summary}`);
        if (card.url) {
          lines.push(`  URL: ${card.url}`);
        }
        if (card.takeaway) {
          const label = card.takeawayLabel ?? "Takeaway";
          lines.push(`  ${label}: ${card.takeaway}`);
        }
      }
      break;
    case "list":
      for (const item of section.items) {
        lines.push(`- ${item}`);
      }
      break;
  }
  return lines.join("\n");
}

export function serializeCvAsText(cv: CvDocument): string {
  const parts: string[] = [`## Header\n${formatHeaderText(cv)}`];

  for (const descriptor of resolveSectionOrder(cv)) {
    if (descriptor.kind === "custom") {
      parts.push(
        `## Custom Section: ${descriptor.section.heading}\n${formatCustomSectionText(descriptor.section)}`,
      );
      continue;
    }

    switch (descriptor.key) {
      case "summary":
        parts.push(`## Summary\n${formatSummaryText(cv)}`);
        break;
      case "skills":
        parts.push(`## Skills\n${formatSkillsText(cv)}`);
        break;
      case "experience":
        parts.push(
          [
            "## Experience",
            ...cv.experience.map(
              (role, index) =>
                `### Experience #${index + 1}\n${formatExperienceRoleText(role)}`,
            ),
          ].join("\n\n"),
        );
        break;
      case "earlierCareer":
        parts.push(`## Earlier Career\n${formatEarlierCareerText(cv)}`);
        break;
      case "projects":
        parts.push(`## Projects\n${formatProjectsText(cv)}`);
        break;
      case "education":
        parts.push(`## Education\n${formatEducationText(cv)}`);
        break;
      case "certifications":
        parts.push(`## Certifications\n${formatCertificationsText(cv)}`);
        break;
    }
  }

  if (cv.footerNote) {
    parts.push(`## Footer Note\n${cv.footerNote}`);
  }

  return parts.join("\n\n");
}

function findEntriesMatchingTerms(
  entries: EntryRecord[],
  terms: string[],
): EntryRecord[] {
  const normalizedTerms = terms
    .map((term) => normalizeName(term))
    .filter((term) => term.length >= 3);
  if (normalizedTerms.length === 0) {
    return [];
  }

  return entries.filter((entry) => {
    const haystack = normalizeName(
      [
        entry.frontmatter.title,
        ...(entry.frontmatter.tags ?? []),
        entry.frontmatter.url ?? "",
        entry.body,
      ].join(" "),
    );
    return normalizedTerms.some((term) => haystack.includes(term));
  });
}

export function buildSectionSources(
  cv: CvDocument,
  vaultData: VaultSnapshotData,
  fullVaultContext: string,
): SectionEvaluationTarget[] {
  const targets: SectionEvaluationTarget[] = [];
  const allVaultPaths = collectAllVaultSourcePaths(vaultData);

  // 1. Header -> career/profile.yaml
  targets.push({
    sectionRef: { kind: "header", label: "Header" },
    sectionText: formatHeaderText(cv),
    sourceContext: formatProfileSource(vaultData.profile),
    sourcePaths: vaultData.profile ? ["career/profile.yaml"] : [],
  });

  // 2. Summary -> full vault context
  if (isSectionPopulated(cv, "summary")) {
    targets.push({
      sectionRef: { kind: "summary", label: "Summary" },
      sectionText: formatSummaryText(cv),
      sourceContext: fullVaultContext,
      sourcePaths: allVaultPaths,
    });
  }

  // 3. Skills -> full vault context
  if (isSectionPopulated(cv, "skills")) {
    targets.push({
      sectionRef: { kind: "skills", label: "Skills" },
      sectionText: formatSkillsText(cv),
      sourceContext: fullVaultContext,
      sourcePaths: allVaultPaths,
    });
  }

  // 4. Experience[i] -> matched role + linked entries + profile (or fallback to all roles)
  const matchedRoleIds = new Set<string>();
  for (let i = 0; i < cv.experience.length; i++) {
    const expRole = cv.experience[i];
    if (!expRole) {
      continue;
    }

    const matchedRole = matchExperienceRoleToVault(expRole, vaultData.roles);
    const sourceBlocks: string[] = [];
    const sourcePaths: string[] = [];

    if (matchedRole) {
      matchedRoleIds.add(matchedRole.id);
      sourceBlocks.push(formatRoleSource(matchedRole));
      sourcePaths.push(`career/roles/${matchedRole.id}.md`);

      const linkedEntries = vaultData.entries.filter((entry) =>
        entry.frontmatter.roleIds?.includes(matchedRole.id),
      );
      for (const entry of linkedEntries) {
        sourceBlocks.push(formatEntrySource(entry));
        sourcePaths.push(`career/entries/${entry.id}.md`);
      }

      if (vaultData.profile) {
        sourceBlocks.push(formatProfileSource(vaultData.profile));
        sourcePaths.push("career/profile.yaml");
      }
    } else {
      for (const role of vaultData.roles) {
        sourceBlocks.push(formatRoleSource(role));
        sourcePaths.push(`career/roles/${role.id}.md`);
      }
      if (vaultData.profile) {
        sourceBlocks.push(formatProfileSource(vaultData.profile));
        sourcePaths.push("career/profile.yaml");
      }
    }

    targets.push({
      sectionRef: {
        kind: "experience",
        index: i,
        label: `Experience #${i + 1}: ${expRole.title} at ${expRole.company}`,
      },
      sectionText: formatExperienceRoleText(expRole),
      sourceContext:
        sourceBlocks.length > 0
          ? sourceBlocks.join("\n\n")
          : "No matching career role files exist in the vault.",
      sourcePaths,
    });
  }

  // 5. Earlier Career -> unmatched roles (or all roles if none remain unmatched)
  if (isSectionPopulated(cv, "earlierCareer")) {
    const unmatchedRoles = vaultData.roles.filter(
      (role) => !matchedRoleIds.has(role.id),
    );
    const rolesForEarlier =
      unmatchedRoles.length > 0 ? unmatchedRoles : vaultData.roles;

    targets.push({
      sectionRef: { kind: "earlierCareer", label: "Earlier Career" },
      sectionText: formatEarlierCareerText(cv),
      sourceContext:
        rolesForEarlier.length > 0
          ? rolesForEarlier.map((role) => formatRoleSource(role)).join("\n\n")
          : "No career role files exist in the vault.",
      sourcePaths: rolesForEarlier.map((role) => `career/roles/${role.id}.md`),
    });
  }

  // 6. Projects -> project entries (or title/URL overlap, fallback to all entries) + compact role summaries
  if (isSectionPopulated(cv, "projects") && cv.projects) {
    const projectUrls = new Set(
      cv.projects
        .map((p) => p.url?.trim().toLowerCase())
        .filter((u): u is string => Boolean(u)),
    );
    const projectNameTokens = cv.projects.flatMap((p) => tokenize(p.name));

    const prioritizedEntries = vaultData.entries.filter((entry) => {
      if (entry.frontmatter.kind === "project") {
        return true;
      }
      if (
        entry.frontmatter.url &&
        projectUrls.has(entry.frontmatter.url.trim().toLowerCase())
      ) {
        return true;
      }
      const entryTokens = tokenize(entry.frontmatter.title);
      return tokenOverlapRatio(entryTokens, projectNameTokens) > 0;
    });

    const selectedEntries =
      prioritizedEntries.length > 0 ? prioritizedEntries : vaultData.entries;
    const sourceBlocks: string[] = selectedEntries.map((entry) =>
      formatEntrySource(entry),
    );
    const sourcePaths: string[] = selectedEntries.map(
      (entry) => `career/entries/${entry.id}.md`,
    );

    if (vaultData.roles.length > 0) {
      sourceBlocks.push(
        [
          "### Role Summaries",
          ...vaultData.roles.map((role) => formatRoleCompactSummary(role)),
        ].join("\n"),
      );
      for (const role of vaultData.roles) {
        sourcePaths.push(`career/roles/${role.id}.md`);
      }
    }

    targets.push({
      sectionRef: { kind: "projects", label: "Projects" },
      sectionText: formatProjectsText(cv),
      sourceContext:
        sourceBlocks.length > 0
          ? sourceBlocks.join("\n\n")
          : "No entries or roles exist in the vault.",
      sourcePaths,
    });
  }

  // 7. Education -> career/profile.yaml (+ matching entries)
  if (isSectionPopulated(cv, "education") && cv.education) {
    const matchingEntries = findEntriesMatchingTerms(
      vaultData.entries,
      cv.education.flatMap((edu) => [edu.institution, edu.degree]),
    );
    const sourceBlocks: string[] = [formatProfileSource(vaultData.profile)];
    const sourcePaths: string[] = vaultData.profile
      ? ["career/profile.yaml"]
      : [];
    for (const entry of matchingEntries) {
      sourceBlocks.push(formatEntrySource(entry));
      sourcePaths.push(`career/entries/${entry.id}.md`);
    }

    targets.push({
      sectionRef: { kind: "education", label: "Education" },
      sectionText: formatEducationText(cv),
      sourceContext: sourceBlocks.join("\n\n"),
      sourcePaths,
    });
  }

  // 8. Certifications -> career/profile.yaml (+ matching entries)
  if (isSectionPopulated(cv, "certifications") && cv.certifications) {
    const matchingEntries = findEntriesMatchingTerms(
      vaultData.entries,
      cv.certifications.flatMap((cert) =>
        [cert.name, cert.issuer ?? ""].filter(Boolean),
      ),
    );
    const sourceBlocks: string[] = [formatProfileSource(vaultData.profile)];
    const sourcePaths: string[] = vaultData.profile
      ? ["career/profile.yaml"]
      : [];
    for (const entry of matchingEntries) {
      sourceBlocks.push(formatEntrySource(entry));
      sourcePaths.push(`career/entries/${entry.id}.md`);
    }

    targets.push({
      sectionRef: { kind: "certifications", label: "Certifications" },
      sectionText: formatCertificationsText(cv),
      sourceContext: sourceBlocks.join("\n\n"),
      sourcePaths,
    });
  }

  // 9. Custom Sections -> full vault context
  for (let i = 0; i < (cv.customSections?.length ?? 0); i++) {
    const section = cv.customSections?.[i];
    if (!section) {
      continue;
    }
    targets.push({
      sectionRef: {
        kind: "custom",
        index: i,
        customId: section.id,
        label: `Custom Section: ${section.heading}`,
      },
      sectionText: formatCustomSectionText(section),
      sourceContext: fullVaultContext,
      sourcePaths: allVaultPaths,
    });
  }

  return targets;
}
