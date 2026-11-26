import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { DoctorsController } from "../doctors/doctors.controller.js";
import { HospitalController } from "./hospital.controller.js";

@Module({
  imports: [AuthModule],
  controllers: [HospitalController],
})
export class HospitalModule {}
