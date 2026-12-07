import { slugify } from "./blog-parser";

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4; text: string; id: string }
  | { type: "paragraph"; text: string }
  | { type: "code"; language: string; code: string }
  | { type: "blockquote"; lines: string[] }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "hr" }
  | { type: "image"; alt: string; src: string }
  | { type: "table"; headers: string[]; rows: string[][] };

export type InlineToken =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "strong"; children: InlineToken[] }
  | { type: "em"; children: InlineToken[] }
  | { type: "del"; children: InlineToken[] }
  | { type: "link"; href: string; children: InlineToken[] };

const FENCE_OPEN_PATTERN = /^([`~]{3,})(.*)$/;
const HEADING_PATTERN = /^(#{1,4})\s+(.+?)\s*#*$/;
const HR_PATTERN = /^(?:---+|\*\*\*+|___+)$/;
const IMAGE_LINE_PATTERN =
  /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)$/;
const UNORDERED_LIST_PATTERN = /^\s*[-*+]\s+(.*)$/;
const ORDERED_LIST_PATTERN = /^\s*\d+\.\s+(.*)$/;
const TABLE_SEPARATOR_PATTERN =
  /^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?$/;

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableStart(lines: string[], index: number): boolean {
  if (index + 1 >= lines.length) return false;
  const headerLine = lines[index].trim();
  const separatorLine = lines[index + 1].trim();
  if (!headerLine.includes("|")) return false;
  return TABLE_SEPARATOR_PATTERN.test(separatorLine);
}

function isBlockBoundary(lines: string[], index: number): boolean {
  const line = lines[index];
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (FENCE_OPEN_PATTERN.test(trimmed)) return true;
  if (HEADING_PATTERN.test(trimmed)) return true;
  if (HR_PATTERN.test(trimmed)) return true;
  if (IMAGE_LINE_PATTERN.test(trimmed)) return true;
  if (/^\s*>/.test(line)) return true;
  if (UNORDERED_LIST_PATTERN.test(line) || ORDERED_LIST_PATTERN.test(line)) {
    return true;
  }
  if (isTableStart(lines, index)) return true;
  return false;
}

/**
 * Parse a Markdown document into structured block elements.
 */
export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blocks: MarkdownBlock[] = [];
  const headingIds = new Map<string, number>();

  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    const fenceMatch = trimmed.match(FENCE_OPEN_PATTERN);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const fenceChar = fence[0];
      const fenceLength = fence.length;
      const language = fenceMatch[2].trim().split(/\s+/)[0] ?? "";
      const codeLines: string[] = [];
      index += 1;

      while (index < lines.length) {
        const candidate = lines[index].trim();
        if (
          candidate.startsWith(fenceChar.repeat(fenceLength)) &&
          new RegExp(`^${fenceChar}{${fenceLength},}$`).test(candidate)
        ) {
          index += 1;
          break;
        }
        codeLines.push(lines[index]);
        index += 1;
      }

      blocks.push({
        type: "code",
        language,
        code: codeLines.join("\n"),
      });
      continue;
    }

    const headingMatch = trimmed.match(HEADING_PATTERN);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4;
      const text = headingMatch[2].trim();
      const baseId = slugify(text) || "section";
      const seenCount = headingIds.get(baseId) ?? 0;
      headingIds.set(baseId, seenCount + 1);
      const id = seenCount === 0 ? baseId : `${baseId}-${seenCount + 1}`;

      blocks.push({ type: "heading", level, text, id });
      index += 1;
      continue;
    }

    if (HR_PATTERN.test(trimmed)) {
      blocks.push({ type: "hr" });
      index += 1;
      continue;
    }

    const imageMatch = trimmed.match(IMAGE_LINE_PATTERN);
    if (imageMatch) {
      blocks.push({
        type: "image",
        alt: imageMatch[1].trim(),
        src: imageMatch[2].trim(),
      });
      index += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      blocks.push({ type: "blockquote", lines: quoteLines });
      continue;
    }

    const unorderedMatch = line.match(UNORDERED_LIST_PATTERN);
    const orderedMatch = line.match(ORDERED_LIST_PATTERN);
    if (unorderedMatch || orderedMatch) {
      const ordered = Boolean(orderedMatch);
      const itemPattern = ordered
        ? ORDERED_LIST_PATTERN
        : UNORDERED_LIST_PATTERN;
      const items: string[] = [];

      while (index < lines.length) {
        const currentMatch = lines[index].match(itemPattern);
        if (!currentMatch) break;

        let itemText = currentMatch[1].trim();
        index += 1;

        while (
          index < lines.length &&
          lines[index].trim() !== "" &&
          !isBlockBoundary(lines, index)
        ) {
          itemText = `${itemText} ${lines[index].trim()}`;
          index += 1;
        }

        items.push(itemText);
      }

      blocks.push({ type: "list", ordered, items });
      continue;
    }

    if (isTableStart(lines, index)) {
      const headers = splitTableRow(lines[index]);
      index += 2; // Skip header and separator rows
      const rows: string[][] = [];

      while (index < lines.length) {
        const rowLine = lines[index].trim();
        if (!rowLine || !rowLine.includes("|")) break;
        const cells = splitTableRow(rowLine);
        const normalizedCells = headers.map((_, col) => cells[col] ?? "");
        rows.push(normalizedCells);
        index += 1;
      }

      blocks.push({ type: "table", headers, rows });
      continue;
    }

    const paragraphLines: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() !== "" &&
      (paragraphLines.length === 0 || !isBlockBoundary(lines, index))
    ) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }

    if (paragraphLines.length > 0) {
      blocks.push({
        type: "paragraph",
        text: paragraphLines.join(" "),
      });
    } else {
      index += 1;
    }
  }

  return blocks;
}

function pushTextToken(tokens: InlineToken[], value: string): void {
  if (!value) return;
  const previous = tokens[tokens.length - 1];
  if (previous && previous.type === "text") {
    previous.value += value;
  } else {
    tokens.push({ type: "text", value });
  }
}

function isWordChar(char: string | undefined): boolean {
  return Boolean(char && /[A-Za-z0-9]/.test(char));
}

function findClosingDelimiter(
  text: string,
  startIndex: number,
  delimiter: string,
  requireBoundary: boolean,
): number {
  let cursor = startIndex;
  while (cursor < text.length) {
    const found = text.indexOf(delimiter, cursor);
    if (found === -1) return -1;

    if (text[found - 1] === "\\") {
      cursor = found + 1;
      continue;
    }

    const innerEnd = found;
    if (innerEnd > startIndex && !/\s/.test(text[innerEnd - 1])) {
      if (!requireBoundary) {
        return found;
      }
      const afterChar = text[found + delimiter.length];
      if (!isWordChar(afterChar)) {
        return found;
      }
    }

    cursor = found + delimiter.length;
  }
  return -1;
}

function findMatchingBracket(text: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    if (text[i] === "\\" && i + 1 < text.length) {
      i += 1;
      continue;
    }
    if (text[i] === "`") {
      const closeTick = text.indexOf("`", i + 1);
      if (closeTick !== -1) {
        i = closeTick;
        continue;
      }
    }
    if (text[i] === "[") depth += 1;
    if (text[i] === "]") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Parse inline Markdown formatting (code, links, bold, strikethrough, italic).
 */
export function parseInlineMarkdown(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const char = text[cursor];

    if (char === "\\" && cursor + 1 < text.length) {
      const next = text[cursor + 1];
      if (/[\\`*_{}[\]()#+\-.!~]/.test(next)) {
        pushTextToken(tokens, next);
        cursor += 2;
        continue;
      }
    }

    if (char === "`") {
      let tickLength = 1;
      while (text[cursor + tickLength] === "`") {
        tickLength += 1;
      }
      const closingFence = "`".repeat(tickLength);
      const closeIndex = text.indexOf(closingFence, cursor + tickLength);
      if (closeIndex !== -1) {
        const rawCode = text.slice(cursor + tickLength, closeIndex);
        tokens.push({ type: "code", value: rawCode });
        cursor = closeIndex + tickLength;
        continue;
      }
    }

    if (char === "[") {
      const closeBracket = findMatchingBracket(text, cursor);
      if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
        const closeParen = text.indexOf(")", closeBracket + 2);
        if (closeParen !== -1) {
          const label = text.slice(cursor + 1, closeBracket);
          const rawTarget = text.slice(closeBracket + 2, closeParen).trim();
          const href = rawTarget.split(/\s+/)[0] ?? "";
          if (href) {
            tokens.push({
              type: "link",
              href,
              children: parseInlineMarkdown(label),
            });
            cursor = closeParen + 1;
            continue;
          }
        }
      }
    }

    if (text.startsWith("**", cursor)) {
      const closeIndex = findClosingDelimiter(text, cursor + 2, "**", false);
      if (closeIndex !== -1) {
        const inner = text.slice(cursor + 2, closeIndex);
        tokens.push({
          type: "strong",
          children: parseInlineMarkdown(inner),
        });
        cursor = closeIndex + 2;
        continue;
      }
    }

    if (text.startsWith("__", cursor) && !isWordChar(text[cursor - 1])) {
      const closeIndex = findClosingDelimiter(text, cursor + 2, "__", true);
      if (closeIndex !== -1) {
        const inner = text.slice(cursor + 2, closeIndex);
        tokens.push({
          type: "strong",
          children: parseInlineMarkdown(inner),
        });
        cursor = closeIndex + 2;
        continue;
      }
    }

    if (text.startsWith("~~", cursor)) {
      const closeIndex = findClosingDelimiter(text, cursor + 2, "~~", false);
      if (closeIndex !== -1) {
        const inner = text.slice(cursor + 2, closeIndex);
        tokens.push({
          type: "del",
          children: parseInlineMarkdown(inner),
        });
        cursor = closeIndex + 2;
        continue;
      }
    }

    if (char === "*" && text[cursor + 1] !== "*" && !/\s/.test(text[cursor + 1] ?? " ")) {
      const closeIndex = findClosingDelimiter(text, cursor + 1, "*", false);
      if (closeIndex !== -1) {
        const inner = text.slice(cursor + 1, closeIndex);
        tokens.push({
          type: "em",
          children: parseInlineMarkdown(inner),
        });
        cursor = closeIndex + 1;
        continue;
      }
    }

    if (
      char === "_" &&
      text[cursor + 1] !== "_" &&
      !isWordChar(text[cursor - 1]) &&
      !/\s/.test(text[cursor + 1] ?? " ")
    ) {
      const closeIndex = findClosingDelimiter(text, cursor + 1, "_", true);
      if (closeIndex !== -1) {
        const inner = text.slice(cursor + 1, closeIndex);
        tokens.push({
          type: "em",
          children: parseInlineMarkdown(inner),
        });
        cursor = closeIndex + 1;
        continue;
      }
    }

    pushTextToken(tokens, char);
    cursor += 1;
  }

  return tokens;
}
