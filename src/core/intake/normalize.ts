import type {
  BodyMode,
  EntryFrontmatter,
  ProposedEntryChange,
  ProposedRoleChange,
  VaultChangeSet,
} from "../../shared/schemas";
import {
  ensureUniqueSlug,
  slugify,
  suggestEntrySlug,
  suggestRoleSlug,
} from "../../shared/slug";

export interface ExistingVaultIds {
  roleIds: ReadonlySet<string>;
  entryIds: ReadonlySet<string>;
}

function sanitizeProposedId(
  proposedId: string,
  fallback: () => string,
): string {
  const trimmed = proposedId.trim();
  if (trimmed.length === 0) {
    return fallback();
  }
  const asciiAlnum = trimmed.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (!/[a-z0-9]/i.test(asciiAlnum)) {
    return fallback();
  }
  return slugify(trimmed);
}

/**
 * Deterministically normalizes an LLM-produced `VaultChangeSet` against the current vault:
 * 1. Sanitizes proposed role/entry IDs via `slugify` (with `suggestRoleSlug`/`suggestEntrySlug` fallbacks).
 * 2. Enforces create/update consistency against existing IDs and intra-batch creates,
 *    tracking role slug remappings so same-batch entries stay linked.
 * 3. Forces `bodyMode = "replace"` on any item whose final `action` is `"create"`.
 * 4. Filters entry `roleIds` against `existing.roleIds ∪ batchCreatedRoleIds`, dropping invalid IDs
 *    and recording an explanation in `entry.ambiguities`.
 * 5. Sets `frontmatter.needsRefinement = true` whenever an entry has non-empty `ambiguities`.
 */
export function normalizeChangeSet(
  raw: VaultChangeSet,
  existing: ExistingVaultIds,
): VaultChangeSet {
  const usedRoleIds = new Set<string>(existing.roleIds);
  const batchCreatedRoleIds = new Set<string>();
  const roleIdRemap = new Map<string, string>();

  const normalizedRoles: ProposedRoleChange[] = (raw.roles ?? []).map(
    (role) => {
      const sanitizedId = sanitizeProposedId(role.id, () =>
        suggestRoleSlug(role.frontmatter.startDate, role.frontmatter.company),
      );

      let action = role.action;
      let finalId = sanitizedId;

      if (action === "update" && !existing.roleIds.has(finalId)) {
        action = "create";
      }

      if (action === "create") {
        if (usedRoleIds.has(finalId)) {
          finalId = ensureUniqueSlug(finalId, usedRoleIds);
        }
        usedRoleIds.add(finalId);
        batchCreatedRoleIds.add(finalId);

        if (role.id !== finalId) {
          roleIdRemap.set(role.id, finalId);
        }
        if (sanitizedId !== finalId && !existing.roleIds.has(sanitizedId)) {
          roleIdRemap.set(sanitizedId, finalId);
        }
      }

      const bodyMode: BodyMode =
        action === "create" ? "replace" : (role.bodyMode ?? "replace");

      const ambiguities =
        role.ambiguities && role.ambiguities.length > 0
          ? [...role.ambiguities]
          : undefined;

      return {
        ...role,
        action,
        id: finalId,
        bodyMode,
        ...(ambiguities ? { ambiguities } : {}),
      };
    },
  );

  const validRoleIds = new Set<string>([
    ...existing.roleIds,
    ...batchCreatedRoleIds,
  ]);
  const usedEntryIds = new Set<string>(existing.entryIds);

  const normalizedEntries: ProposedEntryChange[] = (raw.entries ?? []).map(
    (entry) => {
      const sanitizedId = sanitizeProposedId(entry.id, () =>
        suggestEntrySlug(entry.frontmatter.title),
      );

      let action = entry.action;
      let finalId = sanitizedId;

      if (action === "update" && !existing.entryIds.has(finalId)) {
        action = "create";
      }

      if (action === "create") {
        if (usedEntryIds.has(finalId)) {
          finalId = ensureUniqueSlug(finalId, usedEntryIds);
        }
        usedEntryIds.add(finalId);
      }

      const bodyMode: BodyMode =
        action === "create" ? "replace" : (entry.bodyMode ?? "replace");

      const ambiguities = entry.ambiguities ? [...entry.ambiguities] : [];
      const rawRoleIds = entry.frontmatter.roleIds;
      const keptRoleIds: string[] = [];
      const seenRoleIds = new Set<string>();
      const droppedRoleIds: string[] = [];

      if (rawRoleIds && rawRoleIds.length > 0) {
        for (const rawRoleId of rawRoleIds) {
          const remapped =
            roleIdRemap.get(rawRoleId) ??
            (validRoleIds.has(rawRoleId) ? rawRoleId : undefined) ??
            roleIdRemap.get(slugify(rawRoleId)) ??
            (validRoleIds.has(slugify(rawRoleId))
              ? slugify(rawRoleId)
              : undefined);

          if (remapped && validRoleIds.has(remapped)) {
            if (!seenRoleIds.has(remapped)) {
              seenRoleIds.add(remapped);
              keptRoleIds.push(remapped);
            }
          } else {
            droppedRoleIds.push(rawRoleId);
          }
        }
      }

      if (droppedRoleIds.length > 0) {
        ambiguities.push(
          `Dropped invalid roleId(s) not found in vault or proposed roles: ${droppedRoleIds.join(", ")}`,
        );
      }

      const { roleIds: _ignoredRoleIds, ...restFrontmatter } =
        entry.frontmatter;
      const normalizedFrontmatter: EntryFrontmatter = {
        ...restFrontmatter,
        ...(keptRoleIds.length > 0 ? { roleIds: keptRoleIds } : {}),
        needsRefinement:
          ambiguities.length > 0 ? true : entry.frontmatter.needsRefinement,
      };

      return {
        ...entry,
        action,
        id: finalId,
        frontmatter: normalizedFrontmatter,
        bodyMode,
        ...(ambiguities.length > 0 ? { ambiguities } : {}),
      };
    },
  );

  return {
    ...(raw.profileUpdate ? { profileUpdate: raw.profileUpdate } : {}),
    roles: normalizedRoles,
    entries: normalizedEntries,
    ...(raw.notes !== undefined ? { notes: raw.notes } : {}),
  };
}
