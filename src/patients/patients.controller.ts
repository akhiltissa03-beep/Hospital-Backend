import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Ip,
  NotFoundException,
  PayloadTooLargeException,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { HospitalGuard, HospitalId } from "../auth/auth.guards.js";
import { AuditService } from "../common/services/audit.service.js";
import { asObject } from "../common/utils/body.js";
import { isCryptId } from "../common/utils/crypt-id.js";
import { parseAllotment } from "./allot.js";
import { findById, toPublic } from "../hospital/hospital.repository.js";
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  addPatient,
  deletePatient,
  exportToStream,
  importPatients,
  listPatients,
  parsePatient,
  releasePatient,
  updatePatient,
} from "./patients.repository.js";
import { istDay } from "../doctors/doctors.repository.js";

/** The hospital with its fresh counts, so the dashboard can show the change at once. */
async function freshHospital(id: string) {
  const h = await findById(id);
  return h ? toPublic(h) : null;
}

/** Patient register of the logged-in hospital. Names, phones and addresses are decrypted here, never in the database. */
@Controller("hospital/patients")
@UseGuards(HospitalGuard)
export class PatientsController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Header("Cache-Control", "no-store")
  list(@HospitalId() id: string, @Query() p: Record<string, string | undefined>) {
    return listPatients(id, {
      q: p.q,
      limit: Math.min(Math.max(Number(p.limit) || 25, 1), 100),
      offset: Math.max(Number(p.offset) || 0, 0),
    });
  }

  @Post()
  @HttpCode(200)
  async act(@HospitalId() hospitalId: string, @Body() raw: unknown, @Res({ passthrough: true }) res: Response, @Ip() ip: string) {
    const b = asObject(raw);
    const id = typeof b.id === "string" ? b.id : "";
    const validId = isCryptId(id, "p");
    const badRecord = () => new BadRequestException("Invalid record");
    const missing = () => new NotFoundException("Record not found");

    if (b.action === "delete") {
      if (!validId) throw badRecord();
      // a service the record still holds is given back inside the same database transaction
      if (!(await deletePatient(hospitalId, id))) throw missing();
      await this.audit.record({ actorType: "HOSPITAL", actorRef: hospitalId, action: "PATIENT_DELETE", targetRef: id, ip });
      return { ok: true, hospital: await freshHospital(hospitalId) };
    }

    if (b.action === "release") {
      if (!validId) throw badRecord();
      const r = await releasePatient(hospitalId, id);
      if (r === "NOT_FOUND") throw missing();
      if (r === "NOT_ALLOTTED") throw new BadRequestException("Nothing is allotted to this patient");
      return { patient: r, hospital: await freshHospital(hospitalId) };
    }

    const input = parsePatient(b);
    if (typeof input === "string") throw new BadRequestException(input);

    if (b.action === "update") {
      if (!validId) throw badRecord();
      const patient = await updatePatient(hospitalId, id, input);
      if (!patient) throw missing();
      return { patient };
    }

    if (b.action === "add") {
      const a = parseAllotment(b);
      if (typeof a === "string") throw new BadRequestException(a);

      // Saved together with the count change: all or nothing
      const r = await addPatient(hospitalId, input, a ?? undefined);
      if ("error" in r) {
        if (r.error === "NOT_LISTED") {
          throw new BadRequestException("This service is not on your dashboard yet. Add it under Dashboard > Add a resource first.");
        }
        throw new BadRequestException(r.available === 0 ? "None available right now for this service" : `Only ${r.available} available for this service`);
      }
      res.status(201);
      return { patient: r.patient, hospital: await freshHospital(hospitalId) };
    }

    throw new BadRequestException("Invalid request");
  }

  /** Downloads the register as an Excel file. With no records yet it is a blank template. */
  @Get("export")
  async export(@HospitalId() id: string, @Res() res: Response, @Ip() ip: string) {
    try {
      await exportToStream(id, res, () => {
        res.set({
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="patient-register-${istDay()}.xlsx"`,
          "Cache-Control": "no-store",
        });
        void this.audit.record({ actorType: "HOSPITAL", actorRef: id, action: "PATIENT_EXPORT", ip });
      });
    } catch (e) {
      if (res.headersSent) res.destroy(); // the download already started: all we can do is cut it, never send a half file as if it were complete
      throw e;
    }
  }

  /** Adds the rows of an uploaded .xlsx file (form field "file") to the register. */
  @Post("import")
  @HttpCode(200)
  // one byte over the limit so the check below can answer with a clear message
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_IMPORT_BYTES + 1 } }))
  async import(@HospitalId() id: string, @Ip() ip: string, @UploadedFile() file?: { originalname: string; size: number; buffer: Buffer }) {
    if (!file) throw new BadRequestException("Choose an Excel file (.xlsx)");
    if (!file.originalname.toLowerCase().endsWith(".xlsx")) throw new BadRequestException("Only .xlsx Excel files can be imported");
    if (file.size === 0) throw new BadRequestException("The file is empty");
    if (file.size > MAX_IMPORT_BYTES) throw new PayloadTooLargeException("The file is too large (limit 5 MB)");

    const data = file.buffer.buffer.slice(file.buffer.byteOffset, file.buffer.byteOffset + file.buffer.byteLength) as ArrayBuffer;
    const r = await importPatients(id, data);
    if (r === "TOO_BIG") throw new PayloadTooLargeException("This file unpacks to far more data than a patient register needs, so it was refused.");
    if (r === "BAD_FILE") throw new BadRequestException("This file could not be read. Save it as .xlsx and try again.");
    if (r === "NO_HEADER") {
      throw new BadRequestException("Could not find the heading row. The first row needs at least: Name, Age, Gender (Phone, Address and Visit type are optional).");
    }
    if (r === "TOO_MANY") throw new BadRequestException(`Too many rows. Import up to ${MAX_IMPORT_ROWS} at a time.`);
    await this.audit.record({ actorType: "HOSPITAL", actorRef: id, action: "PATIENT_IMPORT", ip, detail: `${r.imported} rows` });
    return { imported: r.imported, skipped: r.skipped.slice(0, 20), skippedCount: r.skipped.length };
  }
}
