import { parseMarkdownPost, type BlogPost } from "../../src/lib/blog-parser.js";
import {
  serializeMarkdownPost,
  validatePostInput,
  validatePostSlug,
  type BlogPostInput,
} from "../../src/lib/blog-serializer.js";
import { getServerConfig } from "./session.js";

const GITHUB_API_BASE = "https://api.github.com";
const BLOG_DIR = "src/content/blog";
const SHA_PATTERN = /^[0-9a-f]{40}$/i;

export interface AdminPost extends BlogPost {
  sha: string;
}

export interface SavePostResult {
  post: AdminPost;
  commitSha: string;
  commitUrl: string;
}

export interface DeletePostResult {
  deleted: true;
  slug: string;
  commitUrl: string;
}

export type UpdatePostInput = BlogPostInput & { sha: string; originalSlug?: string };

export class GitHubApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "GitHubApiError";
    this.status = status;
  }
}

interface GitHubContentItem {
  type: string;
  name: string;
  path: string;
  sha: string;
  content?: string;
  encoding?: string;
}

interface GitHubCommitResponse {
  content: { sha: string; path: string } | null;
  commit: { sha: string; html_url: string };
}

function getRepoConfig() {
  const { githubToken, githubRepo, githubBranch } = getServerConfig();
  if (!githubToken) {
    throw new GitHubApiError("GITHUB_TOKEN is not configured.", 503);
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(githubRepo)) {
    throw new GitHubApiError(`GITHUB_REPO "${githubRepo}" must look like "owner/repo".`, 503);
  }
  return { token: githubToken, repo: githubRepo, branch: githubBranch };
}

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

function postPath(slug: string): string {
  return `${BLOG_DIR}/${slug}.md`;
}

async function readGitHubErrorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { message?: unknown };
    if (typeof data.message === "string" && data.message) return data.message;
  } catch {
    // ignore non-JSON error bodies
  }
  return response.statusText || "Unknown error";
}

function describeGitHubFailure(status: number, message: string): GitHubApiError {
  if (status === 401) {
    return new GitHubApiError("GitHub rejected GITHUB_TOKEN (expired or invalid).", 502);
  }
  if (status === 403 || status === 429) {
    const rateLimited = /rate limit/i.test(message);
    return new GitHubApiError(
      rateLimited
        ? "GitHub API rate limit exceeded. Try again shortly."
        : `GitHub denied access: ${message}. Ensure the token has Contents: Read & Write on the repository.`,
      rateLimited ? 429 : 502,
    );
  }
  return new GitHubApiError(`GitHub API error (${status}): ${message}`, status >= 500 ? 502 : status);
}

async function githubRequest(
  method: "GET" | "PUT" | "DELETE",
  path: string,
  options: { query?: Record<string, string>; body?: unknown } = {},
): Promise<Response> {
  const { token } = getRepoConfig();
  const url = new URL(`${GITHUB_API_BASE}${path}`);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    url.searchParams.set(key, value);
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "pratheek-portfolio-blog",
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  try {
    return await fetch(url, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new GitHubApiError(`Could not reach GitHub: ${reason}`, 502);
  }
}

function contentsPath(filePath: string): string {
  const { repo } = getRepoConfig();
  return `/repos/${repo}/contents/${encodePath(filePath)}`;
}

/** Fetch a single file's contents + sha; returns null on 404. */
async function fetchFile(filePath: string): Promise<{ raw: string; sha: string } | null> {
  const { branch } = getRepoConfig();
  const response = await githubRequest("GET", contentsPath(filePath), { query: { ref: branch } });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw describeGitHubFailure(response.status, await readGitHubErrorMessage(response));
  }
  const data = (await response.json()) as GitHubContentItem | GitHubContentItem[];
  if (Array.isArray(data) || data.type !== "file") {
    throw new GitHubApiError(`${filePath} is not a file.`, 409);
  }
  if (data.encoding !== "base64" || typeof data.content !== "string") {
    throw new GitHubApiError(`${filePath} is too large to load through the GitHub contents API.`, 413);
  }
  return { raw: Buffer.from(data.content, "base64").toString("utf8"), sha: data.sha };
}

function toAdminPost(slug: string, raw: string, sha: string): AdminPost {
  const parsed = parseMarkdownPost(postPath(slug), raw);
  // The file name is the canonical identifier for admin operations.
  return { ...parsed, slug, sha };
}

function sortPosts(posts: AdminPost[]): AdminPost[] {
  return posts.sort((a, b) => {
    const dateCompare = b.publishedAt.localeCompare(a.publishedAt);
    if (dateCompare !== 0) return dateCompare;
    return a.title.localeCompare(b.title);
  });
}

function assertSlug(slug: unknown, label = "Slug"): string {
  const error = validatePostSlug(slug as string);
  if (error) throw new GitHubApiError(label === "Slug" ? error : `${label}: ${error}`, 400);
  return slug as string;
}

function assertSha(sha: unknown): string {
  if (typeof sha !== "string" || !SHA_PATTERN.test(sha)) {
    throw new GitHubApiError("A valid file sha is required. Reload the post and try again.", 400);
  }
  return sha;
}

function assertInput(input: BlogPostInput): void {
  const error = validatePostInput(input);
  if (error) throw new GitHubApiError(error, 400);
}

async function putFile(
  filePath: string,
  markdown: string,
  message: string,
  sha?: string,
): Promise<GitHubCommitResponse> {
  const { branch } = getRepoConfig();
  const body: Record<string, string> = {
    message,
    content: Buffer.from(markdown, "utf8").toString("base64"),
    branch,
  };
  if (sha) body.sha = sha;

  const response = await githubRequest("PUT", contentsPath(filePath), { body });
  if (!response.ok) {
    const ghMessage = await readGitHubErrorMessage(response);
    if (response.status === 409 || (response.status === 422 && /sha/i.test(ghMessage))) {
      throw new GitHubApiError(
        sha
          ? "This post was changed on GitHub since you loaded it. Reload to get the latest version, then reapply your edits."
          : "A post with this slug already exists.",
        409,
      );
    }
    if (response.status === 404 && sha) {
      throw new GitHubApiError("The post no longer exists on GitHub. Reload and try again.", 404);
    }
    throw describeGitHubFailure(response.status, ghMessage);
  }
  return (await response.json()) as GitHubCommitResponse;
}

async function deleteFile(filePath: string, sha: string, message: string): Promise<GitHubCommitResponse> {
  const { branch } = getRepoConfig();
  const response = await githubRequest("DELETE", contentsPath(filePath), {
    body: { message, sha, branch },
  });
  if (!response.ok) {
    const ghMessage = await readGitHubErrorMessage(response);
    if (response.status === 404) {
      throw new GitHubApiError("The post no longer exists on GitHub.", 404);
    }
    if (response.status === 409 || (response.status === 422 && /sha/i.test(ghMessage))) {
      throw new GitHubApiError(
        "This post was changed on GitHub since you loaded it. Reload and try again.",
        409,
      );
    }
    throw describeGitHubFailure(response.status, ghMessage);
  }
  return (await response.json()) as GitHubCommitResponse;
}

function toSaveResult(slug: string, markdown: string, commit: GitHubCommitResponse): SavePostResult {
  return {
    post: toAdminPost(slug, markdown, commit.content?.sha ?? ""),
    commitSha: commit.commit.sha,
    commitUrl: commit.commit.html_url,
  };
}

function normalizeInput(input: BlogPostInput): BlogPostInput {
  const externalUrl = typeof input.externalUrl === "string" ? input.externalUrl.trim() : "";
  return {
    slug: input.slug,
    title: input.title.trim(),
    date: input.date.trim(),
    summary: typeof input.summary === "string" ? input.summary.trim() : "",
    tags: Array.isArray(input.tags) ? input.tags : [],
    draft: input.draft === true,
    externalUrl: externalUrl || undefined,
    content: typeof input.content === "string" ? input.content : "",
  };
}

/** List every Markdown post in the blog directory, newest first. */
export async function listGitHubPosts(): Promise<AdminPost[]> {
  const { branch } = getRepoConfig();
  const response = await githubRequest("GET", contentsPath(BLOG_DIR), { query: { ref: branch } });
  if (response.status === 404) return [];
  if (!response.ok) {
    throw describeGitHubFailure(response.status, await readGitHubErrorMessage(response));
  }

  const items = (await response.json()) as GitHubContentItem[] | GitHubContentItem;
  if (!Array.isArray(items)) return [];

  const markdownFiles = items.filter(
    (item) => item.type === "file" && /\.md$/i.test(item.name),
  );

  const posts = await Promise.all(
    markdownFiles.map(async (item) => {
      const file = await fetchFile(item.path);
      if (!file) return null;
      const slug = item.name.replace(/\.md$/i, "");
      return toAdminPost(slug, file.raw, file.sha);
    }),
  );

  return sortPosts(posts.filter((post): post is AdminPost => post !== null));
}

/** Fetch a single post by slug, or null if it doesn't exist. */
export async function getGitHubPost(slug: string): Promise<AdminPost | null> {
  assertSlug(slug);
  const file = await fetchFile(postPath(slug));
  return file ? toAdminPost(slug, file.raw, file.sha) : null;
}

/** Create a brand-new post; 409 if the slug is taken. */
export async function createGitHubPost(rawInput: BlogPostInput): Promise<SavePostResult> {
  assertInput(rawInput);
  const input = normalizeInput(rawInput);

  if (await fetchFile(postPath(input.slug))) {
    throw new GitHubApiError(`A post with the slug "${input.slug}" already exists.`, 409);
  }

  const markdown = serializeMarkdownPost(input);
  const commit = await putFile(postPath(input.slug), markdown, `blog: publish ${input.slug}`);
  return toSaveResult(input.slug, markdown, commit);
}

/** Update a post in place, or rename it when `originalSlug` differs from `slug`. */
export async function updateGitHubPost(rawInput: UpdatePostInput): Promise<SavePostResult> {
  assertInput(rawInput);
  const sha = assertSha(rawInput.sha);
  const input = normalizeInput(rawInput);
  const markdown = serializeMarkdownPost(input);

  const originalSlug =
    rawInput.originalSlug === undefined || rawInput.originalSlug === null || rawInput.originalSlug === ""
      ? undefined
      : rawInput.originalSlug;

  if (originalSlug && originalSlug !== input.slug) {
    assertSlug(originalSlug, "Original slug");

    const original = await fetchFile(postPath(originalSlug));
    if (!original) {
      throw new GitHubApiError(`The original post "${originalSlug}" no longer exists on GitHub.`, 404);
    }
    if (original.sha !== sha) {
      throw new GitHubApiError(
        "This post was changed on GitHub since you loaded it. Reload to get the latest version, then reapply your edits.",
        409,
      );
    }
    if (await fetchFile(postPath(input.slug))) {
      throw new GitHubApiError(`A post with the slug "${input.slug}" already exists.`, 409);
    }

    const created = await putFile(
      postPath(input.slug),
      markdown,
      `blog: rename ${originalSlug} to ${input.slug}`,
    );

    try {
      await deleteFile(postPath(originalSlug), sha, `blog: remove ${originalSlug} (renamed to ${input.slug})`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new GitHubApiError(
        `Saved the post as "${input.slug}", but could not delete the old file "${originalSlug}.md": ${reason} ` +
          `Delete the old post manually to avoid a duplicate.`,
        502,
      );
    }

    return toSaveResult(input.slug, markdown, created);
  }

  const commit = await putFile(postPath(input.slug), markdown, `blog: update ${input.slug}`, sha);
  return toSaveResult(input.slug, markdown, commit);
}

/** Delete a post; requires the current file sha (optimistic concurrency). */
export async function deleteGitHubPost(slug: string, sha: string): Promise<DeletePostResult> {
  assertSlug(slug);
  assertSha(sha);
  const commit = await deleteFile(postPath(slug), sha, `blog: delete ${slug}`);
  return { deleted: true, slug, commitUrl: commit.commit.html_url };
}
