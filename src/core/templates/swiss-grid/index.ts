import { GenericTemplate } from "../generic/GenericTemplate";
import type { CvTemplate } from "../types";
import swissGridCss from "./swiss-grid.css?raw";

export const swissGridTemplate: CvTemplate = {
  id: "swiss-grid",
  name: "Swiss Grid",
  description:
    "Minimalist International Typographic Style with monochrome hairlines, monospace dates, and a two-column left-rail section grid.",
  css: swissGridCss,
  Component: GenericTemplate,
};
