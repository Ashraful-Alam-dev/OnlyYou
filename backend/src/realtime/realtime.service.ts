import { Global, Injectable, Logger, Module } from '@nestjs/common';
import type { Server } from 'socket.io';

/** Socket.IO rooms (system_design §4.7). With the Redis adapter they span every api instance. */
export const rooms = {
  user: (id: string) => `user:${id}`,
  /** one login family: "log out" on one device closes that device's sockets only */
  sid: (sid: string) => `sid:${sid}`,
  match: (id: string) => `match:${id}`,
};

/**
 * The one door for pushing to browsers from anywhere in the api (shots, blocks, logout,
 * suspension). The ChatGateway hands it the server once it starts; before that (and in the
 * worker, which has no sockets) every call is a no-op.
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger('Realtime');
  private server?: Server;

  attach(server: Server) {
    this.server = server;
  }

  toUser(userId: string, event: string, data: unknown = {}) {
    this.server?.to(rooms.user(userId)).emit(event, data);
  }

  toMatch(matchId: string, event: string, data: unknown = {}) {
    this.server?.to(rooms.match(matchId)).emit(event, data);
  }

  /** Logout, logout everywhere, password reset, suspension: their sockets close at once. */
  disconnectSessions(familyIds: string[]) {
    if (!this.server || familyIds.length === 0) return;
    this.server.in(familyIds.map(rooms.sid)).disconnectSockets(true);
    this.logger.log(`disconnected ${familyIds.length} session(s)`);
  }

  disconnectUser(userId: string) {
    this.server?.in(rooms.user(userId)).disconnectSockets(true);
  }

  /** Unmatch / block: both sides leave the match room and their open chat closes. */
  closeMatch(matchId: string, userIds: string[]) {
    if (!this.server) return;
    this.server.to(rooms.match(matchId)).emit('match:closed', { matchId });
    this.server.to(userIds.map(rooms.user)).emit('chats:changed', { matchId });
    this.server.in(userIds.map(rooms.user)).socketsLeave(rooms.match(matchId));
  }

  /** A new match: both sides' sockets join its room, so chat works without reconnecting. */
  openMatch(matchId: string, userIds: string[]) {
    this.server?.in(userIds.map(rooms.user)).socketsJoin(rooms.match(matchId));
  }
}

@Global()
@Module({ providers: [RealtimeService], exports: [RealtimeService] })
export class RealtimeModule {}
