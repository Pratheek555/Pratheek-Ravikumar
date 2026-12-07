import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE_NAME = "blog_admin_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

const DEFAULT_GITHUB_REPO = "Pratheek555/Pratheek-Ravikumar";
const DEFAULT_GITHUB_BRANCH = "main";

export interface ServerConfig {
  adminPassword: string;
  githubToken: string;
  githubRepo: string;
  githubBranch: string;
  sessionSecret: string;
}

function readEnv(name: string): string {
  return (process.env[name] ?? "").trim();
}

export function getServerConfig(): ServerConfig {
  // Passwords are compared verbatim (no trim) so intentional whitespace still works.
  const adminPassword = process.env.BLOG_ADMIN_PASSWORD ?? "";
  return {
    adminPassword,
    githubToken: readEnv("GITHUB_TOKEN"),
    githubRepo: readEnv("GITHUB_REPO") || DEFAULT_GITHUB_REPO,
    githubBranch: readEnv("GITHUB_BRANCH") || DEFAULT_GITHUB_BRANCH,
    sessionSecret: process.env.BLOG_SESSION_SECRET ?? "",
  };
}

/** Names of required environment variables that are not set. */
export function getMissingEnv(): string[] {
  const missing: string[] = [];
  if (!process.env.BLOG_ADMIN_PASSWORD) missing.push("BLOG_ADMIN_PASSWORD");
  if (!readEnv("GITHUB_TOKEN")) missing.push("GITHUB_TOKEN");
  return missing;
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Constant-time password check. Both sides are hashed first so the comparison
 * is always over equal-length buffers and the password length never leaks.
 */
export function verifyAdminPassword(candidate: string): boolean {
  const { adminPassword } = getServerConfig();
  if (!adminPassword || typeof candidate !== "string") {
    return false;
  }
  return timingSafeEqual(sha256(candidate), sha256(adminPassword));
}

/**
 * HMAC key: explicit BLOG_SESSION_SECRET, else derived from the admin password
 * (so rotating the password also invalidates every existing session).
 */
function getSigningKey(): Buffer | null {
  const { sessionSecret, adminPassword } = getServerConfig();
  if (sessionSecret) return sha256(`blog-session-secret:${sessionSecret}`);
  if (adminPassword) return sha256(`blog-session:${adminPassword}`);
  return null;
}

function base64UrlEncode(value: Buffer | string): string {
  return Buffer.from(value).toString("base64url");
}

function sign(payload: string, key: Buffer): Buffer {
  return createHmac("sha256", key).update(payload, "utf8").digest();
}

/** Create a signed session token: base64url(JSON{exp}) + "." + base64url(HMAC). */
export function createSessionToken(nowMs: number = Date.now()): string {
  const key = getSigningKey();
  if (!key) {
    throw new Error("Cannot create a session: BLOG_ADMIN_PASSWORD is not configured.");
  }
  const exp = Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS;
  const payload = base64UrlEncode(JSON.stringify({ exp }));
  const signature = base64UrlEncode(sign(payload, key));
  return `${payload}.${signature}`;
}

/** Verify a raw token string (signature + expiry). */
export function verifySessionToken(token: string, nowMs: number = Date.now()): boolean {
  const key = getSigningKey();
  if (!key || typeof token !== "string") return false;

  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const [payload, signature] = parts;

  const expected = sign(payload, key);
  let provided: Buffer;
  try {
    provided = Buffer.from(signature, "base64url");
  } catch {
    return false;
  }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return false;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      exp?: unknown;
    };
    return typeof decoded.exp === "number" && decoded.exp * 1000 > nowMs;
  } catch {
    return false;
  }
}

export function parseCookies(header: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    if (!name || name in cookies) continue;
    const rawValue = part.slice(index + 1).trim();
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }
  return cookies;
}

/** True when the request carries a valid, unexpired admin session cookie. */
export function verifySessionCookie(request: Request): boolean {
  const token = parseCookies(request.headers.get("cookie"))[SESSION_COOKIE_NAME];
  return token ? verifySessionToken(token) : false;
}

export function isHttpsRequest(request: Request): boolean {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    return forwardedProto.split(",")[0].trim().toLowerCase() === "https";
  }
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

function cookieAttributes(request: Request): string {
  const attributes = ["Path=/api", "HttpOnly", "SameSite=Strict"];
  if (isHttpsRequest(request)) attributes.push("Secure");
  return attributes.join("; ");
}

export function buildSessionCookieHeader(request: Request, token: string = createSessionToken()): string {
  return `${SESSION_COOKIE_NAME}=${token}; ${cookieAttributes(request)}; Max-Age=${SESSION_TTL_SECONDS}`;
}

export function buildClearSessionCookieHeader(request: Request): string {
  return `${SESSION_COOKIE_NAME}=; ${cookieAttributes(request)}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

function getRequestHost(request: Request): string | null {
  const forwardedHost = request.headers.get("x-forwarded-host");
  if (forwardedHost) return forwardedHost.split(",")[0].trim().toLowerCase();
  const host = request.headers.get("host");
  if (host) return host.trim().toLowerCase();
  try {
    return new URL(request.url).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * CSRF defense-in-depth for mutating requests (the cookie is also SameSite=Strict).
 * - If `Origin` is present, its host must match the request host.
 * - Otherwise, if `Sec-Fetch-Site` is present, it must be same-origin/none.
 */
export function isSameOriginMutation(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin) {
    if (origin === "null") return false;
    let originHost: string;
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      return false;
    }
    const requestHost = getRequestHost(request);
    return requestHost !== null && originHost === requestHost;
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite) {
    return fetchSite === "same-origin" || fetchSite === "none";
  }

  return true;
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

/** Parse a JSON request body; returns `null` for missing/invalid/non-object JSON. */
export async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text();
    if (!text.trim()) return null;
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
