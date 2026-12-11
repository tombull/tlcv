import { z } from "zod";
import {
  CertificationItemSchema,
  EducationItemSchema,
  LinkSchema,
  PartialDateSchema,
  SkillGroupSchema,
  SlugSchema,
} from "./common";

export const BUILT_IN_SECTION_KEYS = [
  "summary",
  "skills",
  "experience",
  "earlierCareer",
  "projects",
  "education",
  "certifications",
] as const;

export const BuiltInSectionKeySchema = z.enum(BUILT_IN_SECTION_KEYS);

export const CUSTOM_SECTION_KEY_REGEX = /^custom:[a-z0-9-]+$/;

export const CustomSectionKeySchema = z
  .string()
  .regex(CUSTOM_SECTION_KEY_REGEX, "Expected custom:<slug>");

export const SectionOrderKeySchema = z.union([
  BuiltInSectionKeySchema,
  CustomSectionKeySchema,
]);

export const CvContactSchema = z.object({
  email: z.email(),
  phone: z.string().min(1).optional(),
  location: z.string().min(1).optional(),
  links: z.array(LinkSchema).optional(),
});

export const CvHeaderSchema = z.object({
  fullName: z.string().min(1),
  headline: z.string().min(1).optional(),
  contact: CvContactSchema,
  note: z.string().min(1).optional(),
});

export const CvSummarySchema = z.object({
  text: z.string().min(1).optional(),
  highlights: z.array(z.string().min(1)).optional(),
});

export const CvSkillsSchema = z.object({
  groups: z.array(SkillGroupSchema).min(1),
});

export const CvExperienceRoleSchema = z.object({
  title: z.string().min(1),
  company: z.string().min(1),
  startDate: PartialDateSchema,
  endDate: PartialDateSchema.optional(),
  dateNote: z.string().min(1).optional(),
  location: z.string().min(1).optional(),
  companyContext: z.string().min(1).optional(),
  note: z.string().min(1).optional(),
  summary: z.string().min(1).optional(),
  achievements: z.array(z.string().min(1)).min(1),
  technologies: z.array(z.string().min(1)).optional(),
});

export const CvEarlierCareerRoleSchema = z.object({
  title: z.string().min(1),
  company: z.string().min(1),
  dateRange: z.string().min(1),
  note: z.string().min(1).optional(),
});

export const CvEarlierCareerSchema = z.object({
  intro: z.string().min(1).optional(),
  roles: z.array(CvEarlierCareerRoleSchema).min(1),
});

export const CvProjectSchema = z.object({
  name: z.string().min(1),
  role: z.string().min(1).optional(),
  dateRange: z.string().min(1).optional(),
  description: z.string().min(1),
  url: z.url().optional(),
  highlights: z.array(z.string().min(1)).optional(),
  note: z.string().min(1).optional(),
});

const customSectionBase = {
  id: SlugSchema,
  heading: z.string().min(1),
  intro: z.string().min(1).optional(),
};

export const CustomProseSectionSchema = z.object({
  ...customSectionBase,
  kind: z.literal("prose"),
  pullQuote: z.string().min(1).optional(),
  body: z.string().min(1),
});

export const CustomKeyValueEntrySchema = z.object({
  label: z.string().min(1),
  value: z.string().min(1),
});

export const CustomKeyValueSectionSchema = z.object({
  ...customSectionBase,
  kind: z.literal("keyValue"),
  entries: z.array(CustomKeyValueEntrySchema).min(1),
});

export const CustomCardEntrySchema = z.object({
  title: z.string().min(1),
  badge: z.string().min(1).optional(),
  url: z.url().optional(),
  summary: z.string().min(1),
  takeawayLabel: z.string().min(1).optional(),
  takeaway: z.string().min(1).optional(),
});

export const CustomCardsSectionSchema = z.object({
  ...customSectionBase,
  kind: z.literal("cards"),
  entries: z.array(CustomCardEntrySchema).min(1),
});

export const CustomListSectionSchema = z.object({
  ...customSectionBase,
  kind: z.literal("list"),
  items: z.array(z.string().min(1)).min(1),
});

export const CustomSectionSchema = z.discriminatedUnion("kind", [
  CustomProseSectionSchema,
  CustomKeyValueSectionSchema,
  CustomCardsSectionSchema,
  CustomListSectionSchema,
]);

export const CvDocumentSchema = z
  .object({
    header: CvHeaderSchema,
    summary: CvSummarySchema.optional(),
    skills: CvSkillsSchema.optional(),
    experience: z.array(CvExperienceRoleSchema).min(1),
    earlierCareer: CvEarlierCareerSchema.optional(),
    projects: z.array(CvProjectSchema).optional(),
    education: z.array(EducationItemSchema).optional(),
    certifications: z.array(CertificationItemSchema).optional(),
    customSections: z.array(CustomSectionSchema).optional(),
    sectionOrder: z.array(SectionOrderKeySchema).optional(),
    footerNote: z.string().min(1).optional(),
  })
  .superRefine((doc, ctx) => {
    if (!doc.customSections) {
      return;
    }

    const seen = new Set<string>();
    for (let i = 0; i < doc.customSections.length; i++) {
      const section = doc.customSections[i];
      if (!section) {
        continue;
      }
      if (seen.has(section.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["customSections", i, "id"],
          message: `Duplicate custom section id "${section.id}"`,
        });
      } else {
        seen.add(section.id);
      }
    }
  });

export type BuiltInSectionKey = z.infer<typeof BuiltInSectionKeySchema>;
export type CustomSectionKey = z.infer<typeof CustomSectionKeySchema>;
export type SectionOrderKey = z.infer<typeof SectionOrderKeySchema>;
export type CvContact = z.infer<typeof CvContactSchema>;
export type CvHeader = z.infer<typeof CvHeaderSchema>;
export type CvSummary = z.infer<typeof CvSummarySchema>;
export type CvSkills = z.infer<typeof CvSkillsSchema>;
export type CvExperienceRole = z.infer<typeof CvExperienceRoleSchema>;
export type CvEarlierCareerRole = z.infer<typeof CvEarlierCareerRoleSchema>;
export type CvEarlierCareer = z.infer<typeof CvEarlierCareerSchema>;
export type CvProject = z.infer<typeof CvProjectSchema>;
export type CustomProseSection = z.infer<typeof CustomProseSectionSchema>;
export type CustomKeyValueEntry = z.infer<typeof CustomKeyValueEntrySchema>;
export type CustomKeyValueSection = z.infer<typeof CustomKeyValueSectionSchema>;
export type CustomCardEntry = z.infer<typeof CustomCardEntrySchema>;
export type CustomCardsSection = z.infer<typeof CustomCardsSectionSchema>;
export type CustomListSection = z.infer<typeof CustomListSectionSchema>;
export type CustomSection = z.infer<typeof CustomSectionSchema>;
export type CvDocument = z.infer<typeof CvDocumentSchema>;
