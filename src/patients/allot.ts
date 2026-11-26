import type { Pool, ResultSetHeader, RowDataPacket } from "../database/db-types.js";
import { getPool } from "../database/pool.js";
import { BLOOD_GROUPS, RESOURCES, type ResourceType } from "../common/types.js";

/**
 * Allotting a service to a patient (a bed, ventilator, blood units ...) lowers the hospital's available
 * count; releasing the patient (or deleting a mistaken record) gives it back. The change is made on the
 * same inventory the public dashboard reads, in one atomic SQL step, so counts can never go below zero
 * and two staff members allotting the last bed at the same time cannot both succeed.
 */

export interface Allotment {
  resourceType: ResourceType;
  subType?: string;
  quantity: number;
}

export const MAX_QUANTITY = 1000;

/** The text kept in the Excel sheet, for example "ICU Bed" or "Blood O+". */
export const serviceLabel = (a: Pick<Allotment, "resourceType" | "subType">) =>
  RESOURCES[a.resourceType].label + (a.subType ? ` ${a.subType}` : "");

/** Reads "ICU Bed" / "Blood O+" back into a resource. Returns null for anything else. */
export function parseService(label: string): Pick<Allotment, "resourceType" | "subType"> | null {
  const text = label.trim();
  for (const [type, meta] of Object.entries(RESOURCES) as [ResourceType, { label: string }][]) {
    if (type !== "BLOOD" && text === meta.label) return { resourceType: type };
  }
  if (text.startsWith("Blood ")) {
    const g = text.slice(6);
    if (BLOOD_GROUPS.includes(g)) return { resourceType: "BLOOD", subType: g };
  }
  return null;
}

/** Checks the allotment fields of a request. Returns the clean values, null when none was asked for, or an error text. */
export function parseAllotment(b: Record<string, unknown>): Allotment | null | string {
  const type = typeof b.resourceType === "string" ? b.resourceType : "";
  if (!type) return null;
  if (!(type in RESOURCES)) return "Choose a valid service";
  const resourceType = type as ResourceType;
  let subType: string | undefined;
  if (resourceType === "BLOOD") {
    subType = typeof b.subType === "string" ? b.subType : "";
    if (!BLOOD_GROUPS.includes(subType)) return "Choose the blood group";
  }
  const quantity = Number(b.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) return `Enter a quantity from 1 to ${MAX_QUANTITY}`;
  return { resourceType, subType, quantity };
}

/** A pool or a connection that is inside a transaction. */
export type Db = Pick<Pool, "query">;

export type AllotResult = "OK" | "NOT_LISTED" | { available: number };

/** `hospitalId` is the hospital's crypt_id. Takes `quantity` from the available count. Refused (nothing changed) when there is not enough. */
export async function allot(hospitalId: string, a: Allotment, db?: Db): Promise<AllotResult> {
  const pool = db ?? (await getPool());
  const [r] = await pool.query<ResultSetHeader>(
    `UPDATE inventory SET available = available - ?, last_updated_at = now()
      WHERE hospital_id = ? AND resource_type = ? AND sub_type = ? AND available >= ?`,
    [a.quantity, hospitalId, a.resourceType, a.subType ?? "", a.quantity],
  );
  if (r.affectedRows > 0) return "OK";

  const [row] = await pool.query<RowDataPacket[]>(
    "SELECT available FROM inventory WHERE hospital_id = ? AND resource_type = ? AND sub_type = ?",
    [hospitalId, a.resourceType, a.subType ?? ""],
  );
  if (row.length === 0) return "NOT_LISTED";
  return { available: Number(row[0]!.available) };
}

/** Gives `quantity` back (never above the total). Quietly does nothing if the service was removed meanwhile. */
export async function giveBack(hospitalId: string, a: Allotment, db?: Db): Promise<void> {
  const pool = db ?? (await getPool());
  await pool.query(
    `UPDATE inventory SET available = LEAST(total, available + ?), last_updated_at = now()
      WHERE hospital_id = ? AND resource_type = ? AND sub_type = ?`,
    [a.quantity, hospitalId, a.resourceType, a.subType ?? ""],
  );
}
