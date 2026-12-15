import { objective } from '../db/schema';

/** Cached first discover page per objective (system_design §6): dropped on my profile change, shot or block. */
export const discoverKeys = (userId: string) => objective.enumValues.map((o) => `discover:${userId}:${o}:first`);

/** Cached best-match result (system_design §6): dropped when my embedding or my filters change, and on block. */
export const bestMatchKey = (userId: string) => `bestmatch:${userId}`;

/** My own profile page (GET /me/profile): dropped by ProfilesService.invalidate on any change of mine. */
export const myProfileKey = (userId: string) => `me:${userId}`;

/** My discover gate (profile row + "has a main photo"): dropped with my other keys on any change of mine. */
export const viewerKey = (userId: string) => `viewer:${userId}`;

/** The bell badge: dropped whenever a notification of mine is added or read. */
export const unreadKey = (userId: string) => `notif:unread:${userId}`;

/** Every per-user cache key, for jobs that change many accounts at once (suspend, lift, anonymise). */
export const userCacheKeys = (userId: string) => [
  `profile:${userId}`,
  myProfileKey(userId),
  viewerKey(userId),
  unreadKey(userId),
  bestMatchKey(userId),
  ...discoverKeys(userId),
];

/** Version counter in every cached admin list key (RedisService.version/bump). */
export const ADMIN_VERSION = 'admin';
/** The admin dashboard numbers. */
export const ADMIN_STATS_KEY = 'admin:stats';
