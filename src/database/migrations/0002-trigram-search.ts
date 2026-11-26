import type { Migration } from "../migrator.js";

/**
 * Search matches the middle of words too ("ospit" finds "Hospital"). A trigram index (pg_trgm) makes `ILIKE '%text%'`
 * fast with a very large number of hospitals. Without the extension the search still works, only slower.
 * Optional: creating an extension needs the right to do so (the owner of a Render database has it).
 */
export const addTrigramSearch: Migration = {
  name: "0002_trigram_search",
  optional: true,
  async up(db) {
    await db.query("CREATE EXTENSION IF NOT EXISTS pg_trgm");
    await db.query("CREATE INDEX IF NOT EXISTS ft_hospitals_name ON hospitals USING gin (name gin_trgm_ops)");
    await db.query("CREATE INDEX IF NOT EXISTS ft_hospitals_address ON hospitals USING gin (address gin_trgm_ops)");
  },
};
