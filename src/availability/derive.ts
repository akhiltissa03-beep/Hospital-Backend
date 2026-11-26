import type { InventoryItem, ResourceType, Status } from "../common/types.js";

/** Beds/devices go stale after 6 h; blood after 12 h (plan §3.1). */
const STALE_MINS: Partial<Record<ResourceType, number>> = { BLOOD: 720 };
const DEFAULT_STALE_MINS = 360;

export function deriveStatus(
  item: Pick<InventoryItem, "resourceType" | "total" | "available" | "lastUpdatedAt">,
  now = Date.now(),
): Status {
  const ageMins = (now - new Date(item.lastUpdatedAt).getTime()) / 60000;
  if (ageMins > (STALE_MINS[item.resourceType] ?? DEFAULT_STALE_MINS)) return "UNKNOWN";
  if (item.available <= 0) return "FULL";
  if (item.available / Math.max(item.total, 1) <= 0.25 || item.available <= 2) return "LOW";
  return "AVAILABLE";
}
