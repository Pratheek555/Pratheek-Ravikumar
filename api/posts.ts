import type { BlogPostInput } from "../src/lib/blog-serializer.js";
import {
  GitHubApiError,
  createGitHubPost,
  deleteGitHubPost,
  getGitHubPost,
  listGitHubPosts,
  updateGitHubPost,
} from "./_lib/github.js";
import {
  getMissingEnv,
  getServerConfig,
  isSameOriginMutation,
  jsonResponse,
  readJsonBody,
  verifySessionCookie,
} from "./_lib/session.js";

/** Shared guard: config (503) → session (401) → same-origin for mutations (403). */
function guard(request: Request, mutation: boolean): Response | null {
  const missingEnv = getMissingEnv();
  if (missingEnv.length > 0) {
    return jsonResponse(
      { error: `Blog admin is not configured. Missing: ${missingEnv.join(", ")}.`, missingEnv },
      503,
    );
  }
  if (!verifySessionCookie(request)) {
    return jsonResponse({ error: "Not authenticated. Please log in again." }, 401);
  }
  if (mutation && !isSameOriginMutation(request)) {
    return jsonResponse({ error: "Cross-origin request rejected." }, 403);
  }
  return null;
}

function handleError(error: unknown): Response {
  if (error instanceof GitHubApiError) {
    return jsonResponse({ error: error.message }, error.status);
  }
  console.error("[api/posts] Unexpected error:", error);
  return jsonResponse({ error: "Unexpected server error." }, 500);
}

/** Pick only known fields from an untrusted body; validation happens downstream. */
function toPostInput(body: Record<string, unknown>): BlogPostInput {
  return {
    slug: body.slug as string,
    title: body.title as string,
    date: body.date as string,
    summary: (body.summary ?? "") as string,
    tags: (body.tags ?? []) as string[],
    draft: (body.draft ?? false) as boolean,
    externalUrl: (body.externalUrl ?? undefined) as string | undefined,
    content: (body.content ?? "") as string,
  };
}

export async function GET(request: Request): Promise<Response> {
  const denied = guard(request, false);
  if (denied) return denied;

  try {
    const slug = new URL(request.url).searchParams.get("slug");
    if (slug !== null) {
      const post = await getGitHubPost(slug);
      if (!post) return jsonResponse({ error: `Post "${slug}" was not found.` }, 404);
      return jsonResponse({ post });
    }

    const { githubRepo, githubBranch } = getServerConfig();
    const posts = await listGitHubPosts();
    return jsonResponse({ posts, repo: githubRepo, branch: githubBranch });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const denied = guard(request, true);
  if (denied) return denied;

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: "Request body must be a JSON object." }, 400);

  try {
    const result = await createGitHubPost(toPostInput(body));
    return jsonResponse(result, 201);
  } catch (error) {
    return handleError(error);
  }
}

export async function PUT(request: Request): Promise<Response> {
  const denied = guard(request, true);
  if (denied) return denied;

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: "Request body must be a JSON object." }, 400);

  try {
    const result = await updateGitHubPost({
      ...toPostInput(body),
      sha: body.sha as string,
      originalSlug: (body.originalSlug ?? undefined) as string | undefined,
    });
    return jsonResponse(result, 200);
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const denied = guard(request, true);
  if (denied) return denied;

  const body = await readJsonBody(request);
  const params = new URL(request.url).searchParams;
  const slug = body?.slug ?? params.get("slug");
  const sha = body?.sha ?? params.get("sha");

  try {
    const result = await deleteGitHubPost(slug as string, sha as string);
    return jsonResponse(result, 200);
  } catch (error) {
    return handleError(error);
  }
}
