import { objective } from '../db/schema';

/** Cached first discover page per objective (system_design §6): dropped on my profile change, shot or block. */
export const discoverKeys = (userId: string) => objective.enumValues.map((o) => `discover:${userId}:${o}:first`);
