import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from "@nestjs/common";
import { findAdminById, type StoredAdmin } from "../admin/admin.repository.js";
import { AuthService, type Role } from "./auth.service.js";

interface AuthedRequest {
  headers: Record<string, string | string[] | undefined>;
  hospitalId?: string;
  admin?: StoredAdmin;
}

function bearer(req: AuthedRequest): string | null {
  const h = req.headers.authorization;
  const m = typeof h === "string" ? /^Bearer\s+(.+)$/i.exec(h) : null;
  return m ? m[1]!.trim() : null;
}

async function check(auth: AuthService, req: AuthedRequest, role: Role) {
  const token = bearer(req);
  const p = token ? await auth.verify(token) : null;
  return p && p.role === role ? p : null;
}

/** Hospital staff: needs "Authorization: Bearer <token>" from /hospital/login or /hospital/register. */
@Injectable()
export class HospitalGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const p = await check(this.auth, req, "hospital");
    if (!p) throw new UnauthorizedException("Please log in");
    req.hospitalId = p.sub;
    return true;
  }
}

/**
 * The verification team (super admin or admin staff): needs the token from /admin/login AND an account that still
 * exists and is active. The account is read from the `admins` table on every request, so a disabled admin (or one
 * whose role was changed) loses access at once instead of when the 2-hour token runs out.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    return this.run(req);
  }
  protected async run(req: AuthedRequest): Promise<boolean> {
    const p = await check(this.auth, req, "admin");
    const admin = p ? await findAdminById(p.sub) : null;
    if (!admin || !admin.active) throw new UnauthorizedException("Please log in as admin");
    req.admin = admin;
    return true;
  }
}

/** Only a super admin: managing the admin team. An admin staff member gets 403. */
@Injectable()
export class SuperAdminGuard extends AdminGuard {
  override async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    await this.run(req);
    if (req.admin!.role !== "SUPER_ADMIN") throw new ForbiddenException("Only a super admin can do this");
    return true;
  }
}

/** The logged-in hospital's crypt_id, set by HospitalGuard. */
export const HospitalId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthedRequest>().hospitalId as string,
);

/** The logged-in admin (without the password hash is up to the caller: use toPublicAdmin), set by AdminGuard. */
export const CurrentAdmin = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthedRequest>().admin as StoredAdmin,
);
