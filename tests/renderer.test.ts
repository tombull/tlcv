import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SECTION_ORDER,
  getTemplate,
  isSectionPopulated,
  listTemplates,
  resolveSectionOrder,
} from "../src/core/templates";
import { renderCvToHtml } from "../src/core/templates/render";
import { type CvDocument, CvDocumentSchema } from "../src/shared/schemas/cv";

const SAMPLE_CV_PATH = path.resolve(
  process.cwd(),
  "data.example/outputs/sample-full/cv.json",
);

function loadSampleCv(): CvDocument {
  const raw = JSON.parse(readFileSync(SAMPLE_CV_PATH, "utf-8"));
  return CvDocumentSchema.parse(raw);
}

function minimalCv(overrides: Partial<CvDocument> = {}): CvDocument {
  return {
    header: {
      fullName: "John Pretend",
      contact: {
        email: "john.pretend@example.com",
      },
    },
    experience: [
      {
        title: "Staff Placeholder Engineer",
        company: "Example Widget Corp",
        startDate: "2022-01",
        achievements: ["Delivered imaginary widget platform."],
      },
    ],
    ...overrides,
  };
}

describe("resolveSectionOrder", () => {
  it("uses DEFAULT_SECTION_ORDER followed by customSections when sectionOrder is omitted", () => {
    const sample = loadSampleCv();
    const { sectionOrder: _ignored, ...withoutOrder } = sample;
    const resolved = resolveSectionOrder(withoutOrder);
    const keys = resolved.map((d) => d.key);

    expect(keys).toEqual([
      ...DEFAULT_SECTION_ORDER,
      "custom:point-of-view",
      "custom:user-manual",
      "custom:artifacts",
      "custom:anti-cv",
      "custom:side-quests",
      "custom:speaking",
    ]);
  });

  it("respects explicit sectionOrder with interleaved custom:<id> sections", () => {
    const sample = loadSampleCv();
    const resolved = resolveSectionOrder(sample);
    const keys = resolved.map((d) => d.key);

    expect(keys).toEqual(sample.sectionOrder);
    expect(resolved[1]).toMatchObject({
      kind: "custom",
      key: "custom:point-of-view",
    });
    expect(resolved[3]).toEqual({
      kind: "builtin",
      key: "experience",
    });
  });

  it("appends populated sections omitted from sectionOrder in default order", () => {
    const cv = minimalCv({
      summary: { text: "Brief summary." },
      skills: { groups: [{ category: "Langs", items: ["TypeScript"] }] },
      education: [{ degree: "BSc", institution: "University of Exampletown" }],
      customSections: [
        { id: "notes", heading: "Notes", kind: "list", items: ["One"] },
        { id: "pov", heading: "POV", kind: "prose", body: "Simplicity wins." },
      ],
      sectionOrder: ["custom:pov", "education"],
    });

    const keys = resolveSectionOrder(cv).map((d) => d.key);
    expect(keys).toEqual([
      "custom:pov",
      "education",
      "summary",
      "skills",
      "experience",
      "custom:notes",
    ]);
  });

  it("ignores duplicate keys, unknown keys, and unpopulated sections", () => {
    const cv = minimalCv({
      summary: {},
      projects: [],
      customSections: [
        {
          id: "speaking",
          heading: "Speaking",
          kind: "list",
          items: ["ExampleConf"],
        },
      ],
      sectionOrder: [
        "summary",
        "projects",
        "education",
        "custom:missing",
        "not-a-section" as "summary",
        "experience",
        "experience",
        "custom:speaking",
        "custom:speaking",
      ],
    });

    expect(isSectionPopulated(cv, "summary")).toBe(false);
    expect(isSectionPopulated(cv, "projects")).toBe(false);
    expect(isSectionPopulated(cv, "experience")).toBe(true);

    const keys = resolveSectionOrder(cv).map((d) => d.key);
    expect(keys).toEqual(["experience", "custom:speaking"]);
  });
});

describe("template registry", () => {
  it("lists and resolves all 5 built-in templates", () => {
    const templates = listTemplates();
    expect(templates.map((t) => t.id)).toEqual([
      "generic",
      "classic-serif",
      "executive-navy",
      "swiss-grid",
      "editorial-slate",
    ]);

    for (const tpl of templates) {
      const resolved = getTemplate(tpl.id);
      expect(resolved.id).toBe(tpl.id);
      expect(resolved.name.length).toBeGreaterThan(0);
      expect(resolved.description.length).toBeGreaterThan(0);
      expect(resolved.css).toContain("@page");
      expect(resolved.css).toContain(".cv-page");
    }
  });

  it("throws a descriptive error for unknown template ids", () => {
    expect(() => getTemplate("nonexistent")).toThrow(
      /Unknown CV template "nonexistent"/,
    );
  });
});

describe("renderCvToHtml", () => {
  it("produces byte-identical deterministic HTML across repeated calls", () => {
    const sample = loadSampleCv();
    const html1 = renderCvToHtml(sample);
    const html2 = renderCvToHtml(sample);

    expect(html1).toBe(html2);
    expect(html1.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html1).toContain("<title>Samantha Example — CV</title>");
  });

  it("renders all built-in sections, formatted dates, clarifiers, and footerNote", () => {
    const sample = loadSampleCv();
    const html = renderCvToHtml(sample);

    // Header & contact links
    expect(html).toContain("Samantha Example");
    expect(html).toContain(
      "Chief Widget Architect &amp; Fictional Systems Leader",
    );
    expect(html).toContain("samantha.example@example.com");
    expect(html).toContain('href="https://example.com/samantha-code"');
    expect(html).toContain("Right to work across Exampleland &amp; Sampleton");

    // Built-in sections
    expect(html).toContain("Professional Summary");
    expect(html).toContain("Core Skills &amp; Competencies");
    expect(html).toContain("Experience");
    expect(html).toContain("Earlier Career");
    expect(html).toContain("Selected Projects &amp; Advisory");
    expect(html).toContain("Education");
    expect(html).toContain("Certifications &amp; Awards");

    // Formatted experience dates (formatDateRange)
    expect(html).toContain("Mar 2021 – Present");
    expect(html).toContain("Jun 2015 – Feb 2021");

    // Clarifiers & date notes
    expect(html).toContain("(2021–2022 contract, 2022–present perm)");
    expect(html).toContain("Acquired by MegaPlaceholder Holdings in 2024");
    expect(html).toContain(
      "Independent example project developed outside employer hours.",
    );
    expect(html).toContain("Renewed 2023; originally certified 2019.");

    // Footer note
    expect(html).toContain("cv-footer-note");
    expect(html).toContain(
      "Fictional references and extended 25-year sample portfolio available on request.",
    );
  });

  it("renders all 4 customSections kinds (prose, keyValue, cards, list) in sectionOrder", () => {
    const sample = loadSampleCv();
    const html = renderCvToHtml(sample);

    // prose
    expect(html).toContain('data-section-key="custom:point-of-view"');
    expect(html).toContain("cv-prose-block");
    expect(html).toContain("cv-prose-quote");

    // keyValue
    expect(html).toContain('data-section-key="custom:user-manual"');
    expect(html).toContain("cv-kv-grid");
    expect(html).toContain("Communication");

    // cards (including badge, url, takeawayLabel + takeaway)
    expect(html).toContain('data-section-key="custom:artifacts"');
    expect(html).toContain("cv-card-list");
    expect(html).toContain("Architecture Write-up");
    expect(html).toContain('data-section-key="custom:anti-cv"');
    expect(html).toContain("Lesson:");
    expect(html).toContain("Verify the actual business cost");

    // list
    expect(html).toContain('data-section-key="custom:speaking"');
    expect(html).toContain("ExampleConf Sampleton, MockDev");

    // Verify interleaved section order in rendered HTML
    const summaryPos = html.indexOf('data-section-key="summary"');
    const povPos = html.indexOf('data-section-key="custom:point-of-view"');
    const skillsPos = html.indexOf('data-section-key="skills"');
    const expPos = html.indexOf('data-section-key="experience"');
    const artifactsPos = html.indexOf('data-section-key="custom:artifacts"');
    const projectsPos = html.indexOf('data-section-key="projects"');

    expect(summaryPos).toBeGreaterThan(-1);
    expect(summaryPos).toBeLessThan(povPos);
    expect(povPos).toBeLessThan(skillsPos);
    expect(skillsPos).toBeLessThan(expPos);
    expect(expPos).toBeLessThan(artifactsPos);
    expect(artifactsPos).toBeLessThan(projectsPos);
  });

  it("toggles schema annotations cleanly via showSchema option", () => {
    const sample = loadSampleCv();
    const cleanHtml = renderCvToHtml(sample, "generic", { showSchema: false });
    const schemaHtml = renderCvToHtml(sample, "generic", { showSchema: true });

    expect(cleanHtml).not.toContain('class="show-schema"');
    expect(cleanHtml).not.toContain('class="schema-order-box"');
    expect(cleanHtml).not.toContain('class="tag tag-req"');
    expect(cleanHtml).not.toContain('class="tag tag-opt"');

    expect(schemaHtml).toContain('<body class="show-schema">');
    expect(schemaHtml).toContain('class="schema-order-box"');
    expect(schemaHtml).toContain('class="tag tag-req"');
    expect(schemaHtml).toContain('class="tag tag-opt"');
    expect(schemaHtml).toContain("REQ header.fullName");
    expect(schemaHtml).toContain("OPT sectionOrder[]");
  });

  it("escapes special HTML characters in the document title", () => {
    const cv = minimalCv({
      header: {
        fullName: 'Fictional <"Example"> & Co',
        contact: { email: "fictional@example.com" },
      },
    });
    const html = renderCvToHtml(cv);
    expect(html).toContain(
      "<title>Fictional &lt;&quot;Example&quot;&gt; &amp; Co — CV</title>",
    );
  });

  it("renders every registered template deterministically with distinct CSS and schema overlay support", () => {
    const sample = loadSampleCv();
    const templates = listTemplates();
    const renderedStyles = new Set<string>();

    for (const tpl of templates) {
      const html1 = renderCvToHtml(sample, tpl.id);
      const html2 = renderCvToHtml(sample, tpl.id);
      expect(html1).toBe(html2);
      expect(html1).toContain("Samantha Example");
      expect(html1).toContain('data-section-key="custom:point-of-view"');
      expect(html1).toContain(".schema-order-box");
      expect(html1).not.toContain('<body class="show-schema">');

      const withSchema = renderCvToHtml(sample, tpl.id, { showSchema: true });
      expect(withSchema).toContain('<body class="show-schema">');
      expect(withSchema).toContain("REQ header.fullName");

      renderedStyles.add(tpl.css);
    }

    expect(renderedStyles.size).toBe(templates.length);
  });

  it("throws when rendering with an unknown template id", () => {
    const cv = minimalCv();
    expect(() => renderCvToHtml(cv, "missing-template")).toThrow(
      /Unknown CV template "missing-template"/,
    );
  });
});
