import type {
  CertificationItem,
  EducationItem,
  Link,
  SkillGroup,
} from "./schemas/common";
import type { BodyMode, ProfilePatch } from "./schemas/intake";
import { type Profile, ProfileSchema } from "./schemas/vault";

export interface ProfileMergeResult {
  merged: Partial<Profile>;
  complete: boolean;
  profile?: Profile;
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase();
}

function mergeLinks(
  existing: readonly Link[] | undefined,
  incoming: readonly Link[] | undefined,
): Link[] | undefined {
  if (existing === undefined && incoming === undefined) {
    return undefined;
  }
  const seen = new Set<string>();
  const result: Link[] = [];

  for (const item of [...(existing ?? []), ...(incoming ?? [])]) {
    const key = normalizeKey(item.url);
    if (!seen.has(key)) {
      seen.add(key);
      result.push({ ...item });
    }
  }
  return result;
}

function mergeEducation(
  existing: readonly EducationItem[] | undefined,
  incoming: readonly EducationItem[] | undefined,
): EducationItem[] | undefined {
  if (existing === undefined && incoming === undefined) {
    return undefined;
  }
  const seen = new Set<string>();
  const result: EducationItem[] = [];

  for (const item of [...(existing ?? []), ...(incoming ?? [])]) {
    const key = `${normalizeKey(item.degree)}|${normalizeKey(item.institution)}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push({ ...item });
    }
  }
  return result;
}

function mergeCertifications(
  existing: readonly CertificationItem[] | undefined,
  incoming: readonly CertificationItem[] | undefined,
): CertificationItem[] | undefined {
  if (existing === undefined && incoming === undefined) {
    return undefined;
  }
  const seen = new Set<string>();
  const result: CertificationItem[] = [];

  for (const item of [...(existing ?? []), ...(incoming ?? [])]) {
    const key = `${normalizeKey(item.name)}|${normalizeKey(item.issuer ?? "")}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push({ ...item });
    }
  }
  return result;
}

function mergeSkills(
  existing: readonly SkillGroup[] | undefined,
  incoming: readonly SkillGroup[] | undefined,
): SkillGroup[] | undefined {
  if (existing === undefined && incoming === undefined) {
    return undefined;
  }
  const byCategory = new Map<
    string,
    { category: string; items: string[]; seenItems: Set<string> }
  >();
  const order: string[] = [];

  for (const group of [...(existing ?? []), ...(incoming ?? [])]) {
    const catKey = normalizeKey(group.category);
    let bucket = byCategory.get(catKey);
    if (!bucket) {
      bucket = {
        category: group.category,
        items: [],
        seenItems: new Set<string>(),
      };
      byCategory.set(catKey, bucket);
      order.push(catKey);
    }

    for (const item of group.items) {
      const itemKey = normalizeKey(item);
      if (!bucket.seenItems.has(itemKey)) {
        bucket.seenItems.add(itemKey);
        bucket.items.push(item);
      }
    }
  }

  return order.flatMap((catKey) => {
    const bucket = byCategory.get(catKey);
    if (!bucket) {
      return [];
    }
    return [{ category: bucket.category, items: bucket.items }];
  });
}

export function mergeProfilePatch(
  existing: Profile | null,
  patch: ProfilePatch,
): ProfileMergeResult {
  const merged: Partial<Profile> = {};

  const fullName =
    patch.fullName !== undefined ? patch.fullName : existing?.fullName;
  if (fullName !== undefined) {
    merged.fullName = fullName;
  }

  const email = patch.email !== undefined ? patch.email : existing?.email;
  if (email !== undefined) {
    merged.email = email;
  }

  const phone = patch.phone !== undefined ? patch.phone : existing?.phone;
  if (phone !== undefined) {
    merged.phone = phone;
  }

  const location =
    patch.location !== undefined ? patch.location : existing?.location;
  if (location !== undefined) {
    merged.location = location;
  }

  const note = patch.note !== undefined ? patch.note : existing?.note;
  if (note !== undefined) {
    merged.note = note;
  }

  const links = mergeLinks(existing?.links, patch.links);
  if (links !== undefined) {
    merged.links = links;
  }

  const education = mergeEducation(existing?.education, patch.education);
  if (education !== undefined) {
    merged.education = education;
  }

  const certifications = mergeCertifications(
    existing?.certifications,
    patch.certifications,
  );
  if (certifications !== undefined) {
    merged.certifications = certifications;
  }

  const skills = mergeSkills(existing?.skills, patch.skills);
  if (skills !== undefined) {
    merged.skills = skills;
  }

  const parsed = ProfileSchema.safeParse(merged);
  if (parsed.success) {
    return {
      merged,
      complete: true,
      profile: parsed.data,
    };
  }

  return {
    merged,
    complete: false,
  };
}

export function resolveUpdatedBody(
  existingBody: string,
  incomingBody: string,
  bodyMode: BodyMode,
): string {
  if (bodyMode === "replace") {
    return incomingBody;
  }
  if (existingBody.trim().length === 0) {
    return incomingBody;
  }
  if (incomingBody.trim().length === 0) {
    return existingBody;
  }
  return `${existingBody.trimEnd()}\n\n${incomingBody.trimStart()}`;
}
