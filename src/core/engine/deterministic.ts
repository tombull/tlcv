import {
  type BuiltInSectionKey,
  CvDocumentSchema,
  type DeterministicCheckResult,
  type Profile,
  type RoleRecord,
  type Ruleset,
} from "../../shared/schemas";
import type { PdfRenderer } from "../ports/pdf-renderer";
import { isSectionPopulated } from "../templates/order";
import { renderCvToHtml } from "../templates/render";
import { matchExperienceRoleToVault, normalizeName } from "./source-matcher";

export interface DeterministicChecksParams {
  cv: unknown;
  ruleset: Ruleset;
  templateId: string;
  vaultRoles: RoleRecord[];
  vaultProfile: Profile | null;
  pdfRenderer: PdfRenderer;
}

export interface DeterministicChecksResult {
  pageCount: number;
  checks: DeterministicCheckResult[];
}

export async function runDeterministicChecks(
  params: DeterministicChecksParams,
): Promise<DeterministicChecksResult> {
  const checks: DeterministicCheckResult[] = [];

  // 1. schema-valid
  const parsed = CvDocumentSchema.safeParse(params.cv);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => {
      const pathStr = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `${pathStr}: ${issue.message}`;
    });
    checks.push({
      id: "schema-valid",
      label: "Schema Validity",
      passed: false,
      message: "CV document failed CvDocumentSchema validation.",
      details,
    });
    return { pageCount: 1, checks };
  }

  const validCv = parsed.data;
  checks.push({
    id: "schema-valid",
    label: "Schema Validity",
    passed: true,
    message: "CV document conforms to CvDocumentSchema.",
    details: [],
  });

  // 2. max-pages (always render PDF to obtain exact pageCount)
  const html = renderCvToHtml(validCv, params.templateId, {
    showSchema: false,
  });
  const { pageCount } = await params.pdfRenderer.renderHtmlToPdf(html);
  const maxPages = params.ruleset.deterministicRules.maxPages;

  if (maxPages === undefined) {
    checks.push({
      id: "max-pages",
      label: "Page Budget",
      passed: true,
      message: `Rendered PDF is ${pageCount} ${pageCount === 1 ? "page" : "pages"} (no page limit configured).`,
      details: [],
    });
  } else if (pageCount <= maxPages) {
    checks.push({
      id: "max-pages",
      label: "Page Budget",
      passed: true,
      message: `Rendered PDF is ${pageCount} ${pageCount === 1 ? "page" : "pages"}, within the ruleset limit of ${maxPages} ${maxPages === 1 ? "page" : "pages"}.`,
      details: [],
    });
  } else {
    const overflow = pageCount - maxPages;
    checks.push({
      id: "max-pages",
      label: "Page Budget",
      passed: false,
      message: `Rendered PDF is ${pageCount} pages, exceeding the ruleset limit of ${maxPages} ${maxPages === 1 ? "page" : "pages"}. Tighten bullet length, trim less-relevant older bullets, or compress earlier roles into earlierCareer.`,
      details: [
        `Current page count: ${pageCount}; ruleset maxPages: ${maxPages} (over by ${overflow} ${overflow === 1 ? "page" : "pages"}).`,
        "Tighten bullet length, trim less-relevant older bullets, or compress earlier roles into earlierCareer.",
      ],
    });
  }

  // 3. required-sections
  const requiredSections =
    params.ruleset.deterministicRules.requiredSections ?? [];
  const missingSections: string[] = [];

  for (const key of requiredSections) {
    if (key.startsWith("custom:")) {
      const hasCustom =
        validCv.customSections?.some(
          (section) => `custom:${section.id}` === key,
        ) ?? false;
      if (!hasCustom) {
        missingSections.push(key);
      }
    } else if (!isSectionPopulated(validCv, key as BuiltInSectionKey)) {
      missingSections.push(key);
    }
  }

  if (missingSections.length === 0) {
    checks.push({
      id: "required-sections",
      label: "Required Sections",
      passed: true,
      message:
        requiredSections.length > 0
          ? `All ${requiredSections.length} required sections are populated.`
          : "No required sections configured.",
      details: [],
    });
  } else {
    checks.push({
      id: "required-sections",
      label: "Required Sections",
      passed: false,
      message: `Missing required section(s): ${missingSections.join(", ")}.`,
      details: missingSections.map(
        (key) => `Required section "${key}" is missing or empty.`,
      ),
    });
  }

  // 4. strict-date-fidelity (only when enabled)
  if (params.ruleset.deterministicRules.strictDateFidelity === true) {
    const fidelityDetails: string[] = [];

    for (let i = 0; i < validCv.experience.length; i++) {
      const expRole = validCv.experience[i];
      if (!expRole) {
        continue;
      }

      const matched = matchExperienceRoleToVault(expRole, params.vaultRoles);
      if (!matched) {
        fidelityDetails.push(
          `Experience #${i + 1} ('${expRole.company}') does not match any role in career/roles/*.md`,
        );
        continue;
      }

      if (
        normalizeName(expRole.company) !==
        normalizeName(matched.frontmatter.company)
      ) {
        fidelityDetails.push(
          `Experience #${i + 1} ('${expRole.company}'): company does not match vault '${matched.frontmatter.company}'`,
        );
      }

      if (expRole.startDate !== matched.frontmatter.startDate) {
        fidelityDetails.push(
          `Experience #${i + 1} ('${expRole.company}'): startDate '${expRole.startDate}' does not match vault '${matched.frontmatter.startDate}'`,
        );
      }

      const cvEnd = expRole.endDate ?? undefined;
      const vaultEnd = matched.frontmatter.endDate ?? undefined;
      if (cvEnd !== vaultEnd) {
        fidelityDetails.push(
          `Experience #${i + 1} ('${expRole.company}'): endDate '${cvEnd ?? "present"}' does not match vault '${vaultEnd ?? "present"}'`,
        );
      }
    }

    if (params.vaultProfile) {
      const cvName = validCv.header.fullName.trim().toLowerCase();
      const profileName = params.vaultProfile.fullName.trim().toLowerCase();
      if (cvName !== profileName) {
        fidelityDetails.push(
          `Header fullName '${validCv.header.fullName}' does not match career/profile.yaml '${params.vaultProfile.fullName}'`,
        );
      }

      const cvEmail = validCv.header.contact.email.trim().toLowerCase();
      const profileEmail = params.vaultProfile.email.trim().toLowerCase();
      if (cvEmail !== profileEmail) {
        fidelityDetails.push(
          `Header email '${validCv.header.contact.email}' does not match career/profile.yaml '${params.vaultProfile.email}'`,
        );
      }
    }

    checks.push({
      id: "strict-date-fidelity",
      label: "Strict Date & Entity Fidelity",
      passed: fidelityDetails.length === 0,
      message:
        fidelityDetails.length === 0
          ? "All experience roles, dates, and header identity fields match the career vault."
          : `Found ${fidelityDetails.length} strict fidelity mismatch(es) against the career vault.`,
      details: fidelityDetails,
    });
  }

  return { pageCount, checks };
}
