import "dotenv/config";
import "reflect-metadata";
import { getPool } from "./database/pool.js";

/**
 * `npm run db:migrate` creates and updates every table, index and trigger, then exits. Use it when the app runs with
 * DB_AUTO_SETUP=false. The setup always runs here, whatever DB_AUTO_SETUP says.
 */
process.env.DB_AUTO_SETUP = "true";

try {
  const pool = await getPool();
  await pool.end();
  console.log("[LifeLine] Database is up to date.");
} catch (e) {
  console.error("[LifeLine] Migration failed:", (e as { code?: string }).code ?? (e instanceof Error ? e.message : e));
  process.exitCode = 1;
}
process.exit();
