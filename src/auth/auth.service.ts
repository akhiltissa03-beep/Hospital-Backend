import { Injectable } from "@nestjs/common";
import { JwtService, type JwtSignOptions } from "@nestjs/jwt";
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

export type Role = "hospital" | "admin";
export interface TokenPayload {
  /** the hospital's or the admin's crypt_id */
  sub: string;
  role: Role;
}

// ---------- password hashing ----------
// scrypt (memory-hard, recommended by OWASP) at the OWASP parameter set N=2^16, r=8, p=2.
// Stored as  scrypt$N$r$p$salt$hash  so the settings can be raised later: a login with an older hash
// (including the earlier `salt:hash` format, N=2^14) is accepted once and the hash is replaced with a current one.
const N = 65536;
const R = 8;
const P = 2;
const KEYLEN = 64;
const MAXMEM = 256 * 1024 * 1024;
export const MAX_PASSWORD_LENGTH = 200; // longer input is refused before hashing (it would only be a way to burn CPU)

function scryptAsync(password: string, salt: string, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, KEYLEN, { ...opts, maxmem: MAXMEM }, (e, key) => (e ? reject(e) : resolve(key))),
  );
}

export interface PasswordCheck {
  valid: boolean;
  /** correct password but stored with older/weaker settings: save a fresh hash */
  needsRehash: boolean;
}

@Injectable()
export class AuthService {
  constructor(private readonly jwt: JwtService) {}

  // ---------- passwords (hospitals and admins) ----------

  async hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16).toString("hex");
    const key = await scryptAsync(password, salt, { N, r: R, p: P });
    return `scrypt$${N}$${R}$${P}$${salt}$${key.toString("hex")}`;
  }

  async verifyPassword(password: string, stored: string): Promise<PasswordCheck> {
    const no = { valid: false, needsRehash: false };
    if (password.length > MAX_PASSWORD_LENGTH) return no;

    let params: ScryptOptions;
    let salt: string;
    let hash: string;
    if (stored.startsWith("scrypt$")) {
      const [, n, r, p, s, h] = stored.split("$");
      if (!n || !r || !p || !s || !h) return no;
      params = { N: Number(n), r: Number(r), p: Number(p) };
      salt = s;
      hash = h;
    } else {
      const [s, h] = stored.split(":"); // earlier format: salt:hash with Node's default settings
      if (!s || !h) return no;
      params = { N: 16384, r: 8, p: 1 };
      salt = s;
      hash = h;
    }
    const expected = Buffer.from(hash, "hex");
    const actual = await scryptAsync(password, salt, params);
    const valid = expected.length === actual.length && timingSafeEqual(expected, actual);
    const weaker = Number(params.N) < N || Number(params.r) < R || Number(params.p) < P;
    return { valid, needsRehash: valid && weaker };
  }

  private dummy?: Promise<string>;
  /** A real hash nobody knows the password of. Checked when the email does not exist, so "no such email" takes as long as "wrong password". */
  dummyHash(): Promise<string> {
    return (this.dummy ??= this.hashPassword(randomBytes(24).toString("hex")));
  }

  // ---------- tokens ----------

  /** Short-lived access token (default 15 minutes). The long-lived part is the refresh token (see RefreshTokenService). */
  signHospital(cryptId: string): Promise<string> {
    return this.jwt.signAsync({ role: "hospital" }, { subject: cryptId, expiresIn: (process.env.ACCESS_TOKEN_TTL ?? "15m") as JwtSignOptions["expiresIn"] });
  }

  /**
   * Admin token (default 2 hours, no refresh). It only says WHO the admin is. What the admin may do (still active?
   * super admin or staff?) is read from the `admins` table on every request, so disabling an account works at once.
   */
  signAdmin(adminCryptId: string): Promise<string> {
    return this.jwt.signAsync({ role: "admin" }, { subject: adminCryptId, expiresIn: (process.env.ADMIN_TOKEN_TTL ?? "2h") as JwtSignOptions["expiresIn"] });
  }

  async verify(token: string): Promise<TokenPayload | null> {
    try {
      const p = await this.jwt.verifyAsync<TokenPayload>(token, { algorithms: ["HS256"] });
      return p && typeof p.sub === "string" && (p.role === "hospital" || p.role === "admin") ? p : null;
    } catch {
      return null;
    }
  }

  // ---------- lockout per account (in memory; the IP rate limit in app.module.ts is the first line of defence) ----------

  private fails = new Map<string, { n: number; until: number }>();

  /** Max 8 failed attempts per account per 10 minutes. `key` is "hospital:<email>" or "admin:<email>". */
  loginLocked(key: string): boolean {
    const f = this.fails.get(key);
    return Boolean(f && f.n >= 8 && f.until > Date.now());
  }
  loginFailed(key: string) {
    const f = this.fails.get(key);
    this.fails.set(key, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 10 * 60000 });
    if (this.fails.size > 10_000) this.fails.clear();
  }
  loginOk(key: string) {
    this.fails.delete(key);
  }
}
