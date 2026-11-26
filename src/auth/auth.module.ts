import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { AuthService } from "./auth.service.js";
import { AdminGuard, HospitalGuard, SuperAdminGuard } from "./auth.guards.js";
import { RefreshTokenService } from "./refresh-token.service.js";

function jwtSecret(): string {
  const s = process.env.JWT_SECRET?.trim();
  if (s && s.length >= 32) return s;
  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET is missing or too short (use at least 32 random characters). See .env.example.");
  }
  console.warn("[LifeLine] JWT_SECRET is not set: using an insecure development secret. Set it in .env before going live.");
  return "dev-only-secret-change-me-dev-only-secret";
}

@Module({
  imports: [JwtModule.registerAsync({ useFactory: () => ({ secret: jwtSecret(), signOptions: { algorithm: "HS256" } }) })],
  providers: [AuthService, RefreshTokenService, HospitalGuard, AdminGuard, SuperAdminGuard],
  exports: [AuthService, RefreshTokenService, HospitalGuard, AdminGuard, SuperAdminGuard],
})
export class AuthModule {}
