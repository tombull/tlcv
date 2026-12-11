import { GenericTemplate } from "../generic/GenericTemplate";
import type { CvTemplate } from "../types";
import editorialSlateCss from "./editorial-slate.css?raw";

export const editorialSlateTemplate: CvTemplate = {
  id: "editorial-slate",
  name: "Editorial Slate",
  description:
    "Refined editorial pairing of Georgia serif headings with humanist sans-serif body, muted slate-teal accents, and vertical role rails.",
  css: editorialSlateCss,
  Component: GenericTemplate,
};
