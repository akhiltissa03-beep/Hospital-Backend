import { Body, Controller, Get, Header, HttpCode, Post, Query, Res, UseGuards } from "@nestjs/common";
import type { Response } from "express";
import { HospitalGuard, HospitalId } from "../auth/auth.guards.js";
import { parseKind } from "./doctors.repository.js";
import { listStaff, staffAction } from "./staff.actions.js";

/** Doctors of the logged-in hospital, and their daily attendance. (`?kind=EMPLOYEE` still works for older clients.) */
@Controller("hospital/doctors")
@UseGuards(HospitalGuard)
export class DoctorsController {
  @Get()
  @Header("Cache-Control", "no-store")
  list(@HospitalId() id: string, @Query("kind") kindParam?: string) {
    return listStaff(id, parseKind(kindParam));
  }

  @Post()
  @HttpCode(200)
  act(@HospitalId() hospitalId: string, @Body() raw: unknown, @Res({ passthrough: true }) res: Response) {
    return staffAction(hospitalId, raw, res, (b) => parseKind(b.kind));
  }
}
