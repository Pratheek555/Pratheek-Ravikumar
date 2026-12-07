import {
  type BlogPost,
  formatPostDate,
  parseMarkdownPost,
  slugify,
} from "./blog-parser";

const rawPostModules = import.meta.glob("../content/blog/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const parsedPosts: BlogPost[] = Object.entries(rawPostModules)
  .map(([filePath, raw]) => parseMarkdownPost(filePath, raw))
  .filter((post) => import.meta.env.DEV || !post.draft)
  .sort((a, b) => {
    const dateCompare = b.publishedAt.localeCompare(a.publishedAt);
    if (dateCompare !== 0) {
      return dateCompare;
    }
    return a.title.localeCompare(b.title);
  });

export type { BlogPost };
export { formatPostDate, slugify };

export function getAllPosts(): readonly BlogPost[] {
  return parsedPosts;
}

export function getPostBySlug(slug: string): BlogPost | undefined {
  return parsedPosts.find((post) => post.slug === slug);
}

export function getAllTags(posts: readonly BlogPost[] = parsedPosts): string[] {
  const uniqueTags = new Set<string>();
  for (const post of posts) {
    for (const tag of post.tags) {
      uniqueTags.add(tag);
    }
  }
  return Array.from(uniqueTags).sort((a, b) => a.localeCompare(b));
}

export function getAdjacentPosts(slug: string): {
  previous: BlogPost | null;
  next: BlogPost | null;
} {
  const internalPosts = parsedPosts.filter((post) => !post.externalUrl);
  const currentIndex = internalPosts.findIndex((post) => post.slug === slug);

  if (currentIndex === -1) {
    return { previous: null, next: null };
  }

  // parsedPosts is sorted newest-first: index - 1 is newer (next), index + 1 is older (previous).
  return {
    previous: internalPosts[currentIndex + 1] ?? null,
    next: internalPosts[currentIndex - 1] ?? null,
  };
}
