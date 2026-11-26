import { deriveStatus } from "./derive.js";
import { cachedPublic } from "../common/utils/publicCache.js";
import { searchHospitals, summarize, type Summary } from "./search.js";
import type { FacilityResult, ResourceType, Status } from "../common/types.js";

export interface Query {
  /** hospital name or area typed by the visitor */
  q?: string;
  type?: ResourceType;
  subType?: string;
  onlyAvailable?: boolean;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  limit?: number;
  offset?: number;
}

export interface AvailabilityPage {
  facilities: FacilityResult[];
  hasMore: boolean;
  /** matches for the current search (first page only) */
  total: number | null;
  /** the real number of matches is higher than `total` */
  totalCapped: boolean;
  /** district counters (first page only) */
  summary: Summary | null;
}

export const PAGE_SIZE = 20;
const MAX_PAGE = 200;

const STATUS_RANK: Record<Status, number> = { AVAILABLE: 0, LOW: 1, FULL: 2, UNKNOWN: 3 };
const EMPTY: Summary = { facilities: 0, available: 0, low: 0, full: 0, stale: 0 };

/**
 * One page of hospitals from PostgreSQL. Search, filters, distance order and paging all run in SQL,
 * so this stays fast with a very large number of hospitals.
 */
async function loadAvailability(q: Query, now: number): Promise<AvailabilityPage> {
  const limit = Math.min(Math.max(q.limit ?? PAGE_SIZE, 1), MAX_PAGE);
  const offset = Math.max(q.offset ?? 0, 0);

  try {
    const [page, summary] = await Promise.all([
      searchHospitals({ ...q, limit, offset }),
      offset === 0 ? summarize(q.type, q.subType) : Promise.resolve(null),
    ]);

    const facilities: FacilityResult[] = page.rows.map(({ hospital: h, distanceKm }) => {
      let inventory = h.inventory.map((i) => ({ ...i, status: deriveStatus(i, now) }));
      if (q.type) {
        inventory = inventory.filter((i) => i.resourceType === q.type && (!q.subType || i.subType === q.subType));
      }
      return {
        id: h.id,
        name: h.name,
        type: h.type,
        verified: h.status === "VERIFIED",
        lat: h.lat,
        lng: h.lng,
        address: h.address,
        phone: h.phone,
        altPhone: h.altPhone || undefined,
        inventory,
        distanceKm,
      };
    });

    // Within a page: hospitals with stock first, then nearest, then most stock
    const best = (r: FacilityResult) => Math.min(9, ...r.inventory.map((i) => STATUS_RANK[i.status]));
    const qty = (r: FacilityResult) => r.inventory.reduce((n, i) => n + (i.status === "UNKNOWN" ? 0 : i.available), 0);
    facilities.sort(
      (a, b) =>
        best(a) - best(b) ||
        (a.distanceKm !== null && b.distanceKm !== null ? a.distanceKm - b.distanceKm : 0) ||
        qty(b) - qty(a),
    );

    return { facilities, hasMore: page.hasMore, total: page.total, totalCapped: page.totalCapped, summary };
  } catch (e) {
    throw e; // not cached; queryAvailability shows an empty list
  }
}

const round4 = (n?: number) => (n === undefined ? "" : String(Math.round(n * 1e4) / 1e4));

/**
 * What the public dashboard and the app show: verified hospitals only. Answers are kept for 20 seconds
 * (see lib/publicCache.ts) and cleared when a count, an approval or a profile changes.
 */
export async function queryAvailability(q: Query, now = Date.now()): Promise<AvailabilityPage> {
  const key = [
    q.q?.trim().toLowerCase() ?? "",
    q.type ?? "",
    q.subType ?? "",
    q.onlyAvailable ? 1 : 0,
    round4(q.lat),
    round4(q.lng),
    q.radiusKm ?? "",
    q.limit ?? "",
    q.offset ?? "",
  ].join("|");
  try {
    return await cachedPublic(key, () => loadAvailability(q, now));
  } catch (e) {
    // If PostgreSQL is unreachable, show an empty list instead of crashing the public page.
    console.error("[LifeLine] Could not load hospitals from PostgreSQL:", e instanceof Error ? e.message : e);
    return { facilities: [], hasMore: false, total: 0, totalCapped: false, summary: (q.offset ?? 0) === 0 ? EMPTY : null };
  }
}
