import type { RowDataPacket } from "../database/db-types.js";
import { getPool } from "../database/pool.js";
import { toHospital, toItem, type HospitalRow, type ItemRow, type StoredHospital } from "../hospital/hospital.repository.js";
import type { ResourceType } from "../common/types.js";

/**
 * Search, filters, paging and district counters, all done inside PostgreSQL so the app never loads
 * every hospital at once. This is what keeps the dashboard fast with a very large number of hospitals.
 */

export interface SearchOptions {
  q?: string;
  type?: ResourceType;
  subType?: string;
  /** only hospitals with fresh stock (not stale, at least one unit available) */
  onlyAvailable?: boolean;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  limit: number;
  offset: number;
}

export interface SearchPage {
  rows: { hospital: StoredHospital; distanceKm: number | null }[];
  hasMore: boolean;
  /** total matches; only computed for the first page */
  total: number | null;
  /** true when there are more matches than COUNT_CAP, so `total` is a lower bound ("10,000+") */
  totalCapped: boolean;
}

const COUNT_CAP = 10_000;
const SEARCH_COUNT_CAP = 1_000;
const escapeLike = (v: string) => v.replace(/[\\%_]/g, (c) => "\\" + c);
// Beds and devices go stale after 6 h, blood after 12 h (same rule as lib/derive.ts)
const STALE_MINS = "(CASE WHEN i.resource_type = 'BLOOD' THEN 720 ELSE 360 END)";

/** One page of hospitals matching the search, filters and position. */
export async function searchHospitals(o: SearchOptions): Promise<SearchPage> {
  const pool = await getPool();
  const where: string[] = ["h.status = 'VERIFIED'"];
  const params: unknown[] = [];
  const hasPos = o.lat !== undefined && o.lng !== undefined;

  const q = o.q?.trim().slice(0, 80);
  if (q) {
    // Every typed word must appear (in the name or address), anywhere in the word. pg_trgm indexes keep this fast.
    const words = q
      .split(/\s+/)
      .map((w) => w.replace(/["+\-<>()~*@%_\\]/g, ""))
      .filter(Boolean)
      .slice(0, 6);
    for (const w of words) {
      where.push("(h.name ILIKE ? OR h.address ILIKE ?)");
      params.push(`%${escapeLike(w)}%`, `%${escapeLike(w)}%`);
    }
  }

  if (o.type || o.onlyAvailable) {
    const c: string[] = ["i.hospital_id = h.crypt_id"];
    if (o.type) {
      c.push("i.resource_type = ?");
      params.push(o.type);
      if (o.subType) {
        c.push("i.sub_type = ?");
        params.push(o.subType);
      }
    }
    if (o.onlyAvailable) {
      c.push("i.available > 0", `i.last_updated_at > now() - ${STALE_MINS} * interval '1 minute'`);
    }
    where.push(`EXISTS (SELECT 1 FROM inventory i WHERE ${c.join(" AND ")})`);
  }

  // A bounding box on the (lat, lng) index so "near me" does not scan every hospital
  const radius = o.radiusKm ?? (hasPos && !q ? 50 : undefined);
  const boxed = [...where];
  const boxedParams = [...params];
  if (hasPos && radius) {
    const dLat = radius / 111;
    const dLng = radius / (111 * Math.max(Math.cos((o.lat! * Math.PI) / 180), 0.01));
    boxed.push("h.lat BETWEEN ? AND ?", "h.lng BETWEEN ? AND ?");
    boxedParams.push(o.lat! - dLat, o.lat! + dLat, o.lng! - dLng, o.lng! + dLng);
  }

  const run = async (w: string[], pr: unknown[]) => {
    const dist = hasPos
      ? "6371 * ACOS(LEAST(1, COS(RADIANS(?)) * COS(RADIANS(h.lat)) * COS(RADIANS(h.lng) - RADIANS(?)) + SIN(RADIANS(?)) * SIN(RADIANS(h.lat))))"
      : "NULL";
    const distParams = hasPos ? [o.lat, o.lng, o.lat] : [];
    // Text search: order by id (cheap) so a search with very many matches stays fast
    const order = hasPos ? "dist, h.id" : q ? "h.id" : "h.name, h.id";
    const [rows] = await pool.query<(HospitalRow & { dist: number | null })[]>(
      `SELECT h.*, ${dist} AS dist FROM hospitals h WHERE ${w.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`,
      [...distParams, ...pr, o.limit + 1, o.offset],
    );
    return rows;
  };

  let used = { w: boxed, p: boxedParams };
  let hs = await run(used.w, used.p);
  // Nobody inside the box (for example the visitor is far from this district): use the whole list
  if (hs.length === 0 && o.offset === 0 && boxed.length !== where.length) {
    used = { w: where, p: params };
    hs = await run(used.w, used.p);
  }

  const hasMore = hs.length > o.limit;
  const page = hs.slice(0, o.limit);

  // Count only up to a cap: counting every match of a very large result set is slow and nobody needs the exact number
  let total: number | null = null;
  let totalCapped = false;
  const cap = q || hasPos ? SEARCH_COUNT_CAP : COUNT_CAP;
  if (o.offset === 0) {
    const [c] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM (SELECT 1 FROM hospitals h WHERE ${used.w.join(" AND ")} LIMIT ${cap + 1}) x`,
      used.p,
    );
    total = Number(c[0]?.n ?? 0);
    if (total > cap) {
      total = cap;
      totalCapped = true;
    }
  }

  let items: ItemRow[] = [];
  if (page.length > 0) {
    [items] = await pool.query<ItemRow[]>(
      "SELECT * FROM inventory WHERE hospital_id = ANY(?) ORDER BY resource_type, sub_type",
      [page.map((h) => h.crypt_id)],
    );
  }

  return {
    rows: page.map((h) => ({
      hospital: toHospital(h, items.filter((i) => i.hospital_id === h.crypt_id).map(toItem)),
      distanceKm: h.dist === null || h.dist === undefined ? null : Number(h.dist),
    })),
    hasMore,
    total,
    totalCapped,
  };
}

export interface Summary {
  facilities: number;
  available: number;
  low: number;
  full: number;
  stale: number;
}

const g = globalThis as unknown as {
  __llSummary?: Map<string, { at: number; v: Summary; busy: boolean; ttl: number; p?: Promise<void> }>;
};
const SUMMARY_TTL_MS = 60_000;
const ZERO: Summary = { facilities: 0, available: 0, low: 0, full: 0, stale: 0 };

let summaryQueue: Promise<unknown> = Promise.resolve();
const oneAtATime = <T,>(fn: () => Promise<T>): Promise<T> => {
  const run = summaryQueue.then(fn, fn);
  summaryQueue = run.catch(() => {});
  return run;
};

async function computeSummary(type?: ResourceType, subType?: string): Promise<Summary> {
  const pool = await getPool();
  const c: string[] = ["h.status = 'VERIFIED'"];
  const params: unknown[] = [];
  if (type) {
    c.push("i.resource_type = ?");
    params.push(type);
    if (subType) {
      c.push("i.sub_type = ?");
      params.push(subType);
    }
  }
  const stale = `i.last_updated_at <= now() - ${STALE_MINS} * interval '1 minute'`;
  const low = "(i.available / GREATEST(i.total, 1) <= 0.25 OR i.available <= 2)";
  const [r] = await pool.query<RowDataPacket[]>(
    `SELECT
       COUNT(*) FILTER (WHERE ${stale}) AS stale,
       COUNT(*) FILTER (WHERE NOT ${stale} AND i.available <= 0) AS fullc,
       COUNT(*) FILTER (WHERE NOT ${stale} AND i.available > 0 AND ${low}) AS low,
       COUNT(*) FILTER (WHERE NOT ${stale} AND i.available > 0 AND NOT ${low}) AS avail
     FROM inventory i JOIN hospitals h ON h.crypt_id = i.hospital_id WHERE ${c.join(" AND ")}`,
    params,
  );
  return {
    facilities: 0, // filled in by the caller from the search total
    available: Number(r[0]?.avail ?? 0),
    low: Number(r[0]?.low ?? 0),
    full: Number(r[0]?.fullc ?? 0),
    stale: Number(r[0]?.stale ?? 0),
  };
}

/**
 * District-wide counters. Counting every inventory row is heavy with millions of rows, so the answer
 * is cached and refreshed in the background (every minute): a request never waits for it.
 */
export async function summarize(type?: ResourceType, subType?: string): Promise<Summary> {
  const cache = (g.__llSummary ??= new Map());
  const key = `${type ?? ""}|${subType ?? ""}`;
  let entry = cache.get(key);
  if (!entry) {
    entry = { at: 0, v: ZERO, busy: false, ttl: SUMMARY_TTL_MS };
    cache.set(key, entry);
  }
  if (!entry.busy && Date.now() - entry.at > entry.ttl) {
    entry.busy = true;
    const e = entry;
    e.p = oneAtATime(async () => {
      const t0 = Date.now();
      const v = await computeSummary(type, subType);
      // A heavy count is refreshed less often: wait at least 20x as long as it took
      e.ttl = Math.max(SUMMARY_TTL_MS, (Date.now() - t0) * 20);
      return v;
    })
      .then((v) => {
        e.v = v;
        e.at = Date.now();
      })
      .catch((err) => console.error("[LifeLine] summary failed:", err instanceof Error ? err.message : err))
      .finally(() => {
        e.busy = false;
      });
  }
  // Very first request: wait briefly so small databases show real numbers straight away
  if (entry.at === 0 && entry.p) {
    await Promise.race([entry.p, new Promise((r) => setTimeout(r, 1500))]);
  }
  return entry.v;
}

// ---------- admin review list ----------

export interface AdminListOptions {
  status?: "PENDING" | "VERIFIED" | "REJECTED";
  q?: string;
  limit: number;
  offset: number;
}

/** One page of registrations for the admin, newest first. Filtered and paged in SQL. */
export async function adminList(o: AdminListOptions): Promise<{ rows: StoredHospital[]; hasMore: boolean }> {
  const pool = await getPool();
  const where: string[] = ["1=1"];
  const params: unknown[] = [];
  if (o.status) {
    where.push("h.status = ?");
    params.push(o.status);
  }
  const q = o.q?.trim().slice(0, 80);
  if (q) {
    where.push("(h.name ILIKE ? OR h.email ILIKE ? OR h.registration_no ILIKE ? OR h.phone ILIKE ?)");
    const like = `%${escapeLike(q)}%`;
    params.push(like, like, like, like);
  }
  const [hs] = await pool.query<HospitalRow[]>(
    `SELECT h.* FROM hospitals h WHERE ${where.join(" AND ")} ORDER BY h.created_at DESC, h.id LIMIT ? OFFSET ?`,
    [...params, o.limit + 1, o.offset],
  );
  const page = hs.slice(0, o.limit);
  let items: ItemRow[] = [];
  if (page.length > 0) {
    [items] = await pool.query<ItemRow[]>(
      "SELECT * FROM inventory WHERE hospital_id = ANY(?) ORDER BY resource_type, sub_type",
      [page.map((h) => h.crypt_id)],
    );
  }
  return {
    rows: page.map((h) => toHospital(h, items.filter((i) => i.hospital_id === h.crypt_id).map(toItem))),
    hasMore: hs.length > o.limit,
  };
}

/** How many registrations are waiting, approved and rejected. */
export async function adminCounts(): Promise<Record<"PENDING" | "VERIFIED" | "REJECTED", number>> {
  const pool = await getPool();
  const [r] = await pool.query<RowDataPacket[]>("SELECT status, COUNT(*) AS n FROM hospitals GROUP BY status");
  const out = { PENDING: 0, VERIFIED: 0, REJECTED: 0 };
  for (const row of r) if (row.status in out) out[row.status as keyof typeof out] = Number(row.n);
  return out;
}
