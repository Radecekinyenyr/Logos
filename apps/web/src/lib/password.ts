import { hash, verify } from '@node-rs/argon2';

// Password hashing is intentionally isolated from the auth provider.
// Argon2id parameters follow the Better Auth documented integration.
const options = {
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
  outputLen: 32,
  algorithm: 2 as const, // Argon2id
};

export function hashPassword(password: string): Promise<string> {
  return hash(password, options);
}

export function verifyPassword(data: { password: string; hash: string }): Promise<boolean> {
  return verify(data.hash, data.password, options);
}
