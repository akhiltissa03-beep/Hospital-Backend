import type { Pool, Queryable } from "./db-types.js";
import { MIGRATIONS } from "./migrations/index.js";

/**
 * Versioned database changes. Each migration runs exactly once, in order, and is recorded in `schema_migrations`.
 *
 * - Add a new file in `migrations/`, list it at the end of `migrations/index.ts`. Never edit one that has been released.
 * - Tables and columns are NOT migrations: they come from the entity classes (see data-source.ts). Only what an
 *   entity cannot express (triggers, extensions, trigram indexes) goes through here.
 */

export interface Migration {
  /** unique and ordered, e.g. "0003_something" */
  name: string;
  up(db: Queryable): Promise<void>;
  /**
   * Hardening that should not stop the server if this database or account cannot do it (for example an extension the
   * account may not create). A failed optional migration is retried at the next start.
   */
  optional?: boolean;
}

const LOCK_KEY = 726_001; // pg_advisory_lock key: two servers starting together must not run the same migration twice

export async function runMigrations(pool: Pool): Promise<void> {
  await pool.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name       VARCHAR(100) NOT NULL PRIMARY KEY,
       applied_at TIMESTAMPTZ  NOT NULL
     )`,
  );

  const c = await pool.getConnection();
  try {
    await c.query("SELECT pg_advisory_lock(?)", [LOCK_KEY]);
    try {
      const [done] = await c.query<{ name: string }[]>("SELECT name FROM schema_migrations");
      const applied = new Set(done.map((r) => String(r.name)));

      for (const m of MIGRATIONS) {
        if (applied.has(m.name)) continue;
        try {
          await m.up(c);
          await c.query("INSERT INTO schema_migrations (name, applied_at) VALUES (?, now())", [m.name]);
          console.log(`[LifeLine] Migration applied: ${m.name}`);
        } catch (e) {
          if (!m.optional) throw e;
          console.warn(`[LifeLine] Optional migration ${m.name} was skipped: ${e instanceof Error ? e.message : e}`);
        }
      }
    } finally {
      await c.query("SELECT pg_advisory_unlock(?)", [LOCK_KEY]).catch(() => undefined);
    }
  } finally {
    c.release();
  }
}
