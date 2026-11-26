import { randomBytes } from "node:crypto";

/**
 * Public identifiers ("crypt_id") for records that leave the database: API paths, API bodies, login tokens.
 * The numeric `id` stays inside PostgreSQL (foreign keys, joins) and is never shown.
 *
 * Format: `<prefix>_<22 characters>` = 128 random bits, URL-safe (base64url). Example: h_BMNP_vMwec9ab1upILAslg
 *
 * Why this and not UUID v4/v7 or NanoID:
 *  - UUID v7 starts with a timestamp: it leaks when a record was created and is partly guessable. The only reason
 *    to want v7 is a UUID *primary key* (sorted inserts); our primary key is a number, so there is no benefit.
 *  - UUID v4 is fine (122 random bits) but 36 characters and says nothing about what it identifies.
 *  - NanoID needs a library and its default size (21 characters, ~126 bits) is no better than the line above.
 *  - Our format: 128 bits (more than v4), 24 characters, readable prefix (a hospital id cannot be pasted where a
 *    doctor id belongs), no dependency, only Node's crypto.
 *
 * A crypt_id is a NAME, not a permission. Every route must still check who is asking (see HospitalGuard).
 */

export const CRYPT_PREFIX = {
  hospital: "h",
  admin: "a",
  doctor: "d",
  employee: "e",
  patient: "p",
  inventory: "i",
  attendance: "t",
  refreshToken: "r",
  auditLog: "l",
} as const;
export type CryptPrefix = (typeof CRYPT_PREFIX)[keyof typeof CRYPT_PREFIX];

const BODY_LENGTH = 22; // base64url of 16 bytes
const PATTERN = /^[a-z]_[A-Za-z0-9_-]{8,40}$/; // also accepts the shorter ids created before this format (h_dca9e1d0)

export function generateCryptId(prefix: CryptPrefix): string {
  return `${prefix}_${randomBytes(16).toString("base64url").slice(0, BODY_LENGTH)}`;
}

/** True when `value` has the shape of a crypt_id. Says nothing about whether such a record exists. */
export function isCryptId(value: unknown, prefix?: CryptPrefix): value is string {
  if (typeof value !== "string" || value.length > 48 || !PATTERN.test(value)) return false;
  return prefix === undefined || value.startsWith(`${prefix}_`);
}

/**
 * Runs `insert(candidate)` with a fresh crypt_id. If PostgreSQL reports that this crypt_id already exists (about
 * 1 in 2^128, so in practice never) it tries again with a new one instead of failing the request.
 * `insert` must throw the original PostgreSQL error; `isCollision` decides whether that error was the crypt_id key.
 */
export async function withUniqueCryptId<T>(
  prefix: CryptPrefix,
  insert: (cryptId: string) => Promise<T>,
  isCollision: (e: unknown) => boolean,
  attempts = 3,
): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await insert(generateCryptId(prefix));
    } catch (e) {
      if (!isCollision(e)) throw e;
      last = e;
    }
  }
  throw last;
}
