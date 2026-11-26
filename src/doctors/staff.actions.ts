import { BadRequestException, NotFoundException } from "@nestjs/common";
import type { Response } from "express";
import { asObject } from "../common/utils/body.js";
import {
  addDoctor,
  archiveDoctor,
  checkIn,
  checkOut,
  clearDay,
  istDay,
  type Kind,
  listAttendance,
  listDoctors,
  parseDoctor,
  parseKind,
  setTimes,
  updateDoctor,
  validDay,
} from "./doctors.repository.js";


const DAY_MS = 86_400_000;
const ACTIONS = ["add", "update", "archive", "checkin", "checkout", "setTimes", "clearDay"];

/** The list (doctors or employees) with the attendance of this month and the last 7 days. */
export async function listStaff(hospitalId: string, kind: Kind) {
  const today = istDay();
  const [doctors, attendance] = await Promise.all([
    listDoctors(hospitalId, kind),
    // from the 1st of this month (or 6 days back, if that is earlier): the card shows the month and the last 7 days
    listAttendance(hospitalId, [today.slice(0, 8) + "01", istDay(Date.now() - 6 * DAY_MS)].sort()[0]!, kind),
  ]);
  return { today, serverNow: Date.now(), doctors, attendance };
}

/** add / update / archive / check in / check out / set times / clear day. `kindForAdd` is what "add" creates. */
export async function staffAction(
  hospitalId: string,
  raw: unknown,
  res: Response,
  kindForAdd: (b: Record<string, unknown>) => Kind,
  label = "Doctor",
) {
  const b = asObject(raw);
  const action = typeof b.action === "string" ? b.action : "";
  if (!ACTIONS.includes(action)) throw new BadRequestException("Invalid request");
  const doctorId = typeof b.doctorId === "string" ? b.doctorId : "";
  const notFound = () => new NotFoundException(`${label} not found`);

  if (action === "add" || action === "update") {
    const d = parseDoctor(b);
    if (typeof d === "string") throw new BadRequestException(d);
    if (action === "add") {
      const r = await addDoctor(hospitalId, d, kindForAdd(b));
      if (r === "LIMIT") throw new BadRequestException("You have reached the limit for one hospital");
      res.status(201);
      return { ok: true, id: r };
    }
    if (!(await updateDoctor(hospitalId, doctorId, d))) throw notFound();
    return { ok: true };
  }

  if (!doctorId) throw new BadRequestException(`Choose a ${label.toLowerCase()}`);

  if (action === "archive") {
    if (!(await archiveDoctor(hospitalId, doctorId))) throw notFound();
    return { ok: true };
  }
  if (action === "checkin") {
    if (!(await checkIn(hospitalId, doctorId))) throw notFound();
    return { ok: true };
  }
  if (action === "checkout") {
    if (!(await checkOut(hospitalId, doctorId))) throw new BadRequestException("Press Check in first, then Check out");
    return { ok: true };
  }

  // setTimes / clearDay work on a chosen day (today or a recent day)
  const day = b.day === undefined ? istDay() : b.day;
  if (!validDay(day)) throw new BadRequestException("Choose a valid day (today or up to 90 days back)");

  if (action === "clearDay") {
    if (!(await clearDay(hospitalId, doctorId, day))) throw notFound();
    return { ok: true };
  }

  const r = await setTimes(
    hospitalId,
    doctorId,
    day,
    typeof b.inTime === "string" ? b.inTime : "",
    typeof b.outTime === "string" ? b.outTime : "",
  );
  if (r === "NOT_FOUND") throw notFound();
  if (r === "BAD_TIME") throw new BadRequestException("Enter the times like 09:30");
  if (r === "ORDER") throw new BadRequestException("Leaving time must be after the arrival time");
  if (r === "FUTURE") throw new BadRequestException("A time cannot be in the future");
  return { ok: true };
}
