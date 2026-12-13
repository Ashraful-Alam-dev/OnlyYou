import { INestApplicationContext, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import { closeRedis } from '../redis/close';

/**
 * Socket.IO over the Redis adapter: an event emitted on api-1 reaches a socket on api-2, so two
 * instances still chat (system_design §4.7). Channels live under "<REDIS_PREFIX>:socket.io", so
 * FeePay and the test run never hear our events (D-003). The browser connects straight to the
 * api (Next rewrites don't carry WebSockets), so CORS allows only the web origin.
 *
 * If Redis is down the adapter cannot fan out, but sockets on this instance keep working: its
 * clients reconnect forever in the background and only log while they wait.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly log = new Logger('RedisIoAdapter');
  private clients: Redis[] = [];

  constructor(private readonly ctx: INestApplicationContext) {
    super(ctx);
  }

  createIOServer(port: number, options?: ServerOptions): Server {
    const config = this.ctx.get(ConfigService);
    const server = super.createIOServer(port, {
      ...(options as ServerOptions),
      cors: { origin: config.getOrThrow<string>('WEB_ORIGIN'), credentials: false },
      // A missed heartbeat for ~45 s drops the socket; the client reconnects with a new ticket.
      pingInterval: 20_000,
      pingTimeout: 25_000,
      // Chat messages are ≤ 2000 characters; nothing legitimate is bigger than this.
      maxHttpBufferSize: 64 * 1024,
      // No connectionStateRecovery: the pub/sub Redis adapter can't replay missed events. The
      // client instead refetches each open chat after `messages.id` it last saw (see the chat UI).
    }) as Server;
    const pub = new Redis(config.getOrThrow<string>('REDIS_URL'), {
      maxRetriesPerRequest: null,
      keepAlive: 10_000,
      retryStrategy: (times) => Math.min(times * 500, 10_000),
    });
    const sub = pub.duplicate();
    for (const c of [pub, sub]) c.on('error', (err) => this.log.warn(err.message));
    this.clients = [pub, sub];
    server.adapter(createAdapter(pub, sub, { key: `${config.getOrThrow<string>('REDIS_PREFIX')}:socket.io` }));
    return server;
  }

  async close(server: Server): Promise<void> {
    await super.close(server);
    await Promise.all(this.clients.map((c) => closeRedis(c)));
  }
}
