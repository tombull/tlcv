import { z } from "zod";
import type { CvDocument } from "./cv";

export const OutputMetaSchema = z.object({
  title: z.string().min(1),
  rulesetId: z.string().min(1),
  templateId: z.string().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  notes: z.string().min(1).optional(),
});

export type OutputMeta = z.infer<typeof OutputMetaSchema>;
export type SavedOutput = {
  slug: string;
  cv: CvDocument;
  meta: OutputMeta;
  request: string;
};
