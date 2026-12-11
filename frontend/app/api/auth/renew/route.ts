import { type NextRequest, NextResponse } from "next/server";
import { API_URL } from "@/lib/api";
import { safeNext } from "@/lib/client-api";

/**
 * GET /api/auth/renew?next=/somewhere — silent renewal for page loads (D-020).
 * A server-rendered page can't set cookies, and the refresh cookie only travels to /api/auth/*,
 * so a page whose access cookie expired redirects here. This route (under /api/auth, so the
 * browser sends the refresh cookie) asks the api to rotate it, passes the new cookies on, and
 * sends the user back. If the refresh fails, it's the login page.
 * (This file wins over the /api/* rewrite: file routes are matched before rewrites.)
 */
export async function GET(request: NextRequest) {
  const next = safeNext(request.nextUrl.searchParams.get("next"));
  const upstream = await fetch(`${API_URL}/api/auth/refresh`, {
    method: "POST",
    headers: { cookie: request.headers.get("cookie") ?? "" },
    cache: "no-store",
  }).catch(() => null);

  const ok = upstream && (upstream.ok || upstream.status === 409);
  const target = ok ? next : `/login?next=${encodeURIComponent(next)}`;
  const response = NextResponse.redirect(new URL(target, request.url), 303);
  for (const cookie of upstream?.headers.getSetCookie() ?? []) {
    response.headers.append("set-cookie", cookie);
  }
  return response;
}
