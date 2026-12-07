import type { BlogPost } from "./blog-parser";
import type { BlogPostInput } from "./blog-serializer";

export type { BlogPostInput };

export interface AdminPost extends BlogPost {
  sha: string;
}

export interface AuthStatus {
  authenticated: boolean;
  configured: boolean;
  missingEnv: string[];
}

export interface SavePostResponse {
  post: AdminPost;
  commitSha: string;
  commitUrl: string;
}

export interface DeletePostResponse {
  deleted: true;
  slug: string;
  commitUrl: string;
}

export class AdminApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
  }
}

const DEV_SERVER_MESSAGE =
  "Blog API is unavailable on the Vite dev server. Run with 'vercel dev' locally or deploy to Vercel.";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body !== undefined) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new AdminApiError("Network error: could not reach the blog API.", 0);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    const text = await response.text().catch(() => "");
    // Vite's SPA fallback (or any HTML page) means no serverless API is running.
    if (contentType.includes("text/html") || /^\s*<(?:!doctype|html)/i.test(text)) {
      throw new AdminApiError(DEV_SERVER_MESSAGE, 503);
    }
    throw new AdminApiError(
      `Unexpected response from the blog API (HTTP ${response.status}).`,
      response.ok ? 502 : response.status,
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new AdminApiError("The blog API returned malformed JSON.", 502);
  }

  if (!response.ok) {
    const message =
      data && typeof data === "object" && typeof (data as { error?: unknown }).error === "string"
        ? (data as { error: string }).error
        : `Request failed (HTTP ${response.status}).`;
    throw new AdminApiError(message, response.status);
  }

  return data as T;
}

export function fetchAuthStatus(): Promise<AuthStatus> {
  return request<AuthStatus>("/api/auth");
}

export function loginAdmin(password: string): Promise<{ authenticated: boolean }> {
  return request<{ authenticated: boolean }>("/api/auth", {
    method: "POST",
    body: JSON.stringify({ password }),
  });
}

export async function logoutAdmin(): Promise<void> {
  await request<{ authenticated: boolean }>("/api/auth", { method: "DELETE" });
}

export function fetchAdminPosts(): Promise<{ posts: AdminPost[]; repo: string; branch: string }> {
  return request<{ posts: AdminPost[]; repo: string; branch: string }>("/api/posts");
}

export function createAdminPost(input: BlogPostInput): Promise<SavePostResponse> {
  return request<SavePostResponse>("/api/posts", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateAdminPost(
  input: BlogPostInput & { sha: string; originalSlug?: string },
): Promise<SavePostResponse> {
  return request<SavePostResponse>("/api/posts", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteAdminPost(slug: string, sha: string): Promise<DeletePostResponse> {
  return request<DeletePostResponse>("/api/posts", {
    method: "DELETE",
    body: JSON.stringify({ slug, sha }),
  });
}
