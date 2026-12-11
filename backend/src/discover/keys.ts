import { objective } from '../db/schema';

/** Cached first discover page per objective (system_design §6): dropped on my profile change, shot or block. */
export const discoverKeys = (userId: string) => objective.enumValues.map((o) => `discover:${userId}:${o}:first`);

/** Cached best-match result (system_design §6): dropped when my embedding or my filters change, and on block. */
export const bestMatchKey = (userId: string) => `bestmatch:${userId}`;
