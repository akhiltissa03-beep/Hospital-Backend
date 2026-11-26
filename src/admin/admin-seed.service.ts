import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { AuthService } from "../auth/auth.service.js";
import { countAdmins, createAdmin } from "./admin.repository.js";

/**
 * First start only: when the `admins` table is empty and ADMIN_EMAIL / ADMIN_PASSWORD are set in .env, that account
 * becomes the first SUPER_ADMIN (its password is stored hashed, like everyone else's). After that the table is the only
 * source of truth: the .env values are never read again, so remove ADMIN_PASSWORD from .env once you can log in.
 * With an empty table and no .env values nobody can log in as admin until you set them and restart.
 */
@Injectable()
export class AdminSeedService implements OnModuleInit {
  private readonly log = new Logger("AdminSeed");
  constructor(private readonly auth: AuthService) {}

  async onModuleInit() {
    try {
      await this.seed();
    } catch (e) {
      // PostgreSQL may not be reachable yet (the server retries on the first request) or the table may not exist yet
      this.log.warn(`could not check the admin team at start-up: ${(e as { code?: string }).code ?? "error"}`);
    }
  }

  /** Public so a test or a retry after a failed start can call it. Returns true when it created the first super admin. */
  async seed(): Promise<boolean> {
    const email = process.env.ADMIN_EMAIL?.trim();
    const password = process.env.ADMIN_PASSWORD;
    if ((await countAdmins()) > 0) return false;
    if (!email || !password) {
      this.log.warn("No admin exists and ADMIN_EMAIL / ADMIN_PASSWORD are not set: nobody can log in as admin.");
      return false;
    }
    const made = await createAdmin({ name: "Super Admin", email, passwordHash: await this.auth.hashPassword(password), role: "SUPER_ADMIN" });
    if (made === "EMAIL_TAKEN") return false;
    this.log.log("Created the first super admin from ADMIN_EMAIL / ADMIN_PASSWORD. You can now remove ADMIN_PASSWORD from .env.");
    return true;
  }
}
