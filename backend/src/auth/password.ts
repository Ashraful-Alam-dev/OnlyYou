import { hash, verify } from '@node-rs/argon2';

// argon2id with the library defaults (19 MiB memory, 2 passes): slow for attackers, ~30 ms for us (D-005).
export const hashPassword = (plain: string): Promise<string> => hash(plain);

export async function verifyPassword(hashed: string, plain: string): Promise<boolean> {
  try {
    return await verify(hashed, plain);
  } catch {
    return false; // malformed hash = wrong password, never a 500
  }
}
