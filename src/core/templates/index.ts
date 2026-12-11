import { classicSerifTemplate } from "./classic-serif";
import { editorialSlateTemplate } from "./editorial-slate";
import { executiveNavyTemplate } from "./executive-navy";
import { genericTemplate } from "./generic";
import { swissGridTemplate } from "./swiss-grid";
import type { CvTemplate } from "./types";

const TEMPLATE_LIST: readonly CvTemplate[] = [
  genericTemplate,
  classicSerifTemplate,
  executiveNavyTemplate,
  swissGridTemplate,
  editorialSlateTemplate,
];

const TEMPLATE_BY_ID: ReadonlyMap<string, CvTemplate> = new Map(
  TEMPLATE_LIST.map((template) => [template.id, template]),
);

export function listTemplates(): CvTemplate[] {
  return [...TEMPLATE_LIST];
}

export function getTemplate(id: string): CvTemplate {
  const template = TEMPLATE_BY_ID.get(id);
  if (!template) {
    const available = TEMPLATE_LIST.map((t) => `"${t.id}"`).join(", ");
    throw new Error(
      `Unknown CV template "${id}". Available templates: ${available}.`,
    );
  }
  return template;
}

export {
  DEFAULT_SECTION_ORDER,
  isSectionPopulated,
  resolveSectionOrder,
} from "./order";
export type {
  CvTemplate,
  CvTemplateProps,
  RenderOptions,
  SectionDescriptor,
} from "./types";
