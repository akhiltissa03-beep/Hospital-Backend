import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { DoctorsController } from "./doctors.controller.js";

@Module({
  imports: [AuthModule],
  controllers: [DoctorsController],
})
export class DoctorsModule {}
