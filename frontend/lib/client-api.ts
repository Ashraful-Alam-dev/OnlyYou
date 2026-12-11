// Browser-side calls to the api, always through this app's /api/* proxy (same origin, so the
// HttpOnly session cookies go along automatically; JS never sees them, D-020).

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
  get code(): string | undefined {
    return this.body.code as string | undefined;
  }
  /** Validation messages from the api, e.g. ["phone must look like 01712345678"]. */
  get fields(): string[] {
    return (this.body.fields as string[] | undefined) ?? [];
  }
  get retryAfter(): number | undefined {
    return this.body.retryAfter as number | undefined;
  }
}

let renewing: Promise<boolean> | null = null;

/**
 * Trade the refresh cookie for a new access cookie. One renewal at a time per tab; a 409 means
 * another tab renewed a moment ago and the browser already holds the new cookies.
 */
export function renewSession(): Promise<boolean> {
  renewing ??= fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" })
    .then((r) => r.ok || r.status === 409)
    .catch(() => false)
    .finally(() => {
      renewing = null;
    });
  return renewing;
}

type Options = { method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"; body?: unknown };

/**
 * JSON request to `/api${path}`. When the access cookie has expired (401), renews the session
 * silently and retries once; if that fails too, the user is sent to /login.
 */
export async function api<T>(path: string, { method = "GET", body }: Options = {}): Promise<T> {
  const send = () =>
    fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  let res = await send();
  if (res.status === 401 && !path.startsWith("/auth/")) {
    if (await renewSession()) {
      res = await send();
    } else {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      // A full page load on purpose: it drops every piece of in-memory state of the old session.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/login?next=${next}`);
    }
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message =
      typeof data.message === "string" ? data.message : "Oops, Cupid tripped over a cable. Please try again.";
    throw new ApiError(res.status, message, data);
  }
  return data as T;
}

/** Map api validation messages ("phone must …") to the form field they start with. */
export function fieldErrors(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError)) return {};
  const out: Record<string, string> = {};
  for (const msg of err.fields) {
    const name = msg.split(" ")[0];
    out[name] ??= msg.charAt(0).toUpperCase() + msg.slice(1) + ".";
  }
  return out;
}

/** A friendly toast line for any error. */
export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429 && err.retryAfter) {
      const mins = Math.ceil(err.retryAfter / 60);
      return `${err.message} (try again in ${err.retryAfter < 90 ? `${err.retryAfter} s` : `${mins} min`})`;
    }
    return err.message;
  }
  return "Can't reach OnlyYou. Check your internet and try again.";
}

/** Only same-site relative paths, so ?next= can't send anyone to another website. */
export function safeNext(next: string | null | undefined, fallback = "/onboarding"): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : fallback;
}

export type Me = {
  id: string;
  email: string;
  role: "user" | "admin";
  name: string;
  completion: number;
  university: { slug: string; name: string } | null;
};
