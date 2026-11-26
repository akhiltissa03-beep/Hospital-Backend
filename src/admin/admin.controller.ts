import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  Ip,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import { AuthService } from "../auth/auth.service.js";
import { AdminLoginDto, ChangeOwnPasswordDto, CreateAdminDto, ReviewDto, UpdateAdminDto } from "./dto/admin.dto.js";
import { AdminGuard, CurrentAdmin, SuperAdminGuard } from "../auth/auth.guards.js";
import { AuditService } from "../common/services/audit.service.js";
import { CryptIdPipe } from "../common/services/crypt-id.service.js";
import { AUTH_LIMIT } from "../common/utils/rate-limit.js";
import {
  createAdmin,
  findAdminByEmail,
  findAdminById,
  listAdmins,
  setAdminPasswordHash,
  toPublicAdmin,
  touchAdminLogin,
  updateAdmin,
  type StoredAdmin,
} from "./admin.repository.js";
import { setReview, toPublic } from "../hospital/hospital.repository.js";
import { adminCounts, adminList } from "../availability/search.js";

const STATUSES = ["PENDING", "VERIFIED", "REJECTED"] as const;

/**
 * The verification team. Everyone is a row in the single `admins` table; `role` decides what they may do:
 *   ADMIN_STAFF   review registrations (list, approve, reject), see their own profile, change their own password
 *   SUPER_ADMIN   all of that, and manage the team (list, add, disable, change role, reset a password)
 */
@Controller("admin")
export class AdminController {
  constructor(
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  // ---------- sign in ----------

  @Post("login")
  @HttpCode(200)
  @Throttle(AUTH_LIMIT)
  async login(@Body() dto: AdminLoginDto, @Ip() ip: string) {
    const email = dto.email.trim().toLowerCase();
    const key = "admin:" + email;
    if (this.auth.loginLocked(key)) throw new HttpException("Too many attempts. Try again in a few minutes.", HttpStatus.TOO_MANY_REQUESTS);

    const admin = await findAdminByEmail(email);
    // Always hash once, even for an unknown email or a disabled account, so timing reveals nothing.
    const check = await this.auth.verifyPassword(dto.password, admin?.passwordHash ?? (await this.auth.dummyHash()));
    if (!admin || !check.valid || !admin.active) {
      this.auth.loginFailed(key);
      await this.audit.record({ actorType: "ADMIN", actorRef: admin?.id ?? "", action: "LOGIN_FAILED", ip });
      throw new UnauthorizedException("Wrong email or password");
    }
    this.auth.loginOk(key);
    if (check.needsRehash) await setAdminPasswordHash(admin.id, await this.auth.hashPassword(dto.password));
    await touchAdminLogin(admin.id);
    await this.audit.record({ actorType: "ADMIN", actorRef: admin.id, action: "LOGIN", ip });
    return { ok: true, token: await this.auth.signAdmin(admin.id), admin: toPublicAdmin(admin) };
  }

  /** Who is logged in, and with which role. */
  @Get("me")
  @UseGuards(AdminGuard)
  me(@CurrentAdmin() admin: StoredAdmin) {
    return { admin: toPublicAdmin(admin) };
  }

  /** Any admin can change their own password (the current one is required). */
  @Post("me/password")
  @HttpCode(200)
  @Throttle(AUTH_LIMIT)
  @UseGuards(AdminGuard)
  async changeOwnPassword(@CurrentAdmin() admin: StoredAdmin, @Body() dto: ChangeOwnPasswordDto, @Ip() ip: string) {
    const check = await this.auth.verifyPassword(dto.currentPassword, admin.passwordHash);
    if (!check.valid) throw new UnauthorizedException("The current password is wrong");
    if (dto.newPassword === dto.currentPassword) throw new BadRequestException("Choose a different password");
    await setAdminPasswordHash(admin.id, await this.auth.hashPassword(dto.newPassword));
    await this.audit.record({ actorType: "ADMIN", actorRef: admin.id, action: "ADMIN_PASSWORD_CHANGE", targetRef: admin.id, ip });
    return { ok: true };
  }

  // ---------- reviewing registrations (every admin) ----------

  /** Registrations for the review screen: filtered by status, searchable, paged. */
  @Get("list")
  @UseGuards(AdminGuard)
  @Header("Cache-Control", "no-store")
  async list(@Query() p: Record<string, string | undefined>) {
    const status = STATUSES.find((x) => x === p.status);
    const limit = Math.min(Math.max(Number(p.limit) || 20, 1), 50);
    const offset = Math.max(Number(p.offset) || 0, 0);
    const [page, counts] = await Promise.all([adminList({ status, q: p.q, limit, offset }), adminCounts()]);
    return { hospitals: page.rows.map(toPublic), hasMore: page.hasMore, counts };
  }

  @Post("review")
  @HttpCode(200)
  @UseGuards(AdminGuard)
  async review(@CurrentAdmin() admin: StoredAdmin, @Body() dto: ReviewDto, @Ip() ip: string) {
    const note = (dto.note ?? "").trim();
    if (dto.status === "REJECTED" && note.length < 3) throw new BadRequestException("Please give a short reason for rejecting");

    if (!(await setReview(dto.id, dto.status, note))) throw new NotFoundException("Hospital not found");
    await this.audit.record({ actorType: "ADMIN", actorRef: admin.id, action: "REVIEW", targetRef: dto.id, ip, detail: dto.status });
    return { ok: true };
  }

  // ---------- the admin team (super admin only) ----------

  @Get("staff")
  @UseGuards(SuperAdminGuard)
  async team() {
    return { admins: (await listAdmins()).map(toPublicAdmin) };
  }

  @Post("staff")
  @UseGuards(SuperAdminGuard)
  async addAdmin(@CurrentAdmin() me: StoredAdmin, @Body() dto: CreateAdminDto, @Res({ passthrough: true }) res: Response, @Ip() ip: string) {
    const made = await createAdmin({ name: dto.name.trim(), email: dto.email, passwordHash: await this.auth.hashPassword(dto.password), role: dto.role });
    if (made === "EMAIL_TAKEN") throw new ConflictException("An admin with this email already exists");
    await this.audit.record({ actorType: "ADMIN", actorRef: me.id, action: "ADMIN_CREATE", targetRef: made.id, ip, detail: dto.role });
    res.status(201);
    return { admin: toPublicAdmin(made) };
  }

  /** Rename, change role, disable / enable, or set a new password. Fields that are left out stay as they are. */
  @Patch("staff/:id")
  @UseGuards(SuperAdminGuard)
  async changeAdmin(
    @CurrentAdmin() me: StoredAdmin,
    @Param("id", new CryptIdPipe("a")) id: string,
    @Body() dto: UpdateAdminDto,
    @Ip() ip: string,
  ) {
    if (dto.name === undefined && dto.role === undefined && dto.active === undefined && dto.password === undefined) {
      throw new BadRequestException("Nothing to change");
    }
    const target = await findAdminById(id);
    if (!target) throw new NotFoundException("Admin not found");

    const changed: string[] = [];
    if (dto.name !== undefined || dto.role !== undefined || dto.active !== undefined) {
      const r = await updateAdmin(id, { name: dto.name?.trim(), role: dto.role, active: dto.active });
      if (r === "NOT_FOUND") throw new NotFoundException("Admin not found");
      if (r === "LAST_SUPER_ADMIN") throw new ConflictException("There must always be at least one active super admin");
      if (dto.role !== undefined && dto.role !== target.role) changed.push(`role ${target.role}>${dto.role}`);
      if (dto.active !== undefined && dto.active !== target.active) changed.push(dto.active ? "enabled" : "disabled");
      if (dto.name !== undefined && dto.name.trim() !== target.name) changed.push("name");
    }
    if (dto.password !== undefined) {
      await setAdminPasswordHash(id, await this.auth.hashPassword(dto.password));
      changed.push("password reset");
    }
    await this.audit.record({ actorType: "ADMIN", actorRef: me.id, action: "ADMIN_UPDATE", targetRef: id, ip, detail: changed.join(", ") || "no change" });
    return { admin: toPublicAdmin((await findAdminById(id))!) };
  }
}
