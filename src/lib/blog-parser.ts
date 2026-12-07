export interface BlogPost {
  slug: string;
  title: string;
  summary: string;
  publishedAt: string;
  tags: string[];
  readTime: string;
  draft: boolean;
  externalUrl?: string;
  content: string;
}

const FRONTMATTER_PATTERN = /^---\n([\s\S]*?)\n---(?:\n|$)/;
const EMPTY_FRONTMATTER_PATTERN = /^---\n---(?:\n|$)/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function stripSurroundingQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function parseInlineArray(rawArray: string): string[] {
  const inner = rawArray.slice(1, -1).trim();
  if (!inner) return [];
  return inner
    .split(",")
    .map((item) => stripSurroundingQuotes(item))
    .filter(Boolean);
}

/**
 * Parse a leading YAML-like frontmatter block into key/value pairs and body content.
 */
export function parseFrontmatter(raw: string): {
  data: Record<string, string | string[]>;
  content: string;
} {
  const normalized = raw.replace(/\r\n?/g, "\n");
  const data: Record<string, string | string[]> = {};

  if (EMPTY_FRONTMATTER_PATTERN.test(normalized)) {
    return {
      data,
      content: normalized.replace(EMPTY_FRONTMATTER_PATTERN, "").trimStart(),
    };
  }

  const match = normalized.match(FRONTMATTER_PATTERN);
  if (!match) {
    return { data, content: normalized };
  }

  const frontmatterBlock = match[1];
  const content = normalized.slice(match[0].length).replace(/^\n+/, "");
  const lines = frontmatterBlock.split("\n");

  let activeListKey: string | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    if (activeListKey && /^-\s+/.test(trimmed)) {
      const itemValue = stripSurroundingQuotes(trimmed.replace(/^-\s+/, ""));
      const existing = data[activeListKey];
      if (Array.isArray(existing) && itemValue) {
        existing.push(itemValue);
      }
      continue;
    }

    activeListKey = null;
    const colonIndex = line.indexOf(":");
    if (colonIndex === -1) {
      continue;
    }

    const key = line.slice(0, colonIndex).trim();
    if (!key) {
      continue;
    }

    const rawValue = line.slice(colonIndex + 1).trim();
    if (!rawValue) {
      data[key] = [];
      activeListKey = key;
      continue;
    }

    if (rawValue.startsWith("[") && rawValue.endsWith("]")) {
      data[key] = parseInlineArray(rawValue);
      continue;
    }

    data[key] = stripSurroundingQuotes(rawValue);
  }

  return { data, content };
}

/**
 * Estimate reading time from Markdown text at ~200 words per minute.
 */
export function estimateReadTime(markdown: string): string {
  const plain = markdown
    .replace(/```[^\n]*\n/g, " ")
    .replace(/```|~~~/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_~\-|]/g, " ");

  const words = plain
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0).length;

  const minutes = Math.max(1, Math.ceil(words / 200));
  return `${minutes} min read`;
}

/**
 * Format an ISO `YYYY-MM-DD` date string in UTC so local timezones never shift the day.
 */
export function formatPostDate(isoDate: string): string {
  const match = isoDate.trim().match(ISO_DATE_PATTERN);
  if (!match) {
    return isoDate;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));

  if (
    Number.isNaN(utcDate.getTime()) ||
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return isoDate;
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(utcDate);
}

/**
 * Convert text into a lowercase URL-safe slug.
 */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function hasControlChars(value: string): boolean {
  return /[\u0000-\u001F\u007F]/.test(value);
}

/**
 * Allow safe HTTP(S), mailto, fragment, and relative URLs; reject scriptable protocols.
 */
export function isSafeHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed || hasControlChars(trimmed)) {
    return false;
  }

  if (
    trimmed.startsWith("#") ||
    trimmed.startsWith("./") ||
    trimmed.startsWith("../") ||
    (trimmed.startsWith("/") && !trimmed.startsWith("//"))
  ) {
    return true;
  }

  const lower = trimmed.toLowerCase();
  return (
    lower.startsWith("https://") ||
    lower.startsWith("http://") ||
    lower.startsWith("mailto:")
  );
}

/**
 * Allow only HTTP(S) or relative/root-relative image sources.
 */
export function isSafeImageSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed || hasControlChars(trimmed)) {
    return false;
  }

  if (
    trimmed.startsWith("./") ||
    trimmed.startsWith("../") ||
    (trimmed.startsWith("/") && !trimmed.startsWith("//"))
  ) {
    return true;
  }

  const lower = trimmed.toLowerCase();
  return lower.startsWith("https://") || lower.startsWith("http://");
}

function getStringField(
  data: Record<string, string | string[]>,
  ...keys: string[]
): string {
  for (const key of keys) {
    const value = data[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return "";
}

function getTagsField(data: Record<string, string | string[]>): string[] {
  const rawTags = data.tags;
  if (Array.isArray(rawTags)) {
    return rawTags.map((tag) => tag.trim()).filter(Boolean);
  }
  if (typeof rawTags === "string" && rawTags.trim()) {
    return rawTags
      .split(",")
      .map((tag) => stripSurroundingQuotes(tag))
      .filter(Boolean);
  }
  return [];
}

/**
 * Parse a Markdown file path and raw contents into a typed BlogPost object.
 */
export function parseMarkdownPost(filePath: string, raw: string): BlogPost {
  const { data, content } = parseFrontmatter(raw);
  const fileName = filePath.split("/").pop() ?? "";
  const fileSlug = fileName.replace(/\.md$/i, "");
  const frontmatterSlug = getStringField(data, "slug");
  const slug = frontmatterSlug ? slugify(frontmatterSlug) || fileSlug : fileSlug;

  const title = getStringField(data, "title") || fileSlug;
  const summary = getStringField(data, "summary", "description");
  const publishedAt = getStringField(data, "date", "publishedAt");
  const tags = getTagsField(data);
  const readTime = getStringField(data, "readTime") || estimateReadTime(content);
  const draft = getStringField(data, "draft").toLowerCase() === "true";

  const rawExternalUrl = getStringField(data, "externalUrl");
  const externalUrl =
    rawExternalUrl &&
    isSafeHref(rawExternalUrl) &&
    /^https?:\/\//i.test(rawExternalUrl)
      ? rawExternalUrl
      : undefined;

  return {
    slug,
    title,
    summary,
    publishedAt,
    tags,
    readTime,
    draft,
    externalUrl,
    content,
  };
}
