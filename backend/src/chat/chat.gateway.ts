import { Inject, Logger, OnModuleDestroy } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { eq, sql } from 'drizzle-orm';
import type { Server, Socket } from 'socket.io';
import { isSuspended, Public } from '../auth/guards';
import { RateLimitService, TooManyRequestsException } from '../common/rate-limit.service';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { users } from '../db/schema';
import { RealtimeService, rooms } from '../realtime/realtime.service';
import { ChatService } from './chat.service';

type Data = { userId: string; sid: string };
type Ack = { ok: true; [k: string]: unknown } | { ok: false; error: string; code?: string; retryAfter?: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An error the handshake middleware hands the client as `connect_error` (err.data.code). */
const refusal = (message: string, code: 'bad_ticket' | 'not_allowed' | 'unavailable') =>
  Object.assign(new Error(message), { data: { code } });

/**
 * Chat over Socket.IO (system_design §4.7).
 *
 * - Auth is a single-use ticket from POST /api/realtime/ticket (D-011), checked in a handshake
 *   middleware: a socket without a valid ticket never connects, and the client learns why from
 *   `connect_error` (bad_ticket → fetch a new ticket; not_allowed → stop retrying).
 * - Every event checks the match again in PostgreSQL, so an unmatch, block or suspension stops
 *   messages at once, even on a socket that was open before.
 * - Nothing a client sends can crash the process: every handler is wrapped, database or Redis
 *   failures come back as an ack `{ ok: false }` the client can retry.
 * - Database work per socket is kept small: one query to join rooms on connect, `last_seen_at`
 *   written at most every 5 minutes, typing and presence never touch PostgreSQL.
 *
 * `@Public()`: the global HTTP AuthGuard would look for a cookie on every event; here the
 * ticket checked at handshake time is the auth.
 */
@Public()
@WebSocketGateway()
export class ChatGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  private readonly logger = new Logger('ChatGateway');
  private server!: Server;
  /** Set before Nest closes the socket server and its Redis clients: no more broadcasts then. */
  private closing = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly chat: ChatService,
    private readonly realtime: RealtimeService,
    private readonly limits: RateLimitService,
  ) {}

  afterInit(server: Server) {
    this.server = server;
    this.realtime.attach(server);
    server.use((socket, next) => {
      this.authenticate(socket).then(
        () => next(),
        (err: Error & { data?: unknown }) => next(err.data ? err : refusal('Chat is unavailable right now.', 'unavailable')),
      );
    });
  }

  onModuleDestroy() {
    this.closing = true;
  }

  private async authenticate(socket: Socket): Promise<void> {
    // Per-IP cap on handshakes, so a broken client in a reconnect loop can't hammer the database.
    try {
      await this.limits.hit('ws-connect', socket.handshake.address || 'unknown', 30, 60);
    } catch (err) {
      if (err instanceof TooManyRequestsException) throw refusal('Too many reconnects. Waiting a moment…', 'unavailable');
      throw err;
    }
    const claims = await this.chat.redeem(socket.handshake.auth?.ticket);
    if (!claims) throw refusal('Your chat ticket expired. Reconnecting…', 'bad_ticket');
    const [u] = await this.db
      .select({ id: users.id, status: users.status, suspendedUntil: users.suspendedUntil, deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.id, claims.userId));
    if (!u || u.deletedAt || isSuspended(u)) throw refusal('Your account cannot chat right now.', 'not_allowed');
    socket.data = { userId: u.id, sid: claims.sid } satisfies Data;
  }

  async handleConnection(socket: Socket) {
    const { userId, sid } = socket.data as Data;
    try {
      const matches = await this.chat.activeMatches(userId);
      await socket.join([rooms.user(userId), rooms.sid(sid), ...matches.map((m) => rooms.match(m.id))]);
      const wasOnline = (await this.chat.onlineMany([userId])).size > 0;
      await this.chat.setOnline(userId);
      // Written at most every 5 minutes: a flapping connection must not turn into a write storm.
      await this.db.execute(sql`
        UPDATE users SET last_seen_at = now()
        WHERE id = ${userId}::uuid AND (last_seen_at IS NULL OR last_seen_at < now() - interval '5 minutes')
      `);
      if (!wasOnline) for (const m of matches) socket.to(rooms.match(m.id)).emit('presence', { userId, online: true });
      // Rooms are joined: the client may send now (and should refetch anything it missed).
      socket.emit('ready', { userId });
    } catch (err) {
      this.logger.warn(`connect setup failed for ${userId}: ${(err as Error).message}`);
      socket.emit('server:error', { message: 'Chat is unavailable right now. Retrying…', code: 'unavailable' });
      // Client-side reconnect logic takes over (with a fresh ticket and backoff).
      socket.disconnect(true);
    }
  }

  async handleDisconnect(socket: Socket) {
    const data = socket.data as Partial<Data>;
    // On shutdown every socket disconnects at once; presence expires by itself, so skip the work.
    if (!data.userId || this.closing) return;
    try {
      // Another tab may still be open: offline only when the last socket of this user is gone.
      const left = await this.server.in(rooms.user(data.userId)).fetchSockets();
      if (left.length > 0) return;
      await this.chat.setOffline(data.userId);
      const matches = await this.chat.activeMatches(data.userId);
      for (const m of matches) this.server.to(rooms.match(m.id)).emit('presence', { userId: data.userId, online: false });
    } catch (err) {
      // Presence expires on its own after 60 s; nothing else depends on this.
      this.logger.debug?.(`disconnect cleanup skipped: ${(err as Error).message}`);
    }
  }

  /** { matchId, clientId, body } → ack { ok, message } ; everyone in the match gets message:new. */
  @SubscribeMessage('message:send')
  async send(@ConnectedSocket() socket: Socket, @MessageBody() p: { matchId?: string; clientId?: string; body?: string }): Promise<Ack> {
    const me = (socket.data as Partial<Data>).userId;
    if (!me) return NOT_READY;
    if (!p || !isUuid(p.matchId) || !isUuid(p.clientId) || typeof p.body !== 'string') {
      return { ok: false, error: 'That message looks broken.', code: 'bad_request' };
    }
    return this.guard(async () => {
      await this.limits.hit('msg', me, 10, 5);
      const { message, duplicate, other } = await this.chat.send(me, p.matchId!, p.clientId!, p.body!);
      if (!duplicate) {
        // The sender's other tabs get it too (they are in the same match room).
        this.server.to(rooms.match(message.matchId)).emit('message:new', message);
        // The other side's chat list and badge, even if their socket isn't in the room yet.
        this.server.to(rooms.user(other)).emit('chats:changed', { matchId: message.matchId });
      }
      return { ok: true, message, duplicate };
    });
  }

  /** { matchId, upToId } → the other side sees "Seen". */
  @SubscribeMessage('message:read')
  async read(@ConnectedSocket() socket: Socket, @MessageBody() p: { matchId?: string; upToId?: number }): Promise<Ack> {
    const me = (socket.data as Partial<Data>).userId;
    if (!me) return NOT_READY;
    if (!p || !isUuid(p.matchId) || !Number.isSafeInteger(p.upToId) || p.upToId! < 0) return { ok: false, error: 'Bad read mark.', code: 'bad_request' };
    return this.guard(async () => {
      await this.limits.hit('msg-read', me, 30, 10);
      const lastReadId = await this.chat.markRead(me, p.matchId!, p.upToId!);
      this.server.to(rooms.match(p.matchId!)).emit('message:read', { matchId: p.matchId, userId: me, upToId: lastReadId });
      this.server.to(rooms.user(me)).emit('chats:changed', { matchId: p.matchId });
      return { ok: true, lastReadId };
    });
  }

  /** { matchId, typing } relayed to the other side, only inside a room this socket joined. No database. */
  @SubscribeMessage('typing')
  typing(@ConnectedSocket() socket: Socket, @MessageBody() p: { matchId?: string; typing?: boolean }) {
    if (!p || !isUuid(p.matchId) || !socket.rooms.has(rooms.match(p.matchId!))) return;
    socket.to(rooms.match(p.matchId!)).emit('typing', { matchId: p.matchId, userId: (socket.data as Data).userId, typing: p.typing !== false });
  }

  /** The client pings every ~25 s; the online flag lives 60 s. Redis only. */
  @SubscribeMessage('presence:ping')
  async ping(@ConnectedSocket() socket: Socket) {
    const me = (socket.data as Partial<Data>).userId;
    if (me) await this.chat.setOnline(me).catch(() => undefined);
  }

  /** Errors become acks the client can show; nothing crashes the socket. */
  private async guard(fn: () => Promise<Ack>): Promise<Ack> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof TooManyRequestsException) {
        return { ok: false, error: 'Slow down a little, Romeo 🐢', code: 'rate_limited', retryAfter: err.retryAfterSeconds };
      }
      const res = (err as { getResponse?: () => unknown }).getResponse?.();
      if (res && typeof res === 'object') {
        const r = res as { message?: string; code?: string };
        return { ok: false, error: r.message ?? 'Something went wrong.', code: r.code };
      }
      this.logger.warn(`chat event failed: ${(err as Error).message}`);
      return { ok: false, error: 'Message not sent. Tap to retry.', code: 'server_error' };
    }
  }
}

/** An event that arrived before `ready`: the client retries. */
const NOT_READY: Ack = { ok: false, error: 'Still connecting…', code: 'not_ready' };

const isUuid = (x: unknown): x is string => typeof x === 'string' && UUID.test(x);
