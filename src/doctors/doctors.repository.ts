import { CRYPT_PREFIX, generateCryptId } from "../common/utils/crypt-id.js";
import type { ResultSetHeader, RowDataPacket } from "../database/db-types.js";
import { getPool } from "../database/pool.js";

/**
 * Doctors, employees and their daily attendance (coming and going) for one hospital.
 * Every function takes the hospital's public crypt_id and looks up the numeric key the tables use.
 * "Today" always means the day in India (IST, UTC+5:30).
 */

const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
export const MAX_DOCTORS = 500;
export const HISTORY_DAYS = 90; // how far back a day can still be corrected

export const istDay = (ms = Date.now()) => new Date(ms + IST_MS).toISOString().slice(0, 10);

/** A day string that is real, not in the future and not older than HISTORY_DAYS. */
export const validDay = (d: unknown): d is string =>
  typeof d === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  !Number.isNaN(Date.parse(d)) &&
  d <= istDay() &&
  d >= istDay(Date.now() - HISTORY_DAYS * DAY_MS);

// ---------- doctors ----------

export type Kind = "DOCTOR" | "EMPLOYEE";
export const parseKind = (v: unknown): Kind => (v === "EMPLOYEE" ? "EMPLOYEE" : "DOCTOR");

export interface Doctor {
  id: string;
  kind: Kind;
  name: string;
  specialty: string;
  qualification: string;
  phone: string;
  createdAt: string;
}

export interface Attendance {
  doctorId: string;
  day: string; // YYYY-MM-DD (IST)
  checkIn: string | null; // ISO (UTC)
  checkOut: string | null;
}

export interface DoctorInput {
  name: string;
  specialty: string;
  qualification: string;
  phone: string;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");

/** Cleans and checks the doctor form. Returns an error message (string) or the clean values. */
export function parseDoctor(b: Record<string, unknown>): DoctorInput | string {
  const name = text(b.name, 100);
  const specialty = text(b.specialty, 60);
  const qualification = text(b.qualification, 80);
  const phone = text(b.phone, 20).replace(/[\s-]/g, "");
  if (name.length < 2) return "Enter the doctor's name";
  if (phone && !/^\+?\d{8,15}$/.test(phone)) return "Enter a valid phone number (or leave it empty)";
  return { name, specialty, qualification, phone };
}

interface DoctorRow extends RowDataPacket {
  crypt_id: string;
  kind: Kind;
  name: string;
  specialty: string;
  qualification: string;
  phone: string;
  created_at: Date;
}

/** Doctors, employees, or both (when `kind` is left out). */
export async function listDoctors(hospitalId: string, kind?: Kind): Promise<Doctor[]> {
  const pool = await getPool();
  const [rows] = await pool.query<DoctorRow[]>(
    `SELECT * FROM doctors WHERE hospital_id = ? AND active = true ${kind ? "AND kind = ?" : ""} ORDER BY name LIMIT ?`,
    kind ? [hospitalId, kind, MAX_DOCTORS] : [hospitalId, MAX_DOCTORS],
  );
  return rows.map((r) => ({
    id: r.crypt_id, // the public id; the numeric key stays inside PostgreSQL
    kind: r.kind,
    name: r.name,
    specialty: r.specialty,
    qualification: r.qualification,
    phone: r.phone,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function addDoctor(hospitalId: string, d: DoctorInput, kind: Kind = "DOCTOR"): Promise<"LIMIT" | string> {
  const pool = await getPool();
  const [c] = await pool.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS n FROM doctors WHERE hospital_id = ? AND active = true AND kind = ?",
    [hospitalId, kind],
  );
  if (Number(c[0]?.n ?? 0) >= MAX_DOCTORS) return "LIMIT";
  const id = generateCryptId(kind === "EMPLOYEE" ? CRYPT_PREFIX.employee : CRYPT_PREFIX.doctor);
  await pool.query(
    "INSERT INTO doctors (crypt_id, hospital_id, kind, name, specialty, qualification, phone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, now())",
    [id, hospitalId, kind, d.name, d.specialty, d.qualification, d.phone],
  );
  return id;
}

/** True when the doctor exists, is active and belongs to this hospital. */
async function owns(hospitalId: string, doctorId: string): Promise<boolean> {
  const pool = await getPool();
  const [r] = await pool.query<RowDataPacket[]>(
    "SELECT 1 FROM doctors WHERE crypt_id = ? AND hospital_id = ? AND active = true",
    [doctorId, hospitalId],
  );
  return r.length > 0;
}

export async function updateDoctor(hospitalId: string, doctorId: string, d: DoctorInput): Promise<boolean> {
  const pool = await getPool();
  const [r] = await pool.query<ResultSetHeader>(
    "UPDATE doctors SET name = ?, specialty = ?, qualification = ?, phone = ? WHERE crypt_id = ? AND hospital_id = ? AND active = true",
    [d.name, d.specialty, d.qualification, d.phone, doctorId, hospitalId],
  );
  return r.affectedRows > 0;
}

/** Removes the doctor from the list. Attendance history is kept. */
export async function archiveDoctor(hospitalId: string, doctorId: string): Promise<boolean> {
  const pool = await getPool();
  const [r] = await pool.query<ResultSetHeader>(
    "UPDATE doctors SET active = false WHERE crypt_id = ? AND hospital_id = ?",
    [doctorId, hospitalId],
  );
  return r.affectedRows > 0;
}

interface AttRow extends RowDataPacket {
  doctor_id: string;
  d: string;
  check_in: Date | null;
  check_out: Date | null;
}

/** Attendance of all active doctors from `fromDay` until today. */
export async function listAttendance(hospitalId: string, fromDay: string, kind?: Kind): Promise<Attendance[]> {
  const pool = await getPool();
  const [rows] = await pool.query<AttRow[]>(
    `SELECT a.doctor_id, to_char(a.day, 'YYYY-MM-DD') AS d, a.check_in, a.check_out
       FROM doctor_attendance a JOIN doctors dr ON dr.crypt_id = a.doctor_id
      WHERE dr.hospital_id = ? AND dr.active = true ${kind ? "AND dr.kind = ?" : ""} AND a.day >= ?
      ORDER BY a.day DESC`,
    kind ? [hospitalId, kind, fromDay] : [hospitalId, fromDay],
  );
  return rows.map((r) => ({
    doctorId: r.doctor_id,
    day: r.d,
    checkIn: r.check_in ? r.check_in.toISOString() : null,
    checkOut: r.check_out ? r.check_out.toISOString() : null,
  }));
}

/** The doctor arrived. The first arrival of the day is kept; coming back after leaving clears the leave time. */
export async function checkIn(hospitalId: string, doctorId: string): Promise<boolean> {
  if (!(await owns(hospitalId, doctorId))) return false;
  const pool = await getPool();
  await pool.query(
    `INSERT INTO doctor_attendance (crypt_id, doctor_id, day, check_in) VALUES (?, ?, ?, now())
     ON CONFLICT (doctor_id, day) DO UPDATE SET check_in = COALESCE(doctor_attendance.check_in, now()), check_out = NULL`,
    [generateCryptId(CRYPT_PREFIX.attendance), doctorId, istDay()],
  );
  return true;
}

/** The doctor left. Needs an arrival first. */
export async function checkOut(hospitalId: string, doctorId: string): Promise<boolean> {
  if (!(await owns(hospitalId, doctorId))) return false;
  const pool = await getPool();
  const [r] = await pool.query<ResultSetHeader>(
    "UPDATE doctor_attendance SET check_out = now() WHERE doctor_id = ? AND day = ? AND check_in IS NOT NULL",
    [doctorId, istDay()],
  );
  return r.affectedRows > 0;
}

/** "HH:MM" on `day` in India time to a UTC Date. */
function istTime(day: string, hhmm: string): Date | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) return null;
  const t = new Date(`${day}T${m[1]}:${m[2]}:00+05:30`);
  return Number.isNaN(t.getTime()) ? null : t;
}

/** Correct or enter the times by hand (for example when staff forgot to press the button). */
export async function setTimes(
  hospitalId: string,
  doctorId: string,
  day: string,
  inTime: string,
  outTime: string,
): Promise<"OK" | "NOT_FOUND" | "BAD_TIME" | "ORDER" | "FUTURE"> {
  if (!(await owns(hospitalId, doctorId))) return "NOT_FOUND";
  const cin = istTime(day, inTime);
  const cout = outTime ? istTime(day, outTime) : null;
  if (!cin || (outTime && !cout)) return "BAD_TIME";
  if (cout && cout <= cin) return "ORDER";
  if (cin.getTime() > Date.now() + 60_000 || (cout && cout.getTime() > Date.now() + 60_000)) return "FUTURE";
  const pool = await getPool();
  await pool.query(
    `INSERT INTO doctor_attendance (crypt_id, doctor_id, day, check_in, check_out) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (doctor_id, day) DO UPDATE SET check_in = EXCLUDED.check_in, check_out = EXCLUDED.check_out`,
    [generateCryptId(CRYPT_PREFIX.attendance), doctorId, day, cin, cout],
  );
  return "OK";
}

export async function clearDay(hospitalId: string, doctorId: string, day: string): Promise<boolean> {
  if (!(await owns(hospitalId, doctorId))) return false;
  const pool = await getPool();
  await pool.query("DELETE FROM doctor_attendance WHERE doctor_id = ? AND day = ?", [doctorId, day]);
  return true;
}

export { getPool as getPoolWithTables };
