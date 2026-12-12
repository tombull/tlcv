import { z } from "zod";
import { SlugSchema } from "./common";
import {
  EntryFrontmatterSchema,
  ProfileSchema,
  RoleFrontmatterSchema,
} from "./vault";

export const ProfilePatchSchema = ProfileSchema.partial();

export const ProposedProfileChangeSchema = z.object({
  summary: z.string().min(1),
  patch: ProfilePatchSchema,
  ambiguities: z.array(z.string().min(1)).optional(),
});

export const BodyModeSchema = z.enum(["replace", "append"]).default("replace");

export const ProposedRoleChangeSchema = z.object({
  action: z.enum(["create", "update"]),
  id: SlugSchema,
  frontmatter: RoleFrontmatterSchema,
  bodyMode: BodyModeSchema,
  body: z.string(),
  rationale: z.string().min(1),
  ambiguities: z.array(z.string().min(1)).optional(),
});

export const ProposedEntryChangeSchema = z.object({
  action: z.enum(["create", "update"]),
  id: SlugSchema,
  frontmatter: EntryFrontmatterSchema,
  bodyMode: BodyModeSchema,
  body: z.string(),
  rationale: z.string().min(1),
  ambiguities: z.array(z.string().min(1)).optional(),
});

export const VaultChangeSetSchema = z.object({
  profileUpdate: ProposedProfileChangeSchema.optional(),
  roles: z.array(ProposedRoleChangeSchema).default([]),
  entries: z.array(ProposedEntryChangeSchema).default([]),
  notes: z.string().optional(),
});

export const ApplyRoleChangeSchema = z.object({
  action: z.enum(["create", "update"]),
  id: SlugSchema,
  frontmatter: RoleFrontmatterSchema,
  bodyMode: z.enum(["replace", "append"]).optional(),
  body: z.string(),
});

export const ApplyEntryChangeSchema = z.object({
  action: z.enum(["create", "update"]),
  id: SlugSchema,
  frontmatter: EntryFrontmatterSchema,
  bodyMode: z.enum(["replace", "append"]).optional(),
  body: z.string(),
});

export const ApplyVaultChangesRequestSchema = z.object({
  profile: ProfileSchema.optional(),
  roles: z.array(ApplyRoleChangeSchema).optional(),
  entries: z.array(ApplyEntryChangeSchema).optional(),
});

export type ProfilePatch = z.infer<typeof ProfilePatchSchema>;
export type ProposedProfileChange = z.infer<typeof ProposedProfileChangeSchema>;
export type BodyMode = z.infer<typeof BodyModeSchema>;
export type ProposedRoleChange = z.infer<typeof ProposedRoleChangeSchema>;
export type ProposedEntryChange = z.infer<typeof ProposedEntryChangeSchema>;
export type VaultChangeSet = z.infer<typeof VaultChangeSetSchema>;
export type ApplyRoleChange = z.infer<typeof ApplyRoleChangeSchema>;
export type ApplyEntryChange = z.infer<typeof ApplyEntryChangeSchema>;
export type ApplyVaultChangesRequest = z.infer<
  typeof ApplyVaultChangesRequestSchema
>;
