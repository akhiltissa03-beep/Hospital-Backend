import fs from "node:fs";
import type { PoolConfig } from "pg";

/**
 * The one place that decides how the app talks to PostgreSQL. Nothing else reads these variables.
 *
 *  DATABASE_URL                                  postgres://user:password@host:5432/dbname  (Render gives you this)
 *  DB_HOST DB_PORT DB_USER DB_PASSWORD DB_NAME   used when DATABASE_URL is not set (local development)
 *  DB_POOL_SIZE                                  pool size (default 10)
 *  DB_SSL=true                                   encrypt the connection (TLS) and verify the server certificate
 *  DB_SSL_CA=/path/ca.pem                        CA certificate to trust
 *  DB_SSL_REJECT_UNAUTHORIZED=false              TLS without checking the certificate (Render's EXTERNAL url, or a test server)
 *
 * On Render, the backend uses the database's INTERNAL url: it is private and needs no SSL settings.
 */
export interface DatabaseConfig {
  url: string | undefined;
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  poolSize: number;
  ssl: PoolConfig["ssl"];
}

export function databaseConfig(): DatabaseConfig {
  const useSsl = process.env.DB_SSL === "true";
  const ca = process.env.DB_SSL_CA ? fs.readFileSync(process.env.DB_SSL_CA, "utf8") : undefined;
  return {
    url: process.env.DATABASE_URL?.trim() || undefined,
    host: process.env.DB_HOST ?? "localhost",
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER ?? "postgres",
    password: process.env.DB_PASSWORD ?? "",
    database: process.env.DB_NAME ?? "lifeline",
    poolSize: Math.min(Math.max(Number(process.env.DB_POOL_SIZE ?? 10) || 10, 1), 50),
    ssl: useSsl ? { ca, rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false", minVersion: "TLSv1.2" } : undefined,
  };
}

/** Connection options for `pg` (the pool in database/pool.ts). */
export function poolOptions(c: DatabaseConfig): PoolConfig {
  const base: PoolConfig = {
    max: c.poolSize,
    ssl: c.ssl,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    keepAlive: true,
  };
  return c.url
    ? { ...base, connectionString: c.url }
    : { ...base, host: c.host, port: c.port, user: c.user, password: c.password, database: c.database };
}
