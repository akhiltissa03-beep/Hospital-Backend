/**
 * A short cache in front of the public hospital list, so thousands of phones asking every 30 seconds
 * become a handful of database queries. Identical requests that arrive together share one query.
 * Anything that changes what the public sees (a count, an approval, a profile edit) clears it at once.
 * This cache lives inside one server process. With several servers, use Redis with the same two functions.
 */

export const PUBLIC_TTL_MS = 20_000;
const MAX_ENTRIES = 500;

interface Entry {
  at: number;
  value: Promise<unknown>;
}
const g = globalThis as unknown as { __llPublicCache?: Map<string, Entry> };
const store = () => (g.__llPublicCache ??= new Map());

/** Returns the saved answer for `key` while it is fresh; otherwise runs `load` once and saves it. */
export function cachedPublic<T>(key: string, load: () => Promise<T>): Promise<T> {
  const map = store();
  const hit = map.get(key);
  if (hit && Date.now() - hit.at < PUBLIC_TTL_MS) return hit.value as Promise<T>;

  const value = load();
  map.set(key, { at: Date.now(), value });
  if (map.size > MAX_ENTRIES) map.delete(map.keys().next().value as string); // drop the oldest
  value.catch(() => {
    if (map.get(key)?.value === value) map.delete(key); // never keep a failure
  });
  return value;
}

/** Call after a change was saved (after the database commit), so the next request sees it. */
export function invalidatePublicCache() {
  store().clear();
}
