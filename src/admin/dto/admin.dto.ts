import { IsBoolean, IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, Length, MaxLength, MinLength } from "class-validator";
import { MAX_PASSWORD_LENGTH } from "../../auth/auth.service.js";
import { IsCryptId } from "../../common/services/crypt-id.service.js";
import { ADMIN_ROLES, type AdminRole } from "../entities/admin.entity.js";

/** Admin passwords are longer than hospital ones: the team can approve registrations and see every hospital's contact details. */
export const MIN_ADMIN_PASSWORD_LENGTH = 12;

export class AdminLoginDto {
  @IsString({ message: "Wrong email or password" })
  @MaxLength(190, { message: "Wrong email or password" })
  email!: string;

  @IsString({ message: "Wrong email or password" })
  @MaxLength(MAX_PASSWORD_LENGTH, { message: "Wrong email or password" })
  password!: string;
}

export class ReviewDto {
  @IsCryptId("h", { message: "Invalid request" })
  id!: string;

  @IsIn(["VERIFIED", "REJECTED"], { message: "Invalid request" })
  status!: "VERIFIED" | "REJECTED";

  @IsOptional()
  @IsString({ message: "Invalid request" })
  @MaxLength(255, { message: "Invalid request" })
  note?: string;
}

// ---------- the admin team (super admin only) ----------

export class CreateAdminDto {
  @IsString({ message: "Enter the admin's name" })
  @Length(2, 120, { message: "Enter the admin's name (2 to 120 characters)" })
  name!: string;

  @IsEmail({}, { message: "Enter a valid email" })
  @MaxLength(190, { message: "Enter a valid email" })
  email!: string;

  @IsString({ message: `Password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters` })
  @MinLength(MIN_ADMIN_PASSWORD_LENGTH, { message: `Password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters` })
  @MaxLength(MAX_PASSWORD_LENGTH, { message: `Password must be at most ${MAX_PASSWORD_LENGTH} characters` })
  password!: string;

  @IsIn(ADMIN_ROLES, { message: "Role must be SUPER_ADMIN or ADMIN_STAFF" })
  role!: AdminRole;
}

export class UpdateAdminDto {
  @IsOptional()
  @IsString({ message: "Enter the admin's name" })
  @Length(2, 120, { message: "Enter the admin's name (2 to 120 characters)" })
  name?: string;

  @IsOptional()
  @IsIn(ADMIN_ROLES, { message: "Role must be SUPER_ADMIN or ADMIN_STAFF" })
  role?: AdminRole;

  @IsOptional()
  @IsBoolean({ message: "active must be true or false" })
  active?: boolean;

  /** A super admin can set a new password for somebody who forgot theirs. */
  @IsOptional()
  @IsString({ message: `Password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters` })
  @MinLength(MIN_ADMIN_PASSWORD_LENGTH, { message: `Password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters` })
  @MaxLength(MAX_PASSWORD_LENGTH, { message: `Password must be at most ${MAX_PASSWORD_LENGTH} characters` })
  password?: string;
}

export class ChangeOwnPasswordDto {
  @IsString({ message: "Enter your current password" })
  @IsNotEmpty({ message: "Enter your current password" })
  @MaxLength(MAX_PASSWORD_LENGTH, { message: "Enter your current password" })
  currentPassword!: string;

  @IsString({ message: `New password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters` })
  @MinLength(MIN_ADMIN_PASSWORD_LENGTH, { message: `New password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters` })
  @MaxLength(MAX_PASSWORD_LENGTH, { message: `New password must be at most ${MAX_PASSWORD_LENGTH} characters` })
  newPassword!: string;
}
