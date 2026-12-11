import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CvDocument } from "../../shared/schemas/cv";
import { getTemplate } from "./index";
import schemaOverlayCss from "./schema-overlay.css?raw";
import type { RenderOptions } from "./types";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderCvToHtml(
  cv: CvDocument,
  templateId = "generic",
  opts: RenderOptions = {},
): string {
  const template = getTemplate(templateId);
  const showSchema = opts.showSchema ?? false;
  const markup = renderToStaticMarkup(
    createElement(template.Component, { cv, showSchema }),
  );
  const title = escapeHtml(`${cv.header.fullName} — CV`);
  const bodyAttr = showSchema ? ' class="show-schema"' : "";

  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${title}</title><style>${template.css}\n${schemaOverlayCss}</style></head><body${bodyAttr}>${markup}</body></html>`;
}
