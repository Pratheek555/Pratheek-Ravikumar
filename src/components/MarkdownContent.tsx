import { Fragment, useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

import { isSafeHref, isSafeImageSrc } from "../lib/blog-parser";
import {
  type InlineToken,
  type MarkdownBlock,
  parseInlineMarkdown,
  parseMarkdownBlocks,
} from "../lib/markdown";
import { AppLink } from "../lib/router";

function renderInlineTokens(
  tokens: InlineToken[],
  keyPrefix: string,
): React.ReactNode {
  return tokens.map((token, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (token.type) {
      case "text":
        return <Fragment key={key}>{token.value}</Fragment>;
      case "code":
        return (
          <code
            key={key}
            className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[13px] text-foreground"
          >
            {token.value}
          </code>
        );
      case "strong":
        return (
          <strong key={key} className="font-semibold text-foreground">
            {renderInlineTokens(token.children, key)}
          </strong>
        );
      case "em":
        return (
          <em key={key} className="italic">
            {renderInlineTokens(token.children, key)}
          </em>
        );
      case "del":
        return (
          <del key={key} className="text-muted-foreground line-through">
            {renderInlineTokens(token.children, key)}
          </del>
        );
      case "link": {
        if (!isSafeHref(token.href)) {
          return (
            <Fragment key={key}>
              {renderInlineTokens(token.children, key)}
            </Fragment>
          );
        }

        const linkClassName =
          "text-foreground underline decoration-border underline-offset-4 transition hover:decoration-foreground";

        if (token.href.startsWith("/")) {
          return (
            <AppLink key={key} href={token.href} className={linkClassName}>
              {renderInlineTokens(token.children, key)}
            </AppLink>
          );
        }

        if (token.href.startsWith("#")) {
          return (
            <a key={key} href={token.href} className={linkClassName}>
              {renderInlineTokens(token.children, key)}
            </a>
          );
        }

        return (
          <a
            key={key}
            href={token.href}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClassName}
          >
            {renderInlineTokens(token.children, key)}
          </a>
        );
      }
    }
  });
}

function renderInlineText(text: string, keyPrefix: string): React.ReactNode {
  return renderInlineTokens(parseInlineMarkdown(text), keyPrefix);
}

function CodeBlock({
  language,
  code,
}: {
  language: string;
  code: string;
}): React.ReactNode {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1800);
    } catch {
      // Clipboard access can be unavailable in restricted contexts.
    }
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-md border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border bg-muted/40 px-3.5 py-2">
        <span className="font-mono text-[11.5px] uppercase tracking-wider text-muted-foreground">
          {language || "code"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy code snippet"
          className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[12px] text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="max-w-full overflow-x-auto p-4 font-mono text-[13px] leading-6 text-foreground">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderBlock(block: MarkdownBlock, index: number): React.ReactNode {
  const key = `block-${index}`;

  switch (block.type) {
    case "heading": {
      const content = renderInlineText(block.text, key);
      if (block.level === 1 || block.level === 2) {
        return (
          <h2
            key={key}
            id={block.id}
            className="mt-10 mb-3 font-serif text-[28px] font-normal leading-tight text-foreground"
          >
            {content}
          </h2>
        );
      }
      if (block.level === 3) {
        return (
          <h3
            key={key}
            id={block.id}
            className="mt-8 mb-2.5 text-[18px] font-medium leading-snug text-foreground"
          >
            {content}
          </h3>
        );
      }
      return (
        <h4
          key={key}
          id={block.id}
          className="mt-6 mb-2 text-[15.5px] font-medium leading-snug text-foreground"
        >
          {content}
        </h4>
      );
    }

    case "paragraph":
      return (
        <p key={key} className="text-[15.5px] leading-8 text-foreground/90">
          {renderInlineText(block.text, key)}
        </p>
      );

    case "code":
      return <CodeBlock key={key} language={block.language} code={block.code} />;

    case "blockquote":
      return (
        <blockquote
          key={key}
          className="space-y-2 border-l-2 border-foreground/35 pl-4 italic text-muted-foreground"
        >
          {block.lines.map((line, lineIndex) =>
            line.trim() ? (
              <p key={`${key}-line-${lineIndex}`} className="text-[15px] leading-7">
                {renderInlineText(line, `${key}-line-${lineIndex}`)}
              </p>
            ) : null,
          )}
        </blockquote>
      );

    case "list": {
      const ListTag = block.ordered ? "ol" : "ul";
      return (
        <ListTag
          key={key}
          className={
            block.ordered
              ? "list-decimal space-y-2 pl-6 text-[15.5px] leading-8 text-foreground/90 marker:text-muted-foreground"
              : "list-disc space-y-2 pl-6 text-[15.5px] leading-8 text-foreground/90 marker:text-muted-foreground"
          }
        >
          {block.items.map((item, itemIndex) => (
            <li key={`${key}-item-${itemIndex}`}>
              {renderInlineText(item, `${key}-item-${itemIndex}`)}
            </li>
          ))}
        </ListTag>
      );
    }

    case "hr":
      return <hr key={key} className="my-8 border-t border-border" />;

    case "image":
      if (!isSafeImageSrc(block.src)) {
        return null;
      }
      return (
        <figure key={key} className="my-6">
          <img
            src={block.src}
            alt={block.alt}
            loading="lazy"
            className="w-full rounded-md border border-border bg-muted"
          />
          {block.alt && (
            <figcaption className="mt-2 text-center text-[13px] text-muted-foreground">
              {block.alt}
            </figcaption>
          )}
        </figure>
      );

    case "table":
      return (
        <div
          key={key}
          className="my-6 overflow-x-auto rounded-md border border-border"
        >
          <table className="w-full border-collapse text-left text-[14px]">
            <thead className="border-b border-border bg-muted/60">
              <tr>
                {block.headers.map((header, colIndex) => (
                  <th
                    key={`${key}-th-${colIndex}`}
                    className="px-4 py-2.5 font-medium text-foreground"
                  >
                    {renderInlineText(header, `${key}-th-${colIndex}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {block.rows.map((row, rowIndex) => (
                <tr key={`${key}-row-${rowIndex}`}>
                  {row.map((cell, colIndex) => (
                    <td
                      key={`${key}-cell-${rowIndex}-${colIndex}`}
                      className="px-4 py-2.5 text-foreground/90"
                    >
                      {renderInlineText(
                        cell,
                        `${key}-cell-${rowIndex}-${colIndex}`,
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function MarkdownContent({
  content,
}: {
  content: string;
}): React.ReactNode {
  const blocks = parseMarkdownBlocks(content);
  return (
    <div className="space-y-5">
      {blocks.map((block, index) => renderBlock(block, index))}
    </div>
  );
}
