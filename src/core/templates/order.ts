import type {
  BuiltInSectionKey,
  CustomSection,
  CvDocument,
} from "../../shared/schemas/cv";
import type { SectionDescriptor } from "./types";

export const DEFAULT_SECTION_ORDER = [
  "summary",
  "skills",
  "experience",
  "earlierCareer",
  "projects",
  "education",
  "certifications",
] as const;

const BUILT_IN_KEY_SET: ReadonlySet<string> = new Set(DEFAULT_SECTION_ORDER);

export function isSectionPopulated(
  cv: CvDocument,
  key: BuiltInSectionKey,
): boolean {
  switch (key) {
    case "summary":
      return Boolean(
        cv.summary &&
          (cv.summary.text ||
            (cv.summary.highlights && cv.summary.highlights.length > 0)),
      );
    case "skills":
      return Boolean(cv.skills && cv.skills.groups.length > 0);
    case "experience":
      return cv.experience.length > 0;
    case "earlierCareer":
      return Boolean(cv.earlierCareer && cv.earlierCareer.roles.length > 0);
    case "projects":
      return Boolean(cv.projects && cv.projects.length > 0);
    case "education":
      return Boolean(cv.education && cv.education.length > 0);
    case "certifications":
      return Boolean(cv.certifications && cv.certifications.length > 0);
  }
}

export function resolveSectionOrder(cv: CvDocument): SectionDescriptor[] {
  const customByKey = new Map<`custom:${string}`, CustomSection>();
  for (const section of cv.customSections ?? []) {
    const key: `custom:${string}` = `custom:${section.id}`;
    if (!customByKey.has(key)) {
      customByKey.set(key, section);
    }
  }

  const emitted = new Set<string>();
  const descriptors: SectionDescriptor[] = [];

  for (const rawKey of cv.sectionOrder ?? []) {
    if (emitted.has(rawKey)) {
      continue;
    }

    if (BUILT_IN_KEY_SET.has(rawKey)) {
      const builtInKey = rawKey as BuiltInSectionKey;
      if (isSectionPopulated(cv, builtInKey)) {
        descriptors.push({ kind: "builtin", key: builtInKey });
        emitted.add(builtInKey);
      }
      continue;
    }

    if (rawKey.startsWith("custom:")) {
      const customKey = rawKey as `custom:${string}`;
      const section = customByKey.get(customKey);
      if (section) {
        descriptors.push({ kind: "custom", key: customKey, section });
        emitted.add(customKey);
      }
    }
  }

  for (const key of DEFAULT_SECTION_ORDER) {
    if (!emitted.has(key) && isSectionPopulated(cv, key)) {
      descriptors.push({ kind: "builtin", key });
      emitted.add(key);
    }
  }

  for (const section of cv.customSections ?? []) {
    const key: `custom:${string}` = `custom:${section.id}`;
    if (!emitted.has(key)) {
      descriptors.push({ kind: "custom", key, section });
      emitted.add(key);
    }
  }

  return descriptors;
}
