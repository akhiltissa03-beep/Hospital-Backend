import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Ip,
  NotFoundException,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { clearRefreshCookie, isCookieMode, readCookie, REFRESH_COOKIE, setRefreshCookie } from "../auth/cookie.js";
import { LoginDto, RefreshDto } from "./dto/hospital.dto.js";
import { AuthService, MAX_PASSWORD_LENGTH } from "../auth/auth.service.js";
import { HospitalGuard, HospitalId } from "../auth/auth.guards.js";
import { RefreshTokenService } from "../auth/refresh-token.service.js";
import { AuditService } from "../common/services/audit.service.js";
import { AUTH_LIMIT } from "../common/utils/rate-limit.js";
import { asObject } from "../common/utils/body.js";
import {
  applyInventory,
  createHospital,
  findByEmail,
  findById,
  toPublic,
  updatePasswordHash,
  updateProfile,
  type InventoryAction,
} from "./hospital.repository.js";
import { parseProfile } from "./validate.js";

const ACTIONS = ["delta", "set", "full", "setTotal", "add", "remove", "confirm"];

/**
 * Registration, login, profile and stock counts of one hospital.
 * Login returns a short-lived access `token` (send it as "Authorization: Bearer <token>") and a `refreshToken`
 * that is swapped for a new pair at POST /hospital/refresh. Refresh tokens work once only.
 */
@Controller("hospital")
export class HospitalController {
  constructor(
    private readonly auth: AuthService,
    private readonly refresh: RefreshTokenService,
    private readonly audit: AuditService,
  ) {}

  /**
   * The login result. Mobile app: refresh token in the body. Web dashboard (header X-Auth-Mode: cookie): the refresh
   * token is set as an httpOnly cookie and is NOT in the body.
   */
  private async session(req: Request, res: Response, cryptId: string, hospital: unknown) {
    const token = await this.auth.signHospital(cryptId);
    const refreshToken = await this.refresh.issue(cryptId);
    if (isCookieMode(req)) {
      setRefreshCookie(res, refreshToken);
      return { token, hospital };
    }
    return { token, refreshToken, hospital };
  }

  @Post("register")
  @Throttle(AUTH_LIMIT)
  async register(@Body() raw: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response, @Ip() ip: string) {
    const b = asObject(raw);
    const profile = parseProfile(b);
    if (typeof profile === "string") throw new BadRequestException(profile);

    const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
    const password = typeof b.password === "string" ? b.password : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 190) throw new BadRequestException("Enter a valid email");
    if (password.length < 8) throw new BadRequestException("Password must be at least 8 characters");
    if (password.length > MAX_PASSWORD_LENGTH) throw new BadRequestException(`Password must be at most ${MAX_PASSWORD_LENGTH} characters`);

    const created = await createHospital({ ...profile, email, passwordHash: await this.auth.hashPassword(password) });
    if (created === "EMAIL_TAKEN") throw new ConflictException("This email is already registered");

    await this.audit.record({ actorType: "HOSPITAL", actorRef: created.id, action: "REGISTER", ip });
    res.status(201);
    return this.session(req, res, created.id, toPublic(created));
  }

  @Post("login")
  @HttpCode(200)
  @Throttle(AUTH_LIMIT)
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response, @Ip() ip: string) {
    const email = dto.email.trim().toLowerCase();
    if (this.auth.loginLocked("hospital:" + email)) throw new HttpException("Too many attempts. Try again in a few minutes.", HttpStatus.TOO_MANY_REQUESTS);

    const h = await findByEmail(email);
    // Always hash once, even when the email is unknown, so the response time does not reveal which emails are registered.
    const check = await this.auth.verifyPassword(dto.password, h?.passwordHash ?? (await this.auth.dummyHash()));
    if (!h || !check.valid) {
      this.auth.loginFailed("hospital:" + email);
      await this.audit.record({ actorType: "HOSPITAL", actorRef: h?.id ?? "", action: "LOGIN_FAILED", ip });
      throw new UnauthorizedException("Wrong email or password");
    }
    this.auth.loginOk("hospital:" + email);
    if (check.needsRehash) await updatePasswordHash(h.id, await this.auth.hashPassword(dto.password));

    await this.audit.record({ actorType: "HOSPITAL", actorRef: h.id, action: "LOGIN", ip });
    return this.session(req, res, h.id, toPublic(h));
  }

  /** Swaps a refresh token for a new access token and a new refresh token. The old refresh token stops working. */
  @Post("refresh")
  @HttpCode(200)
  @Throttle(AUTH_LIMIT)
  async refreshTokens(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response, @Ip() ip: string) {
    const cookie = isCookieMode(req);
    const presented = cookie ? readCookie(req, REFRESH_COOKIE) : dto.refreshToken;
    if (!presented) throw new UnauthorizedException("Please log in again");
    const r = await this.refresh.rotate(presented);
    if (r.status === "reuse") {
      await this.audit.record({ actorType: "SYSTEM", actorRef: r.cryptId, action: "REFRESH_REUSE", ip, detail: "all logins of this family revoked" });
    }
    if (r.status === "concurrent") {
      // Another tab refreshed with this same token an instant ago and already received the new cookie. Say 401 so
      // this caller retries, but leave the cookie alone: clearing it here would delete the new one.
      throw new UnauthorizedException("Please try again");
    }
    if (r.status !== "ok") {
      if (cookie) clearRefreshCookie(res);
      throw new UnauthorizedException("Please log in again");
    }
    const token = await this.auth.signHospital(r.cryptId);
    if (cookie) {
      setRefreshCookie(res, r.refreshToken);
      return { token };
    }
    return { token, refreshToken: r.refreshToken };
  }

  /** Ends this login on the server (the client also deletes its tokens). Works even when the access token has expired. */
  @Post("logout")
  @HttpCode(200)
  @Throttle(AUTH_LIMIT)
  async logout(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookie = isCookieMode(req);
    const presented = cookie ? readCookie(req, REFRESH_COOKIE) : dto.refreshToken;
    if (presented) await this.refresh.revokeFamily(presented);
    if (cookie) clearRefreshCookie(res);
    return { ok: true };
  }

  /** The logged-in hospital (the dashboard calls this on every page load to check the token). */
  @Get("me")
  @UseGuards(HospitalGuard)
  async me(@HospitalId() id: string) {
    const h = await findById(id);
    if (!h) throw new UnauthorizedException("Please log in");
    return { hospital: toPublic(h) };
  }

  @Patch("profile")
  @UseGuards(HospitalGuard)
  async profile(@HospitalId() id: string, @Body() raw: unknown) {
    const profile = parseProfile(asObject(raw));
    if (typeof profile === "string") throw new BadRequestException(profile);
    const h = await updateProfile(id, profile);
    if (!h) throw new NotFoundException("Not found");
    return { hospital: toPublic(h) };
  }

  @Post("inventory")
  @HttpCode(200)
  @UseGuards(HospitalGuard)
  async inventory(@HospitalId() id: string, @Body() raw: unknown) {
    const b = asObject(raw);
    if (typeof b.action !== "string" || !ACTIONS.includes(b.action)) throw new BadRequestException("Invalid request");
    for (const k of ["delta", "available", "total"] as const) {
      if (k in b && !Number.isFinite(Number(b[k]))) throw new BadRequestException(`Invalid ${k}`);
    }
    // Only the known fields are passed on: nothing else in the request body can reach the database layer.
    const action = {
      action: b.action,
      resourceType: b.resourceType,
      subType: typeof b.subType === "string" && b.subType ? b.subType : undefined,
      delta: Number(b.delta),
      available: Number(b.available),
      total: Number(b.total),
    } as unknown as InventoryAction;
    const h = await applyInventory(id, action);
    if (!h) throw new BadRequestException("Could not update (check the resource)");
    return { hospital: toPublic(h) };
  }
}
