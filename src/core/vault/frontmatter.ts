import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { z } from "zod";

export interface ParsedMarkdown<T> {
  data: T;
  body: string;
}

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const pathStr = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `${pathStr}: ${issue.message}`;
    })
    .join("; ");
}

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripUndefined);
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (val !== undefined) {
        result[key] = stripUndefined(val);
      }
    }
    return result;
  }
  return value;
}

export function parseMarkdownWithFrontmatter<T>(
  raw: string,
  schema: z.ZodType<T>,
): ParsedMarkdown<T> {
  const normalized = raw.replace(/\r\n/g, "\n");

  if (!normalized.startsWith("---\n")) {
    throw new Error(
      "Missing YAML frontmatter: document must begin with '---' on line 1",
    );
  }

  const rest = normalized.slice(4);
  let yamlText: string;
  let body: string;

  if (rest === "---") {
    yamlText = "";
    body = "";
  } else if (rest.startsWith("---\n")) {
    yamlText = "";
    body = rest.slice(4);
  } else {
    const closingMatch = /\n---(?:\n|$)/.exec(rest);
    if (!closingMatch || closingMatch.index === undefined) {
      throw new Error(
        "Unterminated YAML frontmatter: missing closing '---' delimiter",
      );
    }
    yamlText = rest.slice(0, closingMatch.index);
    body = rest.slice(closingMatch.index + closingMatch[0].length);
  }

  let parsedYaml: unknown;
  try {
    parsedYaml = yamlText.trim().length === 0 ? {} : parseYaml(yamlText);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid YAML frontmatter: ${message}`, { cause: err });
  }

  const candidate = parsedYaml ?? {};
  const result = schema.safeParse(candidate);
  if (!result.success) {
    throw new Error(
      `Frontmatter validation failed: ${formatZodIssues(result.error)}`,
    );
  }

  return {
    data: result.data,
    body,
  };
}

export function serializeMarkdownWithFrontmatter(
  data: Record<string, unknown>,
  body: string,
): string {
  const cleaned = stripUndefined(data);
  const yamlBlock = stringifyYaml(cleaned).trimEnd();
  const normalizedBody = body.replace(/\r\n/g, "\n");

  if (normalizedBody.length === 0) {
    return `---\n${yamlBlock}\n---\n`;
  }

  const bodyWithSingleTrailingNewline = `${normalizedBody.replace(/\n+$/, "")}\n`;
  return `---\n${yamlBlock}\n---\n${bodyWithSingleTrailingNewline}`;
}
