import "server-only";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { API_URL } from "./api";
import type { Me } from "./client-api";

const ACCESS_COOKIES = ["oy_at", "__Host-oy_at"];

/**
 * GET `/api${path}` as the signed-in user, from a server-rendered page. No access cookie
 * (expired after 15 min) or a 401 → /api/auth/renew, which rotates the refresh token and comes
 * back to `returnPath`. Reads cookies, so call it inside a <Suspense> boundary (cacheComponents).
 */
export async function serverApi<T>(path: string, returnPath: string): Promise<T> {
  const jar = await cookies();
  const access = ACCESS_COOKIES.map((n) => jar.get(n)).find(Boolean);
  const renew = `/api/auth/renew?next=${encodeURIComponent(returnPath)}`;
  if (!access) redirect(renew);

  const res = await fetch(`${API_URL}/api${path}`, {
    headers: { cookie: `${access.name}=${access.value}` },
    cache: "no-store",
  });
  if (res.status === 401) redirect(renew);
  if (res.status === 403) {
    const body = (await res.json().catch(() => ({}))) as { code?: string };
    redirect(body.code === "members_only" ? "/admin" : "/login?reason=suspended");
  }
  if (res.status === 404) notFound();
  if (!res.ok) throw new Error(`API answered ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Admins have their own app (/admin): send them there from the member pages. Reads the role claim
 * of the access cookie for routing only; the api checks the signature on every request anyway.
 */
export async function redirectAdmins(): Promise<void> {
  const jar = await cookies();
  const access = ACCESS_COOKIES.map((n) => jar.get(n)).find(Boolean);
  const payload = access?.value.split(".")[1];
  if (!payload) return;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { role?: string };
    if (claims.role === "admin") redirect("/admin");
  } catch (err) {
    if (err instanceof SyntaxError) return; // not a JWT: let serverApi deal with it
    throw err; // the redirect itself
  }
}

/** The signed-in user (or a redirect to renew / login). */
export function requireUser(path: string): Promise<Me> {
  return serverApi<Me>("/auth/me", path);
}
