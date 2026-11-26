import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { EmployeesController } from "./employees.controller.js";

@Module({
  imports: [AuthModule],
  controllers: [EmployeesController],
})
export class EmployeesModule {}
