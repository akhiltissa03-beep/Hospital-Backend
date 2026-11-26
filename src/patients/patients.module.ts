import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { PatientsController } from "./patients.controller.js";

@Module({
  imports: [AuthModule],
  controllers: [PatientsController],
})
export class PatientsModule {}
