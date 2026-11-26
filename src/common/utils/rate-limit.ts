/**
 * Rate limits per IP address and route, per minute. Defaults are strict on anything that checks a password or token.
 *   RATE_LIMIT_GLOBAL  every route                         (default 120)
 *   RATE_LIMIT_AUTH    login, register, refresh, logout    (default 10)
 */
const num = (v: string | undefined, fallback: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback);

export const RATE_LIMIT_WINDOW_MS = 60_000;
export const rateLimitGlobal = () => num(process.env.RATE_LIMIT_GLOBAL, 120);
export const AUTH_LIMIT = { default: { limit: num(process.env.RATE_LIMIT_AUTH, 10), ttl: RATE_LIMIT_WINDOW_MS } };
