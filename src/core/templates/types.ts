import type { ComponentType } from "react";
import type {
  BuiltInSectionKey,
  CustomSection,
  CvDocument,
} from "../../shared/schemas/cv";

export interface RenderOptions {
  showSchema?: boolean;
}

export interface CvTemplateProps {
  cv: CvDocument;
  showSchema?: boolean;
}

export interface CvTemplate {
  id: string;
  name: string;
  description: string;
  css: string;
  Component: ComponentType<CvTemplateProps>;
}

export type SectionDescriptor =
  | { kind: "builtin"; key: BuiltInSectionKey }
  | { kind: "custom"; key: `custom:${string}`; section: CustomSection };
