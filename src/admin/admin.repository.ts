import type { ResultSetHeader, RowDataPacket } from "../database/db-types.js";
import { withUniqueCryptId } from "../common/utils/crypt-id.js";
import { getPool } from "../database/pool.js";

/**
 * The verification team: one table (`admins`), two roles, one structure.
 * Passwords are hashed by the caller (AuthService); this file only stores and finds.
 */

import { ADMIN_ROLES, type AdminRole } from "./entities/admin.entity.js";

export { ADMIN_ROLES, type AdminRole };

/** What is safe to show about an admin (never the password hash). `id` is the public crypt_id. */
export interface PublicAdmin {
  id: string;
  name: string;
  email: string;
  role: AdminRole;
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}
export interface StoredAdmin extends PublicAdmin {
  passwordHash: string;
}

interface AdminRow extends RowDataPacket {
  id: number;
  crypt_id: string;
  name: string;
  email: string;
  password_hash: string;
  role: AdminRole;
  active: boolean;
  last_login_at: Date | null;
  created_at: Date;
}

const toStored = (r: AdminRow): StoredAdmin => ({
  id: r.crypt_id,
  name: r.name,
  email: r.email,
  passwordHash: r.password_hash,
  role: r.role,
  active: r.active,
  lastLoginAt: r.last_login_at ? r.last_login_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
});

export function toPublicAdmin(a: StoredAdmin): PublicAdmin {
  const { passwordHash: _hash, ...rest } = a;
  void _hash;
  return rest;
}

export async function findAdminByEmail(email: string): Promise<StoredAdmin | null> {
  const pool = await getPool();
  const [r] = await pool.query<AdminRow[]>("SELECT * FROM admins WHERE email = ?", [email.trim().toLowerCase()]);
  return r[0] ? toStored(r[0]) : null;
}

export async function findAdminById(cryptId: string): Promise<StoredAdmin | null> {
  const pool = await getPool();
  const [r] = await pool.query<AdminRow[]>("SELECT * FROM admins WHERE crypt_id = ?", [cryptId]);
  return r[0] ? toStored(r[0]) : null;
}

export async function listAdmins(): Promise<StoredAdmin[]> {
  const pool = await getPool();
  const [r] = await pool.query<AdminRow[]>("SELECT * FROM admins ORDER BY role = 'SUPER_ADMIN' DESC, name, id");
  return r.map(toStored);
}

export async function countAdmins(): Promise<number> {
  const pool = await getPool();
  const [r] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM admins");
  return Number(r[0]?.n ?? 0);
}

export interface NewAdmin {
  name: string;
  email: string;
  passwordHash: string;
  role: AdminRole;
}

export async function createAdmin(input: NewAdmin): Promise<StoredAdmin | "EMAIL_TAKEN"> {
  const pool = await getPool();
  const isCryptCollision = (e: unknown) =>
    (e as { code?: string }).code === "23505" && /crypt_id/.test((e as { message?: string }).message ?? "");
  try {
    const id = await withUniqueCryptId(
      "a",
      async (cryptId) => {
        await pool.query(
          `INSERT INTO admins (crypt_id, name, email, password_hash, role, active, created_at)
           VALUES (?, ?, ?, ?, ?, true, now())`,
          [cryptId, input.name, input.email.trim().toLowerCase(), input.passwordHash, input.role],
        );
        return cryptId;
      },
      isCryptCollision,
    );
    return (await findAdminById(id))!;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") return "EMAIL_TAKEN";
    throw e;
  }
}

export type AdminChange = { name?: string; role?: AdminRole; active?: boolean };

/**
 * Changes name, role and/or active state. Refuses (returns "LAST_SUPER_ADMIN") any change that would leave the team
 * with no active super admin, because then nobody could add or re-enable anybody. Checked inside one transaction
 * with the super admin rows locked, so two simultaneous changes cannot both pass.
 */
export async function updateAdmin(cryptId: string, change: AdminChange): Promise<StoredAdmin | "NOT_FOUND" | "LAST_SUPER_ADMIN"> {
  const pool = await getPool();
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const [cur] = await c.query<AdminRow[]>("SELECT * FROM admins WHERE crypt_id = ? FOR UPDATE", [cryptId]);
    const before = cur[0];
    if (!before) {
      await c.rollback();
      return "NOT_FOUND";
    }
    const role = change.role ?? before.role;
    const active = change.active ?? before.active;
    const losesSuper = before.role === "SUPER_ADMIN" && before.active && (role !== "SUPER_ADMIN" || !active);
    if (losesSuper) {
      const [n] = await c.query<RowDataPacket[]>("SELECT id FROM admins WHERE role = 'SUPER_ADMIN' AND active = true FOR UPDATE"); // (FOR UPDATE cannot be used with COUNT)
      if (n.length <= 1) {
        await c.rollback();
        return "LAST_SUPER_ADMIN";
      }
    }
    await c.query("UPDATE admins SET name = ?, role = ?, active = ?, updated_at = now() WHERE crypt_id = ?", [change.name ?? before.name, role, active, cryptId]);
    await c.commit();
  } catch (e) {
    await c.rollback().catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
  return (await findAdminById(cryptId))!;
}

export async function setAdminPasswordHash(cryptId: string, passwordHash: string): Promise<boolean> {
  const pool = await getPool();
  const [r] = await pool.query<ResultSetHeader>("UPDATE admins SET password_hash = ?, updated_at = now() WHERE crypt_id = ?", [passwordHash, cryptId]);
  return r.affectedRows > 0;
}

export async function touchAdminLogin(cryptId: string): Promise<void> {
  const pool = await getPool();
  await pool.query("UPDATE admins SET last_login_at = now() WHERE crypt_id = ?", [cryptId]);
}
