import "server-only";

/** Base URL of the NestJS API, for server components and server actions. */
export const API_URL = process.env.API_URL ?? "http://localhost:4100";

export type Health = {
  status: "ok" | "error";
  db: "up" | "down";
  pgvector: "up" | "down";
  redis: "up" | "down";
  cloudinary: "up" | "down";
};

/** Live health of every dependency. Never cached: it must show the truth right now. */
export async function getHealth(): Promise<Health> {
  const res = await fetch(`${API_URL}/api/health`, { cache: "no-store" });
  // 503 still carries the JSON body with which part is down.
  if (res.status !== 200 && res.status !== 503) {
    throw new Error(`API answered ${res.status}`);
  }
  return (await res.json()) as Health;
}
