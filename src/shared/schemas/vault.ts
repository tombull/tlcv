import { z } from "zod";
import {
  CertificationItemSchema,
  EducationItemSchema,
  LinkSchema,
  PartialDateSchema,
  SkillGroupSchema,
} from "./common";

export const ProfileSchema = z.object({
  fullName: z.string().min(1),
  email: z.email(),
  phone: z.string().min(1).optional(),
  location: z.string().min(1).optional(),
  links: z.array(LinkSchema).optional(),
  note: z.string().min(1).optional(),
  education: z.array(EducationItemSchema).optional(),
  certifications: z.array(CertificationItemSchema).optional(),
  skills: z.array(SkillGroupSchema).optional(),
});

export const RoleFrontmatterSchema = z.object({
  company: z.string().min(1),
  title: z.string().min(1),
  startDate: PartialDateSchema,
  endDate: PartialDateSchema.optional(),
  dateNote: z.string().min(1).optional(),
  location: z.string().min(1).optional(),
  companyContext: z.string().min(1).optional(),
  note: z.string().min(1).optional(),
  skills: z.array(z.string().min(1)).optional(),
  tags: z.array(z.string().min(1)).optional(),
});

export const ENTRY_KINDS = [
  "anecdote",
  "project",
  "achievement",
  "skill-cluster",
  "artifact",
  "failure",
  "side-quest",
  "note",
] as const;

export const EntryKindSchema = z.enum(ENTRY_KINDS);

export const EntryFrontmatterSchema = z.object({
  title: z.string().min(1),
  kind: EntryKindSchema.optional(),
  roleIds: z.array(z.string().min(1)).optional(),
  dateFuzzy: z.string().min(1).optional(),
  tags: z.array(z.string().min(1)).optional(),
  url: z.url().optional(),
  needsRefinement: z.boolean().default(false),
});

export type Profile = z.infer<typeof ProfileSchema>;
export type RoleFrontmatter = z.infer<typeof RoleFrontmatterSchema>;
export type RoleRecord = {
  id: string;
  frontmatter: RoleFrontmatter;
  body: string;
};
export type EntryKind = z.infer<typeof EntryKindSchema>;
export type EntryFrontmatter = z.infer<typeof EntryFrontmatterSchema>;
export type EntryRecord = {
  id: string;
  frontmatter: EntryFrontmatter;
  body: string;
};
