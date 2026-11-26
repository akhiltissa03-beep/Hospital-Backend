import type { Request, Response } from "express";

/**
 * Cookie mode for the web dashboard. The refresh token travels in an httpOnly cookie, so JavaScript on the page
 * (and therefore an XSS bug) can never read it. The mobile app does not use this: it sends the token in the JSON body.
 *
 * The browser asks for cookie mode by sending the header `X-Auth-Mode: cookie`. That header is also the CSRF guard:
 * a web page on another site cannot add a custom header without a CORS preflight, which only the addresses in
 * CORS_ORIGINS pass. The cookie is also `SameSite=Strict` and limited to /api/hospital.
 */
export const REFRESH_COOKIE = "ll_refresh";
const REFRESH_DAYS = () => Number(process.env.REFRESH_TOKEN_DAYS ?? 30);

export const isCookieMode = (req: Request): boolean => req.headers["x-auth-mode"] === "cookie";

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

const options = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production", // HTTPS only on the real server
  sameSite: "strict" as const,
  path: "/api/hospital",
});

export function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE, token, { ...options(), maxAge: REFRESH_DAYS() * 86_400_000 });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, options());
}
