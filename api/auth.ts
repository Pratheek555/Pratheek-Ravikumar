import {
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  getMissingEnv,
  isSameOriginMutation,
  jsonResponse,
  readJsonBody,
  verifyAdminPassword,
  verifySessionCookie,
} from "./_lib/session.js";

const MAX_PASSWORD_LENGTH = 1024;

/** Session status + configuration health (never reveals secret values). */
export function GET(request: Request): Response {
  const missingEnv = getMissingEnv();
  return jsonResponse({
    authenticated: missingEnv.includes("BLOG_ADMIN_PASSWORD") ? false : verifySessionCookie(request),
    configured: missingEnv.length === 0,
    missingEnv,
  });
}

/** Log in with `{ password }`; sets an HttpOnly signed session cookie. */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginMutation(request)) {
    return jsonResponse({ error: "Cross-origin request rejected." }, 403);
  }
  if (getMissingEnv().includes("BLOG_ADMIN_PASSWORD")) {
    return jsonResponse({ error: "BLOG_ADMIN_PASSWORD is not configured on the server." }, 503);
  }

  const body = await readJsonBody(request);
  const password = body?.password;
  if (typeof password !== "string" || !password || password.length > MAX_PASSWORD_LENGTH) {
    return jsonResponse({ error: "Password is required." }, 400);
  }

  if (!verifyAdminPassword(password)) {
    return jsonResponse({ error: "Incorrect password." }, 401);
  }

  return jsonResponse({ authenticated: true }, 200, {
    "Set-Cookie": buildSessionCookieHeader(request),
  });
}

/** Log out: clears the session cookie. */
export function DELETE(request: Request): Response {
  if (!isSameOriginMutation(request)) {
    return jsonResponse({ error: "Cross-origin request rejected." }, 403);
  }
  return jsonResponse({ authenticated: false }, 200, {
    "Set-Cookie": buildClearSessionCookieHeader(request),
  });
}
