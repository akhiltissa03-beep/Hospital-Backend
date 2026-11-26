import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { AdminController } from "./admin.controller.js";
import { AdminSeedService } from "./admin-seed.service.js";

@Module({
  imports: [AuthModule],
  controllers: [AdminController],
  providers: [AdminSeedService],
})
export class AdminModule {}
