import { IsNotEmpty, IsOptional, IsString, Length, MaxLength } from "class-validator";
import { MAX_PASSWORD_LENGTH } from "../../auth/auth.service.js";

// The global ValidationPipe (app.module.ts) is set to whitelist + forbidNonWhitelisted: a field that is not
// declared here is rejected, so a client can never slip in something like `status` or `passwordHash` (mass assignment).

export class LoginDto {
  @IsString({ message: "Enter email and password" })
  @IsNotEmpty({ message: "Enter email and password" })
  @MaxLength(190, { message: "Enter email and password" })
  email!: string;

  @IsString({ message: "Enter email and password" })
  @IsNotEmpty({ message: "Enter email and password" })
  @MaxLength(MAX_PASSWORD_LENGTH, { message: "Enter email and password" })
  password!: string;
}

export class RefreshDto {
  /** Mobile app: in the body. Web dashboard (cookie mode): left out, the httpOnly cookie is used instead. */
  @IsOptional()
  @IsString({ message: "Invalid refresh token" })
  @Length(20, 200, { message: "Invalid refresh token" })
  refreshToken!: string;
}
