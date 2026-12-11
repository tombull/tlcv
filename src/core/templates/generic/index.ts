import type { CvTemplate } from "../types";
import { GenericTemplate } from "./GenericTemplate";
import genericCss from "./generic.css?raw";

export const genericTemplate: CvTemplate = {
  id: "generic",
  name: "Generic",
  description:
    "Clean, print-safe single-column A4 CV template supporting all built-in sections, clarifiers, custom sections, and section ordering.",
  css: genericCss,
  Component: GenericTemplate,
};
