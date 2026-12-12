const MAX_SLUG_LENGTH = 80;
const FALLBACK_SLUG = "item";

export function slugify(input: string): string {
  const normalized = input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const truncated = normalized.slice(0, MAX_SLUG_LENGTH).replace(/-+$/g, "");
  return truncated.length > 0 ? truncated : FALLBACK_SLUG;
}

export function suggestRoleSlug(startDate: string, company: string): string {
  const companySlug = slugify(company);
  const yearMatch = /^(\d{4})/.exec(startDate.trim());
  if (!yearMatch?.[1]) {
    return companySlug;
  }
  return slugify(`${yearMatch[1]}-${companySlug}`);
}

export function suggestEntrySlug(title: string): string {
  return slugify(title);
}

export function ensureUniqueSlug(
  baseSlug: string,
  existingIds: ReadonlySet<string>,
): string {
  if (!existingIds.has(baseSlug)) {
    return baseSlug;
  }
  let suffix = 2;
  while (existingIds.has(`${baseSlug}-${suffix}`)) {
    suffix += 1;
  }
  return `${baseSlug}-${suffix}`;
}
