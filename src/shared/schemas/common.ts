import { z } from "zod";

export const PARTIAL_DATE_REGEX = /^\d{4}(-(0[1-9]|1[0-2]))?$/;
export const SLUG_REGEX = /^[a-z0-9-]+$/;

export const PartialDateSchema = z
  .string()
  .regex(PARTIAL_DATE_REGEX, "Expected YYYY or YYYY-MM (month 01-12)");

export const SlugSchema = z
  .string()
  .regex(SLUG_REGEX, "Expected lowercase slug (a-z, 0-9, hyphens)");

export const LinkSchema = z.object({
  label: z.string().min(1),
  url: z.url(),
});

export const SkillGroupSchema = z.object({
  category: z.string().min(1),
  items: z.array(z.string().min(1)).min(1),
});

export const EducationItemSchema = z.object({
  degree: z.string().min(1),
  institution: z.string().min(1),
  dateRange: z.string().min(1).optional(),
  details: z.string().min(1).optional(),
});

export const CertificationItemSchema = z.object({
  name: z.string().min(1),
  issuer: z.string().min(1).optional(),
  date: z.string().min(1).optional(),
  note: z.string().min(1).optional(),
});

export type PartialDate = z.infer<typeof PartialDateSchema>;
export type Slug = z.infer<typeof SlugSchema>;
export type Link = z.infer<typeof LinkSchema>;
export type SkillGroup = z.infer<typeof SkillGroupSchema>;
export type EducationItem = z.infer<typeof EducationItemSchema>;
export type CertificationItem = z.infer<typeof CertificationItemSchema>;
