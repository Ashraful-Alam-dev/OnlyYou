import type Redis from 'ioredis';

/**
 * Close a Redis client without failing what is still in flight. disconnect() rejects pending
 * commands with "Connection is closed" (an emit or a socketsJoin published a moment before
 * shutdown then surfaces as an unhandled rejection); quit() lets them answer first. If Redis
 * doesn't answer within `ms`, drop the connection anyway so shutdown never hangs.
 */
export async function closeRedis(client: Redis, ms = 2_000): Promise<void> {
  if (client.status !== 'ready') {
    client.disconnect();
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    client.quit().catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        client.disconnect();
        resolve();
      }, ms);
    }),
  ]);
  clearTimeout(timer);
}
