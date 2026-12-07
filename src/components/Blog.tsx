import { useState } from "react";
import { ArrowUpRight, ExternalLink } from "lucide-react";

import {
  type BlogPost,
  formatPostDate,
  getAdjacentPosts,
  getAllTags,
} from "../lib/blog";
import { AppLink } from "../lib/router";
import { cn } from "../lib/utils";
import { MarkdownContent } from "./MarkdownContent";

export function BlogPostRow({ post }: { post: BlogPost }): React.ReactNode {
  const isExternal = Boolean(post.externalUrl);
  const RowIcon = isExternal ? ExternalLink : ArrowUpRight;

  const content = (
    <>
      <span className="grid gap-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline sm:gap-x-6">
        <span className="text-[15px] font-medium leading-6 text-foreground">
          {post.title}
        </span>
        <span className="flex items-center gap-2 text-[13.5px] leading-6 text-muted-foreground tabular-nums sm:justify-end">
          {post.publishedAt && (
            <time dateTime={post.publishedAt}>
              {formatPostDate(post.publishedAt)}
            </time>
          )}
          {post.draft && (
            <span className="rounded-full border border-border px-2 py-0.5 text-[11px] leading-none text-muted-foreground">
              Draft
            </span>
          )}
          <RowIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition group-hover:text-foreground" />
        </span>
      </span>

      {post.summary && (
        <span className="mt-1.5 block text-[14.5px] leading-7 text-muted-foreground">
          {post.summary}
        </span>
      )}

      {(post.readTime || post.tags.length > 0) && (
        <span className="mt-2.5 flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
          {post.readTime && <span>{post.readTime}</span>}
          {post.readTime && post.tags.length > 0 && (
            <span aria-hidden="true">/</span>
          )}
          {post.tags.map((tag) => (
            <span
              key={tag}
              className="rounded-full border border-border px-2.5 py-0.5 leading-5"
            >
              {tag}
            </span>
          ))}
        </span>
      )}
    </>
  );

  const rowClassName =
    "group block border-b border-border py-4 transition last:border-b-0 hover:translate-x-0.5";

  if (post.externalUrl) {
    return (
      <a
        href={post.externalUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={rowClassName}
      >
        {content}
      </a>
    );
  }

  return (
    <AppLink href={`/blog/${encodeURIComponent(post.slug)}`} className={rowClassName}>
      {content}
    </AppLink>
  );
}

export function BlogPostList({
  posts,
  emptyMessage = "No posts published yet.",
}: {
  posts: readonly BlogPost[];
  emptyMessage?: string;
}): React.ReactNode {
  if (posts.length === 0) {
    return (
      <p className="py-4 text-[14.5px] leading-7 text-muted-foreground">
        {emptyMessage}
      </p>
    );
  }

  return (
    <div className="border-y border-border">
      {posts.map((post) => (
        <BlogPostRow key={post.slug} post={post} />
      ))}
    </div>
  );
}

export function BlogIndexView({
  posts,
}: {
  posts: readonly BlogPost[];
}): React.ReactNode {
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const tags = getAllTags(posts);
  const activeTag = selectedTag && tags.includes(selectedTag) ? selectedTag : null;
  const visiblePosts = activeTag
    ? posts.filter((post) => post.tags.includes(activeTag))
    : posts;

  return (
    <div>
      <div className="mb-8 flex items-center justify-between gap-4">
        <AppLink
          href="/"
          className="inline-flex items-center gap-1.5 text-[14px] text-muted-foreground transition hover:text-foreground"
        >
          <span aria-hidden="true">←</span>
          <span>Home</span>
        </AppLink>
        <AppLink
          href="/blog/write"
          className="inline-flex items-center gap-1.5 text-[13.5px] text-muted-foreground transition hover:text-foreground"
        >
          <span>Write</span>
        </AppLink>
      </div>

      <header>
        <h1 className="font-serif text-[38px] font-normal leading-[1.05] text-foreground sm:text-[46px]">
          Blog
        </h1>
        <p className="mt-4 max-w-[600px] text-[15.5px] leading-8 text-muted-foreground">
          Notes on building web software, debugging open-source codebases, and
          practical developer tooling.
        </p>

        {tags.length > 0 && (
          <div
            className="mt-6 flex flex-wrap gap-2"
            role="group"
            aria-label="Filter posts by tag"
          >
            <button
              type="button"
              aria-pressed={activeTag === null}
              onClick={() => setSelectedTag(null)}
              className={cn(
                "rounded-full border px-3 py-1 text-[13px] transition",
                activeTag === null
                  ? "border-foreground bg-foreground text-background"
                  : "border-border text-muted-foreground hover:border-foreground hover:text-foreground",
              )}
            >
              All
            </button>
            {tags.map((tag) => {
              const isSelected = activeTag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedTag(isSelected ? null : tag)}
                  className={cn(
                    "rounded-full border px-3 py-1 text-[13px] transition",
                    isSelected
                      ? "border-foreground bg-foreground text-background"
                      : "border-border text-muted-foreground hover:border-foreground hover:text-foreground",
                  )}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        )}
      </header>

      <div className="mt-10">
        <BlogPostList
          posts={visiblePosts}
          emptyMessage={
            activeTag
              ? `No posts tagged "${activeTag}" yet.`
              : "No posts published yet."
          }
        />
      </div>
    </div>
  );
}

export function BlogPostView({ post }: { post: BlogPost }): React.ReactNode {
  const { previous, next } = getAdjacentPosts(post.slug);

  return (
    <div>
      <div className="mb-8">
        <AppLink
          href="/blog"
          className="inline-flex items-center gap-1.5 text-[14px] text-muted-foreground transition hover:text-foreground"
        >
          <span aria-hidden="true">←</span>
          <span>All posts</span>
        </AppLink>
      </div>

      <article>
        <header>
          <div className="flex flex-wrap items-center gap-2 text-[13.5px] text-muted-foreground tabular-nums">
            {post.publishedAt && (
              <time dateTime={post.publishedAt}>
                {formatPostDate(post.publishedAt)}
              </time>
            )}
            {post.publishedAt && post.readTime && (
              <span aria-hidden="true">·</span>
            )}
            {post.readTime && <span>{post.readTime}</span>}
            {post.draft && (
              <span className="rounded-full border border-border px-2 py-0.5 text-[11px] leading-none">
                Draft
              </span>
            )}
          </div>

          <h1 className="mt-3 font-serif text-[36px] font-normal leading-[1.1] text-foreground sm:text-[44px]">
            {post.title}
          </h1>

          {post.summary && (
            <p className="mt-4 text-[16px] leading-8 text-muted-foreground">
              {post.summary}
            </p>
          )}

          {post.tags.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2">
              {post.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-border px-3 py-0.5 text-[12.5px] text-muted-foreground"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </header>

        <hr className="my-8 border-t border-border" />

        <MarkdownContent content={post.content} />
      </article>

      <nav
        aria-label="Post navigation"
        className="mt-12 border-t border-border pt-6"
      >
        {(previous || next) && (
          <div className="mb-6 grid gap-4 sm:grid-cols-2">
            <div>
              {previous && (
                <AppLink
                  href={`/blog/${encodeURIComponent(previous.slug)}`}
                  className="group block rounded-md border border-border p-3.5 transition hover:border-foreground"
                >
                  <span className="block text-[12px] text-muted-foreground">
                    ← Previous post
                  </span>
                  <span className="mt-1 block text-[14.5px] font-medium leading-6 text-foreground">
                    {previous.title}
                  </span>
                </AppLink>
              )}
            </div>
            <div>
              {next && (
                <AppLink
                  href={`/blog/${encodeURIComponent(next.slug)}`}
                  className="group block rounded-md border border-border p-3.5 text-left transition hover:border-foreground sm:text-right"
                >
                  <span className="block text-[12px] text-muted-foreground">
                    Next post →
                  </span>
                  <span className="mt-1 block text-[14.5px] font-medium leading-6 text-foreground">
                    {next.title}
                  </span>
                </AppLink>
              )}
            </div>
          </div>
        )}

        <AppLink
          href="/blog"
          className="inline-flex items-center gap-1.5 text-[14px] text-muted-foreground transition hover:text-foreground"
        >
          <span aria-hidden="true">←</span>
          <span>Back to all posts</span>
        </AppLink>
      </nav>
    </div>
  );
}

export function NotFoundView({
  isBlogPost = false,
}: {
  isBlogPost?: boolean;
}): React.ReactNode {
  return (
    <div className="py-6">
      <h1 className="font-serif text-[36px] font-normal leading-[1.1] text-foreground sm:text-[44px]">
        {isBlogPost ? "Post not found" : "Page not found"}
      </h1>
      <p className="mt-4 max-w-[540px] text-[15.5px] leading-8 text-muted-foreground">
        {isBlogPost
          ? "The article you're looking for doesn't exist or has been moved."
          : "The page you requested doesn't exist."}
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-4 text-[14px]">
        <AppLink
          href="/blog"
          className="inline-flex items-center gap-1.5 rounded-full border border-border px-3.5 py-1.5 text-foreground transition hover:border-foreground"
        >
          <span>Browse all posts</span>
        </AppLink>
        <AppLink
          href="/"
          className="text-muted-foreground transition hover:text-foreground"
        >
          Return home
        </AppLink>
      </div>
    </div>
  );
}
