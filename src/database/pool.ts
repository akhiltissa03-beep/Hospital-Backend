import pg from "pg";
import { databaseConfig, poolOptions } from "../config/database.config.js";
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "./db-types.js";
import { syncSchema } from "./data-source.js";
import { runMigrations } from "./migrator.js";

/**
 * The PostgreSQL connection pool used by every repository (built on `pg`). SQL is written with `?` placeholders and
 * numbered for PostgreSQL here. The tables and columns come from the entity classes: on start-up TypeORM creates
 * what is missing (see data-source.ts), then the few things an entity cannot express run as migrations.
 */

const g = globalThis as unknown as { __llPool2?: Promise<Pool> }; // survives dev hot-reload

/**
 * DB_AUTO_SETUP=false: the app never changes the table structure; run "npm run db:migrate" for that instead.
 * Default (unset or true): the app creates / updates its own tables at start-up. Handy on Render, where there is no
 * separate step to run before the server starts.
 */
export const autoSetup = () => process.env.DB_AUTO_SETUP !== "false";

/** `?` -> `$1, $2 ...`, leaving anything inside a quoted string alone. */
export function numberPlaceholders(sql: string): string {
  let n = 0;
  let out = "";
  let quote: string | null = null;
  for (const ch of sql) {
    if (quote) {
      if (ch === quote) quote = null;
      out += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
    } else if (ch === "?") {
      out += `$${++n}`;
    } else {
      out += ch;
    }
  }
  return out;
}

type Runner = Pick<pg.Pool | pg.PoolClient, "query">;

async function run<T>(db: Runner, sql: string, params: readonly unknown[] = []): Promise<[T, undefined]> {
  try {
    const res = await db.query(numberPlaceholders(sql), params as unknown[]);
    // A statement that returns columns (SELECT, INSERT ... RETURNING) gives its rows; the others give a row count.
    const out = res.fields.length > 0 ? (res.rows as RowDataPacket[]) : ({ affectedRows: res.rowCount ?? 0 } satisfies ResultSetHeader);
    return [out as T, undefined];
  } catch (e) {
    // The message of a duplicate-key error says which key ("Key (email)=...") so callers can tell email from crypt_id.
    const x = e as { code?: string; detail?: string; message: string };
    if (x.code === "23505" && x.detail && !x.message.includes(x.detail)) x.message = `${x.message} ${x.detail}`;
    throw e;
  }
}

function wrap(p: pg.Pool): Pool {
  return {
    query: (sql, params) => run(p, sql, params),
    async getConnection(): Promise<PoolConnection> {
      const client = await p.connect();
      return {
        query: (sql, params) => run(client, sql, params),
        beginTransaction: async () => void (await client.query("BEGIN")),
        commit: async () => void (await client.query("COMMIT")),
        rollback: async () => void (await client.query("ROLLBACK")),
        release: () => client.release(),
      };
    },
    end: () => p.end(),
  };
}

async function init(): Promise<Pool> {
  const c = databaseConfig();
  const raw = new pg.Pool(poolOptions(c));
  raw.on("error", (e) => console.warn("[LifeLine] idle database connection error:", e.message)); // never crash the server on a dropped idle connection
  const pool = wrap(raw);

  try {
    await raw.query("SELECT 1"); // fail early (and retry on the next request) if the database cannot be reached
    if (autoSetup()) {
      await syncSchema(); // tables and columns, straight from the entity classes
      await runMigrations(pool); // what an entity cannot express: the crypt_id trigger, trigram search indexes
    }
  } catch (e) {
    await raw.end().catch(() => undefined);
    throw e;
  }
  return pool;
}

export function getPool(): Promise<Pool> {
  if (!g.__llPool2) {
    g.__llPool2 = init().catch((e) => {
      g.__llPool2 = undefined; // retry on next request (e.g. the database was not running yet)
      throw e;
    });
  }
  return g.__llPool2;
}
