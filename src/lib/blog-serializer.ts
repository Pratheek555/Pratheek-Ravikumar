// NOTE: this module is shared with the Vercel serverless functions in `api/`,
// which run as native Node ESM ("type": "module"). Node ESM requires explicit
// file extensions on relative imports, so `.js` is used here; TypeScript
// (moduleResolution "Bundler") and Vite both resolve it to `blog-parser.ts`.
import { isSafeHref } from "./blog-parser.js";

export interface BlogPostInput {
  slug: string;
  title: string;
  date: string; // YYYY-MM-DD
  summary: string;
  tags: string[];
  draft: boolean;
  externalUrl?: string;
  content: string;
}

export const RESERVED_SLUGS: ReadonlySet<string> = new Set(["write", "admin"]);
export const SLUG_PATTERN: RegExp = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const MAX_SLUG_LENGTH = 80;
const MAX_TITLE_LENGTH = 200;
const MAX_SUMMARY_LENGTH = 1000;
const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 50;
const MAX_CONTENT_LENGTH = 500_000;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Validate a post slug. Returns `null` when valid, otherwise an error message.
 */
export function validatePostSlug(slug: string): string | null {
  if (typeof slug !== "string" || !slug) {
    return "Slug is required.";
  }
  if (slug.length > MAX_SLUG_LENGTH) {
    return `Slug must be at most ${MAX_SLUG_LENGTH} characters.`;
  }
  if (!SLUG_PATTERN.test(slug)) {
    return "Slug may only contain lowercase letters, numbers, and single hyphens (e.g. my-first-post).";
  }
  if (RESERVED_SLUGS.has(slug)) {
    return `"${slug}" is a reserved slug. Please choose another.`;
  }
  return null;
}

function isValidCalendarDate(value: string): boolean {
  const match = value.match(ISO_DATE_PATTERN);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

/**
 * Validate a full post payload. Returns `null` when valid, otherwise an error message.
 * Defensive against untrusted JSON (wrong types) since the API reuses it.
 */
export function validatePostInput(input: BlogPostInput): string | null {
  if (!input || typeof input !== "object") {
    return "Post payload is required.";
  }
  const candidate = input as unknown as Record<string, unknown>;

  const slugError = validatePostSlug(candidate.slug as string);
  if (slugError) return slugError;

  if (typeof candidate.title !== "string" || !candidate.title.trim()) {
    return "Title is required.";
  }
  if (candidate.title.trim().length > MAX_TITLE_LENGTH) {
    return `Title must be at most ${MAX_TITLE_LENGTH} characters.`;
  }

  if (typeof candidate.date !== "string" || !isValidCalendarDate(candidate.date.trim())) {
    return "Date must be a valid calendar date in YYYY-MM-DD format.";
  }

  if (candidate.summary !== undefined && typeof candidate.summary !== "string") {
    return "Summary must be text.";
  }
  if (typeof candidate.summary === "string" && candidate.summary.trim().length > MAX_SUMMARY_LENGTH) {
    return `Summary must be at most ${MAX_SUMMARY_LENGTH} characters.`;
  }

  if (candidate.tags !== undefined) {
    if (!Array.isArray(candidate.tags)) {
      return "Tags must be a list.";
    }
    if (candidate.tags.length > MAX_TAGS) {
      return `A post can have at most ${MAX_TAGS} tags.`;
    }
    for (const tag of candidate.tags) {
      if (typeof tag !== "string") {
        return "Each tag must be text.";
      }
      if (/[,\r\n]/.test(tag)) {
        return `Tag "${tag.trim()}" cannot contain commas or line breaks.`;
      }
      if (tag.trim().length > MAX_TAG_LENGTH) {
        return `Tags must be at most ${MAX_TAG_LENGTH} characters.`;
      }
    }
  }

  if (candidate.draft !== undefined && typeof candidate.draft !== "boolean") {
    return "Draft must be true or false.";
  }

  let hasExternalUrl = false;
  if (candidate.externalUrl !== undefined && candidate.externalUrl !== null) {
    if (typeof candidate.externalUrl !== "string") {
      return "External URL must be text.";
    }
    const externalUrl = candidate.externalUrl.trim();
    if (externalUrl) {
      if (!isSafeHref(externalUrl) || !isHttpUrl(externalUrl) || /\s/.test(externalUrl)) {
        return "External URL must be a valid http:// or https:// link.";
      }
      hasExternalUrl = true;
    }
  }

  if (candidate.content !== undefined && typeof candidate.content !== "string") {
    return "Content must be text.";
  }
  const content = typeof candidate.content === "string" ? candidate.content : "";
  if (!content.trim() && !hasExternalUrl) {
    return "Content is required unless an external URL is provided.";
  }
  if (content.length > MAX_CONTENT_LENGTH) {
    return "Content is too long.";
  }

  return null;
}

/** Collapse line breaks/whitespace runs (frontmatter is line-based) and trim. */
function toSingleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Format a frontmatter scalar so it round-trips through `parseFrontmatter`
 * (which strips one pair of matching outer quotes but does not unescape)
 * while staying valid YAML whenever possible.
 */
function formatScalar(rawValue: string, alwaysQuote = false): string {
  const value = toSingleLine(rawValue);
  if (!value) return '""';

  const needsQuoting =
    alwaysQuote ||
    /^[-?:,[\]{}#&*!|>'"%@`]/.test(value) ||
    /[:#[\]{}]/.test(value) ||
    /^(?:true|false|yes|no|on|off|null|~)$/i.test(value) ||
    /^[+-]?(?:\d[\d_]*)?(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value);

  if (!needsQuoting) return value;

  // Double quotes are valid YAML when the value has no `"` or `\` to escape.
  if (!value.includes('"') && !value.includes("\\")) return `"${value}"`;
  // Single quotes are valid YAML when the value has no `'` to double.
  if (!value.includes("'")) return `'${value}'`;
  // Both quote styles present: prefer lossless round-tripping through the
  // site's own parser (it only strips the outer pair) over strict YAML escaping.
  return `"${value}"`;
}

function normalizeTags(tags: readonly string[] | undefined): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of tags) {
    if (typeof tag !== "string") continue;
    const cleaned = toSingleLine(tag.replace(/,/g, " "));
    if (!cleaned || seen.has(cleaned.toLowerCase())) continue;
    seen.add(cleaned.toLowerCase());
    result.push(cleaned);
  }
  return result;
}

/**
 * Serialize a post into YAML frontmatter + Markdown body, compatible with
 * `parseMarkdownPost` in `blog-parser.ts`. The slug is not written to the
 * frontmatter: the file name (`<slug>.md`) is the source of truth.
 */
export function serializeMarkdownPost(input: BlogPostInput): string {
  const lines: string[] = ["---"];

  lines.push(`title: ${formatScalar(input.title, true)}`);
  lines.push(`date: ${toSingleLine(input.date)}`);

  const summary = toSingleLine(input.summary ?? "");
  if (summary) {
    lines.push(`summary: ${formatScalar(summary, true)}`);
  }

  const tags = normalizeTags(input.tags);
  if (tags.length > 0) {
    lines.push(`tags: [${tags.map((tag) => formatScalar(tag)).join(", ")}]`);
  }

  if (input.draft === true) {
    lines.push("draft: true");
  }

  const externalUrl = typeof input.externalUrl === "string" ? input.externalUrl.trim() : "";
  if (externalUrl) {
    lines.push(`externalUrl: ${formatScalar(externalUrl, true)}`);
  }

  lines.push("---");

  const body = (input.content ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/^\n+/, "")
    .replace(/\s+$/, "");

  return body ? `${lines.join("\n")}\n\n${body}\n` : `${lines.join("\n")}\n`;
}
