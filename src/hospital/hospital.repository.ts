import type { ResultSetHeader, RowDataPacket } from "../database/db-types.js";
import { CRYPT_PREFIX, generateCryptId, withUniqueCryptId } from "../common/utils/crypt-id.js";
import { invalidatePublicCache } from "../common/utils/publicCache.js";
import { BLOOD_GROUPS, RESOURCES, type FacilityType, type ResourceType } from "../common/types.js";
import { getPool } from "../database/pool.js";
import type { ReviewStatus } from "./entities/hospital.entity.js";

export type { ReviewStatus } from "./entities/hospital.entity.js";

/**
 * PostgreSQL access for registered hospitals and their stock. The columns are declared once, in
 * entities/hospital.entity.ts and entities/inventory-item.entity.ts; TypeORM creates them on start-up.
 */

export interface StoredItem {
  resourceType: ResourceType;
  subType?: string;
  total: number;
  available: number;
  lastUpdatedAt: string;
}

export interface StoredHospital {
  /** the hospital's crypt_id (the public id). The numeric key stays inside PostgreSQL. */
  id: string;
  name: string;
  type: FacilityType;
  registrationNo: string;
  address: string;
  phone: string;
  altPhone: string;
  lat: number;
  lng: number;
  email: string;
  passwordHash: string;
  status: ReviewStatus;
  statusNote: string;
  verifiedAt: string | null;
  createdAt: string;
  inventory: StoredItem[];
}

export type PublicHospital = Omit<StoredHospital, "passwordHash">;

// ---------- row mapping ----------

export interface HospitalRow extends RowDataPacket {
  id: number;
  crypt_id: string;
  name: string;
  type: FacilityType;
  registration_no: string;
  address: string;
  phone: string;
  alt_phone: string;
  lat: number;
  lng: number;
  email: string;
  password_hash: string;
  status: ReviewStatus;
  status_note: string;
  verified_at: Date | null;
  created_at: Date;
}

export interface ItemRow extends RowDataPacket {
  hospital_id: string; // the hospital's crypt_id
  resource_type: ResourceType;
  sub_type: string;
  total: number;
  available: number;
  last_updated_at: Date;
}

export const toItem = (r: ItemRow): StoredItem => ({
  resourceType: r.resource_type,
  subType: r.sub_type || undefined,
  total: r.total,
  available: r.available,
  lastUpdatedAt: r.last_updated_at.toISOString(),
});

export const toHospital = (r: HospitalRow, items: StoredItem[]): StoredHospital => ({
  id: r.crypt_id,
  name: r.name,
  type: r.type,
  registrationNo: r.registration_no,
  address: r.address,
  phone: r.phone,
  altPhone: r.alt_phone,
  lat: r.lat,
  lng: r.lng,
  email: r.email,
  passwordHash: r.password_hash,
  status: r.status,
  statusNote: r.status_note,
  verifiedAt: r.verified_at ? r.verified_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
  inventory: items,
});

async function load(where = "", params: unknown[] = []): Promise<StoredHospital[]> {
  const pool = await getPool();
  const [hs] = await pool.query<HospitalRow[]>(`SELECT * FROM hospitals ${where} ORDER BY created_at`, params);
  if (hs.length === 0) return [];
  const [items] = await pool.query<ItemRow[]>(
    `SELECT * FROM inventory WHERE hospital_id = ANY(?) ORDER BY resource_type, sub_type`,
    [hs.map((h) => h.crypt_id)],
  );
  return hs.map((h) => toHospital(h, items.filter((i) => i.hospital_id === h.crypt_id).map(toItem)));
}

// ---------- public API (unchanged signatures) ----------

export function toPublic(h: StoredHospital): PublicHospital {
  const copy: Partial<StoredHospital> = { ...h };
  delete copy.passwordHash;
  return copy as PublicHospital;
}

export const listHospitals = () => load();

/** Finds a hospital by its public crypt_id. */
export async function findById(cryptId: string) {
  return (await load("WHERE crypt_id = ?", [cryptId]))[0] ?? null;
}

/**
 * The crypt_id back again if such a hospital exists, otherwise null. Tables that belong to a hospital store its
 * crypt_id in `hospital_id`, so this is only an existence check. The answer is remembered; the first request for a
 * hospital costs one tiny indexed query.
 */
const pkCache = globalThis as unknown as { __llPk?: Map<string, string> };
export async function hospitalKey(cryptId: string): Promise<string | null> {
  const cache = (pkCache.__llPk ??= new Map());
  const hit = cache.get(cryptId);
  if (hit !== undefined) return hit;
  if (typeof cryptId !== "string" || cryptId.length === 0 || cryptId.length > 32) return null;
  const pool = await getPool();
  const [r] = await pool.query<RowDataPacket[]>("SELECT 1 FROM hospitals WHERE crypt_id = ?", [cryptId]);
  if (!r[0]) return null;
  if (cache.size > 5000) cache.clear();
  cache.set(cryptId, cryptId);
  return cryptId;
}

export async function findByEmail(email: string) {
  return (await load("WHERE email = ?", [email.trim().toLowerCase()]))[0] ?? null;
}

export interface NewHospital {
  name: string;
  type: FacilityType;
  registrationNo: string;
  address: string;
  phone: string;
  altPhone: string;
  lat: number;
  lng: number;
  email: string;
  passwordHash: string;
}

/** PostgreSQL said the crypt_id key (not the email) is already taken. */
const isCryptIdCollision = (e: unknown) =>
  (e as { code?: string }).code === "23505" && /crypt_id/.test((e as { message?: string }).message ?? "");

export async function createHospital(input: NewHospital): Promise<StoredHospital | "EMAIL_TAKEN"> {
  const pool = await getPool();
  try {
    // The public id is made by the central generator; a (practically impossible) collision is retried with a new one.
    const id = await withUniqueCryptId(
      "h",
      async (cryptId) => {
        await pool.query(
          `INSERT INTO hospitals (crypt_id, name, type, registration_no, address, phone, alt_phone, lat, lng, email, password_hash, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            cryptId,
            input.name,
            input.type,
            input.registrationNo,
            input.address,
            input.phone,
            input.altPhone,
            input.lat,
            input.lng,
            input.email.trim().toLowerCase(),
            input.passwordHash,
            new Date(),
          ],
        );
        return cryptId;
      },
      isCryptIdCollision,
    );
    return (await findById(id))!;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") return "EMAIL_TAKEN";
    throw e;
  }
}

/** Replaces a stored password hash (used to move old hashes to the current settings after a successful login). */
export async function updatePasswordHash(cryptId: string, passwordHash: string): Promise<void> {
  const pool = await getPool();
  await pool.query("UPDATE hospitals SET password_hash = ? WHERE crypt_id = ?", [passwordHash, cryptId]);
}

export type ProfilePatch = Partial<
  Pick<StoredHospital, "name" | "type" | "registrationNo" | "address" | "phone" | "altPhone" | "lat" | "lng">
>;

export async function updateProfile(id: string, p: ProfilePatch) {
  const pool = await getPool();
  const before = await findById(id);
  await pool.query(
    `UPDATE hospitals SET name = ?, type = ?, registration_no = ?, address = ?, phone = ?, alt_phone = ?, lat = ?, lng = ? WHERE crypt_id = ?`,
    [p.name, p.type, p.registrationNo, p.address, p.phone, p.altPhone, p.lat, p.lng, id],
  );
  // A changed registration number must be checked again, even if the hospital was verified or rejected.
  if (before && p.registrationNo !== before.registrationNo && before.status !== "PENDING") {
    await pool.query(
      `UPDATE hospitals SET status = 'PENDING', status_note = '', verified_at = NULL WHERE crypt_id = ?`,
      [id],
    );
  }
  invalidatePublicCache();
  return findById(id);
}

// ---------- admin review ----------

/** All hospitals, newest first, for the admin review page. */
export async function listForAdmin(): Promise<StoredHospital[]> {
  return (await load()).reverse();
}

/** Approve or reject a registration. A note (reason) is kept for rejections. */
export async function setReview(id: string, status: Exclude<ReviewStatus, "PENDING">, note: string) {
  const pool = await getPool();
  const [res] = await pool.query<ResultSetHeader>(
    `UPDATE hospitals SET status = ?, status_note = ?, verified_at = ? WHERE crypt_id = ?`,
    [status, status === "REJECTED" ? note.slice(0, 255) : "", status === "VERIFIED" ? new Date() : null, id],
  );
  invalidatePublicCache(); // approving or rejecting changes what the public sees
  return res.affectedRows > 0;
}

// ---------- inventory ----------

type Key = { resourceType: ResourceType; subType?: string };

export type InventoryAction =
  | ({ action: "delta"; delta: number } & Key)
  | ({ action: "set"; available: number } & Key)
  | ({ action: "full" } & Key)
  | ({ action: "setTotal"; total: number } & Key)
  | ({ action: "add"; total: number; available: number } & Key)
  | ({ action: "remove" } & Key)
  | { action: "confirm" };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function validKey(k: Key): boolean {
  if (typeof k.resourceType !== "string" || !(k.resourceType in RESOURCES)) return false;
  if (k.resourceType === "BLOOD") return !!k.subType && BLOOD_GROUPS.includes(k.subType);
  return !k.subType;
}

/** Applies one inventory change. Returns the updated hospital, or null if invalid / not found. */
export async function applyInventory(cryptId: string, a: InventoryAction): Promise<StoredHospital | null> {
  const pool = await getPool();
  const now = new Date();
  const id = await hospitalKey(cryptId);
  if (id === null) return null;

  if (a.action === "confirm") {
    await pool.query(`UPDATE inventory SET last_updated_at = ? WHERE hospital_id = ?`, [now, id]);
    invalidatePublicCache();
    return findById(cryptId);
  }
  if (!validKey(a)) return null;

  const sub = a.subType ?? "";
  const where = `hospital_id = ? AND resource_type = ? AND sub_type = ?`;
  const key = [id, a.resourceType, sub];
  let res: ResultSetHeader;

  switch (a.action) {
    case "add": {
      const total = clamp(Math.round(a.total), 0, 100000);
      const available = clamp(Math.round(a.available), 0, total);
      try {
        [res] = await pool.query<ResultSetHeader>(
          `INSERT INTO inventory (crypt_id, hospital_id, resource_type, sub_type, total, available, last_updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [generateCryptId(CRYPT_PREFIX.inventory), id, a.resourceType, sub, total, available, now],
        );
      } catch (e) {
        if ((e as { code?: string }).code === "23505") return null; // already exists
        throw e;
      }
      break;
    }
    case "delta":
      [res] = await pool.query<ResultSetHeader>(
        `UPDATE inventory SET available = GREATEST(0, LEAST(total, available + ?)), last_updated_at = ? WHERE ${where}`,
        [Math.round(a.delta), now, ...key],
      );
      break;
    case "set":
      [res] = await pool.query<ResultSetHeader>(
        `UPDATE inventory SET available = GREATEST(0, LEAST(total, ?)), last_updated_at = ? WHERE ${where}`,
        [Math.round(a.available), now, ...key],
      );
      break;
    case "full":
      [res] = await pool.query<ResultSetHeader>(
        `UPDATE inventory SET available = 0, last_updated_at = ? WHERE ${where}`,
        [now, ...key],
      );
      break;
    case "setTotal": {
      const total = clamp(Math.round(a.total), 0, 100000);
      [res] = await pool.query<ResultSetHeader>(
        `UPDATE inventory SET total = ?, available = LEAST(available, ?), last_updated_at = ? WHERE ${where}`,
        [total, total, now, ...key],
      );
      break;
    }
    case "remove":
      [res] = await pool.query<ResultSetHeader>(`DELETE FROM inventory WHERE ${where}`, key);
      break;
  }

  if (res.affectedRows === 0) return null;
  invalidatePublicCache();
  return findById(cryptId);
}
