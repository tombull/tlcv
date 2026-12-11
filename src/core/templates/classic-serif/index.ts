import { GenericTemplate } from "../generic/GenericTemplate";
import type { CvTemplate } from "../types";
import classicSerifCss from "./classic-serif.css?raw";

export const classicSerifTemplate: CvTemplate = {
  id: "classic-serif",
  name: "Classic Serif",
  description:
    "Traditional editorial serif layout with centered header, double rule, small-caps headings, and warm charcoal tones.",
  css: classicSerifCss,
  Component: GenericTemplate,
};
