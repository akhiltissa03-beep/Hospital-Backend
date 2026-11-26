import { Body, Controller, Get, Header, HttpCode, Post, Res, UseGuards } from "@nestjs/common";
import type { Response } from "express";
import { HospitalGuard, HospitalId } from "../auth/auth.guards.js";
import { listStaff, staffAction } from "../doctors/staff.actions.js";

/**
 * Employees (nurses, technicians, administration ...) of the logged-in hospital and their daily attendance.
 * They are stored in the same table as doctors (told apart by `kind`), so this reuses the doctors logic with
 * the kind fixed to EMPLOYEE.
 */
@Controller("hospital/employees")
@UseGuards(HospitalGuard)
export class EmployeesController {
  @Get()
  @Header("Cache-Control", "no-store")
  list(@HospitalId() id: string) {
    return listStaff(id, "EMPLOYEE");
  }

  @Post()
  @HttpCode(200)
  act(@HospitalId() hospitalId: string, @Body() raw: unknown, @Res({ passthrough: true }) res: Response) {
    return staffAction(hospitalId, raw, res, () => "EMPLOYEE", "Employee");
  }
}
