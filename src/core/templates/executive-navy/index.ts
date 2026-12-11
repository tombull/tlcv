import { GenericTemplate } from "../generic/GenericTemplate";
import type { CvTemplate } from "../types";
import executiveNavyCss from "./executive-navy.css?raw";

export const executiveNavyTemplate: CvTemplate = {
  id: "executive-navy",
  name: "Executive Navy",
  description:
    "Compact corporate executive style with a deep navy accent bar, structured two-column header band, and crisp scannable hierarchy.",
  css: executiveNavyCss,
  Component: GenericTemplate,
};
