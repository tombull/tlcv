import { Fragment } from "react";
import { formatDateRange } from "../../../shared/dates.js";
import type {
  BuiltInSectionKey,
  CustomSection,
  CvDocument,
} from "../../../shared/schemas/cv";
import { resolveSectionOrder } from "../order";
import type { CvTemplateProps } from "../types";

function formatUrlDisplay(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

function SchemaTag({
  kind,
  label,
  show,
}: {
  kind: "req" | "opt";
  label: string;
  show: boolean;
}) {
  if (!show) {
    return null;
  }
  return (
    <span className={kind === "req" ? "tag tag-req" : "tag tag-opt"}>
      {label}
    </span>
  );
}

function renderBuiltInSection(
  cv: CvDocument,
  key: BuiltInSectionKey,
  showSchema: boolean,
) {
  switch (key) {
    case "summary": {
      const summary = cv.summary;
      if (!summary) {
        return null;
      }
      return (
        <section
          key="summary"
          className="cv-section"
          data-opt="summary"
          data-section-key="summary"
        >
          <h2 className="cv-section-title">
            Professional Summary
            <SchemaTag
              kind="opt"
              label="OPT section: summary"
              show={showSchema}
            />
          </h2>
          <div className="cv-section-body">
            {summary.text ? (
              <p className="cv-summary-text" data-opt="summary.text">
                {summary.text}
                <SchemaTag
                  kind="opt"
                  label="OPT summary.text"
                  show={showSchema}
                />
              </p>
            ) : null}
            {summary.highlights && summary.highlights.length > 0 ? (
              <ul className="cv-bullets" data-opt="summary.highlights">
                {summary.highlights.map((highlight, idx) => (
                  <li key={highlight}>
                    {highlight}
                    {idx === 0 ? (
                      <SchemaTag
                        kind="opt"
                        label="OPT summary.highlights[]"
                        show={showSchema}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>
      );
    }

    case "skills": {
      const skills = cv.skills;
      if (!skills || skills.groups.length === 0) {
        return null;
      }
      return (
        <section
          key="skills"
          className="cv-section"
          data-opt="skills"
          data-section-key="skills"
        >
          <h2 className="cv-section-title">
            Core Skills &amp; Competencies
            <SchemaTag
              kind="opt"
              label="OPT section: skills"
              show={showSchema}
            />
          </h2>
          <div className="cv-section-body">
            {skills.groups.map((group, idx) => (
              <div
                key={group.category}
                className="cv-skill-group"
                data-req={idx === 0 ? "skills.groups[]" : undefined}
              >
                <span
                  className="cv-skill-category"
                  data-req={idx === 0 ? "skills.groups[].category" : undefined}
                >
                  {group.category}:
                </span>{" "}
                <span
                  data-req={idx === 0 ? "skills.groups[].items" : undefined}
                >
                  {group.items.join(", ")}
                </span>
                {idx === 0 ? (
                  <SchemaTag
                    kind="req"
                    label="REQ group.category + items[]"
                    show={showSchema}
                  />
                ) : null}
              </div>
            ))}
          </div>
        </section>
      );
    }

    case "experience": {
      return (
        <section
          key="experience"
          className="cv-section"
          data-req="experience"
          data-section-key="experience"
        >
          <h2 className="cv-section-title">
            Experience
            <SchemaTag
              kind="req"
              label="REQ section: experience[] (min 1)"
              show={showSchema}
            />
          </h2>
          <div className="cv-section-body">
            {cv.experience.map((role, idx) => {
              const isFirst = idx === 0;
              return (
                <article
                  key={`${role.company}-${role.title}-${role.startDate}`}
                  className="cv-role"
                  data-req={isFirst ? "experience[]" : undefined}
                >
                  <div className="cv-role-header">
                    <div>
                      <span
                        className="cv-role-title"
                        data-req={isFirst ? "experience[].title" : undefined}
                      >
                        {role.title}
                      </span>
                      {isFirst ? (
                        <SchemaTag
                          kind="req"
                          label="REQ title"
                          show={showSchema}
                        />
                      ) : null}{" "}
                      &mdash;{" "}
                      <span
                        className="cv-role-company"
                        data-req={isFirst ? "experience[].company" : undefined}
                      >
                        {role.company}
                      </span>
                      {isFirst ? (
                        <SchemaTag
                          kind="req"
                          label="REQ company"
                          show={showSchema}
                        />
                      ) : null}
                    </div>
                    <div className="cv-role-dates">
                      <div>
                        <span
                          data-req={
                            isFirst ? "experience[].startDate" : undefined
                          }
                        >
                          {formatDateRange(role.startDate, role.endDate)}
                        </span>
                        {isFirst ? (
                          <>
                            <SchemaTag
                              kind="req"
                              label="REQ startDate"
                              show={showSchema}
                            />
                            <SchemaTag
                              kind="opt"
                              label="OPT endDate"
                              show={showSchema}
                            />
                          </>
                        ) : null}
                      </div>
                      {role.dateNote ? (
                        <div
                          className="cv-date-note"
                          data-opt="experience[].dateNote"
                        >
                          ({role.dateNote})
                          <SchemaTag
                            kind="opt"
                            label="OPT dateNote"
                            show={showSchema}
                          />
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {role.location || role.companyContext ? (
                    <div className="cv-role-meta">
                      {role.location ? (
                        <>
                          <span data-opt="experience[].location">
                            {role.location}
                          </span>
                          <SchemaTag
                            kind="opt"
                            label="OPT location"
                            show={showSchema}
                          />
                        </>
                      ) : null}
                      {role.location && role.companyContext ? " · " : null}
                      {role.companyContext ? (
                        <>
                          <span data-opt="experience[].companyContext">
                            {role.companyContext}
                          </span>
                          <SchemaTag
                            kind="opt"
                            label="OPT companyContext"
                            show={showSchema}
                          />
                        </>
                      ) : null}
                    </div>
                  ) : null}

                  {role.note ? (
                    <p className="cv-clarifier" data-opt="experience[].note">
                      {role.note}
                      <SchemaTag
                        kind="opt"
                        label="OPT note"
                        show={showSchema}
                      />
                    </p>
                  ) : null}

                  {role.summary ? (
                    <p
                      className="cv-role-summary"
                      data-opt="experience[].summary"
                    >
                      {role.summary}
                      <SchemaTag
                        kind="opt"
                        label="OPT summary"
                        show={showSchema}
                      />
                    </p>
                  ) : null}

                  <ul
                    className="cv-bullets"
                    data-req={isFirst ? "experience[].achievements" : undefined}
                  >
                    {role.achievements.map((achievement, aIdx) => (
                      <li key={achievement}>
                        {achievement}
                        {isFirst && aIdx === 0 ? (
                          <SchemaTag
                            kind="req"
                            label="REQ achievements[] (min 1)"
                            show={showSchema}
                          />
                        ) : null}
                      </li>
                    ))}
                  </ul>

                  {role.technologies && role.technologies.length > 0 ? (
                    <div
                      className="cv-role-tech"
                      data-opt="experience[].technologies"
                    >
                      <strong>Key technologies:</strong>{" "}
                      {role.technologies.join(", ")}
                      <SchemaTag
                        kind="opt"
                        label="OPT technologies[]"
                        show={showSchema}
                      />
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        </section>
      );
    }

    case "earlierCareer": {
      const earlierCareer = cv.earlierCareer;
      if (!earlierCareer || earlierCareer.roles.length === 0) {
        return null;
      }
      return (
        <section
          key="earlierCareer"
          className="cv-section"
          data-opt="earlierCareer"
          data-section-key="earlierCareer"
        >
          <h2 className="cv-section-title">
            Earlier Career
            <SchemaTag
              kind="opt"
              label="OPT section: earlierCareer"
              show={showSchema}
            />
          </h2>
          <div className="cv-section-body">
            {earlierCareer.intro ? (
              <p className="cv-earlier-intro" data-opt="earlierCareer.intro">
                {earlierCareer.intro}
                <SchemaTag
                  kind="opt"
                  label="OPT earlierCareer.intro"
                  show={showSchema}
                />
              </p>
            ) : null}
            {earlierCareer.roles.map((role, idx) => {
              const isFirst = idx === 0;
              return (
                <div
                  key={`${role.company}-${role.title}-${role.dateRange}`}
                  className="cv-earlier-row"
                  data-req={isFirst ? "earlierCareer.roles[]" : undefined}
                >
                  <div>
                    <strong
                      data-req={
                        isFirst ? "earlierCareer.roles[].title" : undefined
                      }
                    >
                      {role.title}
                    </strong>
                    ,{" "}
                    <span
                      data-req={
                        isFirst ? "earlierCareer.roles[].company" : undefined
                      }
                    >
                      {role.company}
                    </span>
                    {role.note ? (
                      <>
                        {" "}
                        <span data-opt="earlierCareer.roles[].note">
                          &mdash; {role.note}
                        </span>
                      </>
                    ) : null}
                    {isFirst ? (
                      <>
                        <SchemaTag
                          kind="req"
                          label="REQ title, company"
                          show={showSchema}
                        />
                        {role.note ? (
                          <SchemaTag
                            kind="opt"
                            label="OPT note"
                            show={showSchema}
                          />
                        ) : null}
                      </>
                    ) : null}
                  </div>
                  <div
                    className="cv-role-dates"
                    data-req={
                      isFirst ? "earlierCareer.roles[].dateRange" : undefined
                    }
                  >
                    {role.dateRange}
                    {isFirst ? (
                      <SchemaTag
                        kind="req"
                        label="REQ dateRange"
                        show={showSchema}
                      />
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      );
    }

    case "projects": {
      const projects = cv.projects;
      if (!projects || projects.length === 0) {
        return null;
      }
      return (
        <section
          key="projects"
          className="cv-section"
          data-opt="projects"
          data-section-key="projects"
        >
          <h2 className="cv-section-title">
            Selected Projects &amp; Advisory
            <SchemaTag
              kind="opt"
              label="OPT section: projects[]"
              show={showSchema}
            />
          </h2>
          <div className="cv-section-body">
            {projects.map((project, idx) => {
              const isFirst = idx === 0;
              return (
                <div
                  key={project.name}
                  className="cv-item"
                  data-req={isFirst ? "projects[]" : undefined}
                >
                  <div className="cv-item-header">
                    <div>
                      <span
                        className="cv-item-title"
                        data-req={isFirst ? "projects[].name" : undefined}
                      >
                        {project.name}
                      </span>
                      {isFirst ? (
                        <SchemaTag
                          kind="req"
                          label="REQ name"
                          show={showSchema}
                        />
                      ) : null}
                      {project.role ? (
                        <>
                          {" "}
                          <span
                            className="cv-item-meta"
                            data-opt="projects[].role"
                          >
                            &mdash; {project.role}
                          </span>
                          <SchemaTag
                            kind="opt"
                            label="OPT role"
                            show={showSchema}
                          />
                        </>
                      ) : null}
                    </div>
                    {project.dateRange ? (
                      <div
                        className="cv-role-dates"
                        data-opt="projects[].dateRange"
                      >
                        {project.dateRange}
                        <SchemaTag
                          kind="opt"
                          label="OPT dateRange"
                          show={showSchema}
                        />
                      </div>
                    ) : null}
                  </div>
                  <p data-req={isFirst ? "projects[].description" : undefined}>
                    {project.description}
                    {isFirst ? (
                      <SchemaTag
                        kind="req"
                        label="REQ description"
                        show={showSchema}
                      />
                    ) : null}
                    {project.url ? (
                      <>
                        {" "}
                        <span data-opt="projects[].url">
                          (
                          <a href={project.url}>
                            {formatUrlDisplay(project.url)}
                          </a>
                          )
                          <SchemaTag
                            kind="opt"
                            label="OPT url"
                            show={showSchema}
                          />
                        </span>
                      </>
                    ) : null}
                  </p>
                  {project.highlights && project.highlights.length > 0 ? (
                    <ul className="cv-bullets" data-opt="projects[].highlights">
                      {project.highlights.map((highlight, hIdx) => (
                        <li key={highlight}>
                          {highlight}
                          {hIdx === 0 ? (
                            <SchemaTag
                              kind="opt"
                              label="OPT highlights[]"
                              show={showSchema}
                            />
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {project.note ? (
                    <p className="cv-clarifier" data-opt="projects[].note">
                      {project.note}
                      <SchemaTag
                        kind="opt"
                        label="OPT note"
                        show={showSchema}
                      />
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      );
    }

    case "education": {
      const education = cv.education;
      if (!education || education.length === 0) {
        return null;
      }
      return (
        <section
          key="education"
          className="cv-section"
          data-opt="education"
          data-section-key="education"
        >
          <h2 className="cv-section-title">
            Education
            <SchemaTag
              kind="opt"
              label="OPT section: education[]"
              show={showSchema}
            />
          </h2>
          <div className="cv-section-body">
            {education.map((edu, idx) => {
              const isFirst = idx === 0;
              return (
                <div
                  key={`${edu.degree}-${edu.institution}`}
                  className="cv-item"
                  data-req={isFirst ? "education[]" : undefined}
                >
                  <div className="cv-item-header">
                    <div>
                      <span
                        className="cv-item-title"
                        data-req={isFirst ? "education[].degree" : undefined}
                      >
                        {edu.degree}
                      </span>
                      {isFirst ? (
                        <SchemaTag
                          kind="req"
                          label="REQ degree"
                          show={showSchema}
                        />
                      ) : null}{" "}
                      &mdash;{" "}
                      <span
                        data-req={
                          isFirst ? "education[].institution" : undefined
                        }
                      >
                        {edu.institution}
                      </span>
                      {isFirst ? (
                        <SchemaTag
                          kind="req"
                          label="REQ institution"
                          show={showSchema}
                        />
                      ) : null}
                    </div>
                    {edu.dateRange ? (
                      <div
                        className="cv-role-dates"
                        data-opt="education[].dateRange"
                      >
                        {edu.dateRange}
                        <SchemaTag
                          kind="opt"
                          label="OPT dateRange"
                          show={showSchema}
                        />
                      </div>
                    ) : null}
                  </div>
                  {edu.details ? (
                    <div
                      className="cv-item-meta"
                      data-opt="education[].details"
                    >
                      {edu.details}
                      <SchemaTag
                        kind="opt"
                        label="OPT details"
                        show={showSchema}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      );
    }

    case "certifications": {
      const certifications = cv.certifications;
      if (!certifications || certifications.length === 0) {
        return null;
      }
      return (
        <section
          key="certifications"
          className="cv-section"
          data-opt="certifications"
          data-section-key="certifications"
        >
          <h2 className="cv-section-title">
            Certifications &amp; Awards
            <SchemaTag
              kind="opt"
              label="OPT section: certifications[]"
              show={showSchema}
            />
          </h2>
          <div className="cv-section-body">
            {certifications.map((cert, idx) => {
              const isFirst = idx === 0;
              return (
                <div
                  key={cert.name}
                  className="cv-item"
                  data-req={isFirst ? "certifications[]" : undefined}
                >
                  <span
                    className="cv-item-title"
                    data-req={isFirst ? "certifications[].name" : undefined}
                  >
                    {cert.name}
                  </span>
                  {isFirst ? (
                    <SchemaTag kind="req" label="REQ name" show={showSchema} />
                  ) : null}
                  {cert.issuer ? (
                    <>
                      {" "}
                      <span
                        className="cv-item-meta"
                        data-opt="certifications[].issuer"
                      >
                        &mdash; {cert.issuer}
                      </span>
                      <SchemaTag
                        kind="opt"
                        label="OPT issuer"
                        show={showSchema}
                      />
                    </>
                  ) : null}
                  {cert.date ? (
                    <>
                      {" "}
                      <span
                        className="cv-item-meta"
                        data-opt="certifications[].date"
                      >
                        ({cert.date})
                      </span>
                      <SchemaTag
                        kind="opt"
                        label="OPT date"
                        show={showSchema}
                      />
                    </>
                  ) : null}
                  {cert.note ? (
                    <div
                      className="cv-clarifier"
                      data-opt="certifications[].note"
                    >
                      {cert.note}
                      <SchemaTag
                        kind="opt"
                        label="OPT note"
                        show={showSchema}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      );
    }
  }
}

function renderCustomSection(section: CustomSection, showSchema: boolean) {
  const sectionKey = `custom:${section.id}`;

  return (
    <section
      key={sectionKey}
      className="cv-section"
      data-opt="customSections"
      data-section-key={sectionKey}
    >
      <h2 className="cv-section-title">
        {section.heading}
        <SchemaTag
          kind="req"
          label={`REQ id: "${section.id}"`}
          show={showSchema}
        />
        <SchemaTag kind="req" label="REQ heading" show={showSchema} />
        <SchemaTag
          kind="req"
          label={`REQ kind: "${section.kind}"`}
          show={showSchema}
        />
        <SchemaTag kind="opt" label="OPT customSections[]" show={showSchema} />
      </h2>

      <div className="cv-section-body">
        {section.intro ? (
          <p className="cv-custom-intro" data-opt="customSections[].intro">
            {section.intro}
            <SchemaTag kind="opt" label="OPT intro" show={showSchema} />
          </p>
        ) : null}

        {section.kind === "prose" ? (
          <div className="cv-prose-block">
            {section.pullQuote ? (
              <p
                className="cv-prose-quote"
                data-opt="customSections[].pullQuote"
              >
                {section.pullQuote}
                <SchemaTag kind="opt" label="OPT pullQuote" show={showSchema} />
              </p>
            ) : null}
            <p data-req="customSections[].body">
              {section.body}
              <SchemaTag kind="req" label="REQ body" show={showSchema} />
            </p>
          </div>
        ) : null}

        {section.kind === "keyValue" ? (
          <div className="cv-kv-grid" data-req="customSections[].entries">
            {section.entries.map((entry, idx) => {
              const isFirst = idx === 0;
              return (
                <Fragment key={`${entry.label}-${entry.value}`}>
                  <div
                    className="cv-kv-label"
                    data-req={
                      isFirst ? "customSections[].entries[].label" : undefined
                    }
                  >
                    {entry.label}
                    {isFirst ? (
                      <SchemaTag
                        kind="req"
                        label="REQ label"
                        show={showSchema}
                      />
                    ) : null}
                  </div>
                  <div
                    data-req={
                      isFirst ? "customSections[].entries[].value" : undefined
                    }
                  >
                    {entry.value}
                    {isFirst ? (
                      <SchemaTag
                        kind="req"
                        label="REQ value"
                        show={showSchema}
                      />
                    ) : null}
                  </div>
                </Fragment>
              );
            })}
          </div>
        ) : null}

        {section.kind === "cards" ? (
          <div className="cv-card-list" data-req="customSections[].entries">
            {section.entries.map((entry, idx) => {
              const isFirst = idx === 0;
              return (
                <div key={entry.title} className="cv-card">
                  <div className="cv-card-header">
                    <span
                      className="cv-card-title"
                      data-req={
                        isFirst ? "customSections[].entries[].title" : undefined
                      }
                    >
                      {entry.title}
                    </span>
                    {isFirst ? (
                      <SchemaTag
                        kind="req"
                        label="REQ title"
                        show={showSchema}
                      />
                    ) : null}
                    {entry.badge ? (
                      <>
                        <span
                          className="cv-card-badge"
                          data-opt="customSections[].entries[].badge"
                        >
                          {entry.badge}
                        </span>
                        <SchemaTag
                          kind="opt"
                          label="OPT badge"
                          show={showSchema}
                        />
                      </>
                    ) : null}
                    {entry.url ? (
                      <span
                        className="cv-item-meta"
                        data-opt="customSections[].entries[].url"
                      >
                        <a href={entry.url}>{formatUrlDisplay(entry.url)}</a>
                        <SchemaTag
                          kind="opt"
                          label="OPT url"
                          show={showSchema}
                        />
                      </span>
                    ) : null}
                  </div>
                  <p
                    className="cv-card-summary"
                    data-req={
                      isFirst ? "customSections[].entries[].summary" : undefined
                    }
                  >
                    {entry.summary}
                    {isFirst ? (
                      <SchemaTag
                        kind="req"
                        label="REQ summary"
                        show={showSchema}
                      />
                    ) : null}
                  </p>
                  {entry.takeaway ? (
                    <p
                      className="cv-card-takeaway"
                      data-opt="customSections[].entries[].takeaway"
                    >
                      {entry.takeawayLabel ? (
                        <>
                          <strong data-opt="customSections[].entries[].takeawayLabel">
                            {entry.takeawayLabel.endsWith(":")
                              ? entry.takeawayLabel
                              : `${entry.takeawayLabel}:`}
                          </strong>
                          <SchemaTag
                            kind="opt"
                            label="OPT takeawayLabel"
                            show={showSchema}
                          />{" "}
                        </>
                      ) : null}
                      {entry.takeaway}
                      <SchemaTag
                        kind="opt"
                        label="OPT takeaway"
                        show={showSchema}
                      />
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {section.kind === "list" ? (
          <ul className="cv-bullets" data-req="customSections[].items">
            {section.items.map((item, idx) => (
              <li key={item}>
                {item}
                {idx === 0 ? (
                  <SchemaTag kind="req" label="REQ items[]" show={showSchema} />
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

export function GenericTemplate({ cv, showSchema = false }: CvTemplateProps) {
  const orderedSections = resolveSectionOrder(cv);
  const resolvedKeys = orderedSections.map((s) => s.key);
  const { header } = cv;

  return (
    <>
      {showSchema ? (
        <div className="schema-order-box">
          <div>
            <strong>Section Ordering</strong>
            <SchemaTag
              kind="opt"
              label="OPT sectionOrder[]"
              show={showSchema}
            />{" "}
            &mdash; Resolved vertical order of body sections (
            <code>header</code> is always first; <code>footerNote</code> is
            always last).
          </div>
          <pre>{`"sectionOrder": ${JSON.stringify(resolvedKeys, null, 2)}`}</pre>
        </div>
      ) : null}

      <main className="cv-page">
        <header className="cv-header" data-req="header">
          <div className="cv-header-identity">
            <h1 className="cv-name" data-req="header.fullName">
              {header.fullName}
              <SchemaTag
                kind="req"
                label="REQ header.fullName"
                show={showSchema}
              />
            </h1>

            {header.headline ? (
              <p className="cv-headline" data-opt="header.headline">
                {header.headline}
                <SchemaTag
                  kind="opt"
                  label="OPT header.headline"
                  show={showSchema}
                />
              </p>
            ) : null}
          </div>

          <div className="cv-contact">
            <span data-req="header.contact.email">
              {header.contact.email}
              <SchemaTag kind="req" label="REQ email" show={showSchema} />
            </span>

            {header.contact.phone ? (
              <span data-opt="header.contact.phone">
                {header.contact.phone}
                <SchemaTag kind="opt" label="OPT phone" show={showSchema} />
              </span>
            ) : null}

            {header.contact.location ? (
              <span data-opt="header.contact.location">
                {header.contact.location}
                <SchemaTag kind="opt" label="OPT location" show={showSchema} />
              </span>
            ) : null}

            {header.contact.links && header.contact.links.length > 0 ? (
              <span data-opt="header.contact.links">
                {header.contact.links.map((link, idx) => (
                  <Fragment key={link.url}>
                    {idx > 0 ? " · " : null}
                    <a href={link.url}>{link.label}</a>
                  </Fragment>
                ))}
                <SchemaTag kind="opt" label="OPT links[]" show={showSchema} />
              </span>
            ) : null}
          </div>

          {header.note ? (
            <p className="cv-clarifier" data-opt="header.note">
              {header.note}
              <SchemaTag kind="opt" label="OPT header.note" show={showSchema} />
            </p>
          ) : null}
        </header>

        {orderedSections.map((descriptor) =>
          descriptor.kind === "builtin"
            ? renderBuiltInSection(cv, descriptor.key, showSchema)
            : renderCustomSection(descriptor.section, showSchema),
        )}

        {cv.footerNote ? (
          <footer className="cv-footer-note" data-opt="footerNote">
            {cv.footerNote}
            <SchemaTag kind="opt" label="OPT footerNote" show={showSchema} />
          </footer>
        ) : null}
      </main>
    </>
  );
}
