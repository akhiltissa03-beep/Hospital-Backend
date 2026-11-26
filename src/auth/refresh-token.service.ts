import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import type { ResultSetHeader, RowDataPacket } from "../database/db-types.js";
import { createHash, randomBytes } from "node:crypto";
import { getPool } from "../database/pool.js";
import { hospitalKey } from "../hospital/hospital.repository.js";
import { CRYPT_PREFIX, generateCryptId } from "../common/utils/crypt-id.js";

const REFRESH_DAYS = Number(process.env.REFRESH_TOKEN_DAYS ?? 30);
/** A token used again within this many seconds of being rotated is treated as two tabs refreshing together, not as theft. */
const GRACE_SECONDS = 10;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

export type RotateResult =
  | { status: "ok"; cryptId: string; refreshToken: string }
  | { status: "invalid" }
  /** the token was rotated a moment ago by another tab or request: not an attack, the caller should retry with the newest cookie */
  | { status: "concurrent" }
  /** an already-used token came back after the grace period: it was probably stolen, the whole login family was revoked */
  | { status: "reuse"; cryptId: string };

/**
 * Refresh-token rotation. The access token lives 15 minutes; the refresh token (opaque, random, stored only as a
 * SHA-256 hash) lives 30 days and can be used ONCE: every refresh returns a new one. If an old one is replayed,
 * every token from that login is revoked, so a stolen token stops working and the real user is asked to log in again.
 */
@Injectable()
export class RefreshTokenService implements OnModuleInit {
  private readonly log = new Logger(RefreshTokenService.name);

  onModuleInit() {
    const purge = () => this.purgeExpired().catch((e) => this.log.warn(`purge failed: ${(e as { code?: string }).code ?? "error"}`));
    setTimeout(purge, 30_000).unref();
    setInterval(purge, 6 * 3600_000).unref();
  }

  /** Starts a new login family and returns its first refresh token. */
  async issue(cryptId: string): Promise<string> {
    const pk = await hospitalKey(cryptId);
    if (pk === null) throw new Error("Hospital not found");
    const pool = await getPool();
    const token = newToken();
    await pool.query(
      `INSERT INTO refresh_tokens (crypt_id, hospital_id, family_id, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, now() + make_interval(days => ?), now())`,
      [generateCryptId(CRYPT_PREFIX.refreshToken), pk, randomBytes(16).toString("hex"), hash(token), REFRESH_DAYS],
    );
    return token;
  }

  /** Swaps a valid refresh token for a new one (inside one transaction, so two requests cannot both win). */
  async rotate(presented: string): Promise<RotateResult> {
    const pool = await getPool();
    const c = await pool.getConnection();
    try {
      await c.beginTransaction();
      const [rows] = await c.query<RowDataPacket[]>(
        `SELECT t.id, t.hospital_id, t.family_id, h.crypt_id,
                (t.expires_at <= now()) AS expired,
                (t.revoked_at IS NOT NULL) AS revoked,
                EXTRACT(EPOCH FROM (now() - t.revoked_at)) AS revoked_secs_ago
           FROM refresh_tokens t JOIN hospitals h ON h.crypt_id = t.hospital_id
          WHERE t.token_hash = ? FOR UPDATE OF t`,
        [hash(presented)],
      );
      const t = rows[0];
      if (!t) {
        await c.rollback();
        return { status: "invalid" };
      }
      if (t.revoked) {
        if (Number(t.revoked_secs_ago) <= GRACE_SECONDS) {
          await c.rollback();
          return { status: "concurrent" }; // two tabs refreshing together: the client retries with the newest token
        }
        await c.query("UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE family_id = ?", [t.family_id]);
        await c.commit();
        return { status: "reuse", cryptId: String(t.crypt_id) };
      }
      if (t.expired) {
        await c.rollback();
        return { status: "invalid" };
      }

      await c.query("UPDATE refresh_tokens SET revoked_at = now() WHERE id = ?", [t.id]);
      const next = newToken();
      await c.query(
        `INSERT INTO refresh_tokens (crypt_id, hospital_id, family_id, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, now() + make_interval(days => ?), now())`,
        [generateCryptId(CRYPT_PREFIX.refreshToken), t.hospital_id, t.family_id, hash(next), REFRESH_DAYS],
      );
      await c.commit();
      return { status: "ok", cryptId: String(t.crypt_id), refreshToken: next };
    } catch (e) {
      await c.rollback().catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  /** Logout: revokes every token from the same login. Always succeeds quietly, so it cannot be used to probe tokens. */
  async revokeFamily(presented: string): Promise<void> {
    const pool = await getPool();
    await pool.query(
      `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now())
        WHERE family_id = (SELECT family_id FROM (SELECT family_id FROM refresh_tokens WHERE token_hash = ?) x)`,
      [hash(presented)],
    );
  }

  /** Revokes every login of one hospital (for example after a password change or a suspected break-in). */
  async revokeAll(cryptId: string): Promise<void> {
    const pk = await hospitalKey(cryptId);
    if (pk === null) return;
    const pool = await getPool();
    await pool.query("UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE hospital_id = ?", [pk]);
  }

  /** Deletes tokens that expired more than a day ago (they can never be used again). */
  async purgeExpired(): Promise<number> {
    const pool = await getPool();
    const [r] = await pool.query<ResultSetHeader>("DELETE FROM refresh_tokens WHERE expires_at < now() - interval '1 day'");
    return r.affectedRows;
  }
}
