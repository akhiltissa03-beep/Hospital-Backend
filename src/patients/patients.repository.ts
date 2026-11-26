import ExcelJS from "exceljs";
import type { Writable } from "node:stream";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "../database/db-types.js";
import { Semaphore, yieldToEventLoop } from "../common/utils/semaphore.js";
import { allot, giveBack, parseService, serviceLabel, type Allotment } from "./allot.js";
import { decryptText, encryptText } from "../common/utils/crypt.js";
import { hospitalKey } from "../hospital/hospital.repository.js";
import { CRYPT_PREFIX, generateCryptId } from "../common/utils/crypt-id.js";
import { invalidatePublicCache } from "../common/utils/publicCache.js";
import { getPoolWithTables, istDay } from "../doctors/doctors.repository.js";
import type { ResourceType } from "../common/types.js";
import { checkXlsxSize } from "./xlsxGuard.js";

/**
 * Patient register, kept in PostgreSQL (table `patients`). Name, phone and address are encrypted before they are
 * saved (lib/crypt.ts). Allotting or releasing a service changes the hospital's bed or blood count in the
 * SAME transaction as the patient record, so the two can never disagree. Excel is only an import and export
 * format: the file is built in memory from the database rows when it is asked for.
 */

export interface Patient {
  id: string; // the public crypt_id (p_...)
  no: string; // P000001, the hospital's own running number (shown in the register)
  date: string; // 2026-11-23 (India date)
  time: string; // 09:41 AM
  name: string;
  phone: string;
  age: number;
  gender: "Male" | "Female" | "Other";
  address: string;
  visitType: "OPD" | "Emergency" | "Admission";
  /** the service allotted to the patient, like "ICU Bed" or "Blood O+" (empty when none) */
  service: string;
  quantity: number;
  status: "Allotted" | "Released" | "";
  releasedAt: string; // "2026-11-23 04:10 PM"
}

export interface PatientInput {
  name: string;
  phone: string;
  age: number;
  gender: Patient["gender"];
  address: string;
  visitType: Patient["visitType"];
}

export const GENDERS: Patient["gender"][] = ["Male", "Female", "Other"];
export const VISIT_TYPES: Patient["visitType"][] = ["OPD", "Emergency", "Admission"];
export const MAX_IMPORT_ROWS = 5000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const SEARCH_SCAN_LIMIT = 20_000; // a search decrypts at most this many of a hospital's newest records
const SCAN_CHUNK = 1000; // rows read and decrypted per step; the server answers other requests between steps
const EXPORT_CHUNK = 1000;
/** At most 2 register searches run at once; others wait in line (up to 20), then get 503. */
const searchGate = new Semaphore(2, 20);

// ---------- cleaning and checking ----------

const text = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().replace(/\s+/g, " ").slice(0, max) : "";

export function normalizeGender(v: unknown): Patient["gender"] | null {
  const g = String(v ?? "").trim().toLowerCase();
  if (["m", "male", "man", "boy"].includes(g)) return "Male";
  if (["f", "female", "woman", "girl"].includes(g)) return "Female";
  if (["o", "other", "others", "transgender", "t"].includes(g)) return "Other";
  return null;
}

export function normalizeVisit(v: unknown): Patient["visitType"] {
  const t = String(v ?? "").trim().toLowerCase();
  if (t.startsWith("em") || t === "casualty" || t === "er") return "Emergency";
  if (t.startsWith("ad") || t === "ipd" || t === "inpatient") return "Admission";
  return "OPD";
}

/** Checks the form values. Returns an error message (string) or the clean values. */
export function parsePatient(b: Record<string, unknown>): PatientInput | string {
  const name = text(b.name, 100);
  const phone = text(b.phone, 20).replace(/[\s-]/g, "");
  const age = Number(b.age);
  const gender = normalizeGender(b.gender);
  const address = text(b.address, 200);
  if (name.length < 2) return "Enter the patient's name";
  if (phone && !/^\+?\d{8,15}$/.test(phone)) return "Enter a valid phone number (or leave it empty)";
  if (!Number.isFinite(age) || age < 0 || age > 120 || !Number.isInteger(age)) return "Enter the age in years (0 to 120)";
  if (!gender) return "Choose the gender";
  return { name, phone, age, gender, address, visitType: normalizeVisit(b.visitType) };
}

// ---------- rows <-> patients ----------

interface Row extends RowDataPacket {
  id: number;
  crypt_id: string;
  seq: number;
  name_enc: string;
  phone_enc: string;
  address_enc: string;
  age: number;
  gender: Patient["gender"];
  visit_type: Patient["visitType"];
  resource_type: ResourceType | null;
  sub_type: string;
  quantity: number;
  status: string;
  released_at: Date | null;
  created_at: Date;
}

const code = (seq: number) => "P" + String(seq).padStart(6, "0");

const clock = (d: Date) => ({
  date: istDay(d.getTime()),
  time: d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).toUpperCase(),
});

function toPatient(r: Row): Patient {
  const made = clock(r.created_at);
  const rel = r.released_at ? clock(r.released_at) : null;
  return {
    id: r.crypt_id,
    no: code(r.seq),
    date: made.date,
    time: made.time,
    name: decryptText(r.name_enc),
    phone: decryptText(r.phone_enc),
    age: r.age,
    gender: r.gender,
    address: decryptText(r.address_enc),
    visitType: r.visit_type,
    service: r.resource_type ? serviceLabel({ resourceType: r.resource_type, subType: r.sub_type || undefined }) : "",
    quantity: r.quantity,
    status: r.status === "Allotted" || r.status === "Released" ? r.status : "",
    releasedAt: rel ? `${rel.date} ${rel.time}` : "",
  };
}

const allotmentOf = (r: Row): Allotment | null =>
  r.status === "Allotted" && r.resource_type && r.quantity > 0
    ? { resourceType: r.resource_type, subType: r.sub_type || undefined, quantity: r.quantity }
    : null;

/** One transaction that first locks the hospital's row, so changes to one hospital's patients and counts happen one at a time. */
/** The hospital's crypt_id, after checking that the hospital exists (patients store it in `hospital_id`). */
async function need(cryptId: string): Promise<string> {
  const id = await hospitalKey(cryptId);
  if (id === null) throw new Error("Hospital not found");
  return id;
}

async function tx<T>(hospitalId: string, fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const pool = await getPoolWithTables();
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const [lock] = await c.query<RowDataPacket[]>("SELECT id FROM hospitals WHERE crypt_id = ? FOR UPDATE", [hospitalId]);
    if (lock.length === 0) throw new Error("Hospital not found");
    const out = await fn(c);
    await c.commit();
    return out;
  } catch (e) {
    try {
      await c.rollback();
    } catch {
      // the connection is gone; nothing more to undo
    }
    throw e;
  } finally {
    c.release();
  }
}

const nextSeq = async (c: PoolConnection, hospitalId: string) => {
  const [r] = await c.query<RowDataPacket[]>("SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM patients WHERE hospital_id = ?", [hospitalId]);
  return Number(r[0]!.n);
};

// ---------- read ----------

export async function listPatients(
  hospitalCrypt: string,
  o: { q?: string; limit: number; offset: number },
): Promise<{ rows: Patient[]; total: number; all: number; today: number; hasMore: boolean }> {
  const hospitalId = await need(hospitalCrypt);
  const pool = await getPoolWithTables();

  const [c] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM patients WHERE hospital_id = ?", [hospitalId]);
  const all = Number(c[0]!.n);
  const dayStart = new Date(`${istDay()}T00:00:00+05:30`);
  const [t] = await pool.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS n FROM patients WHERE hospital_id = ? AND created_at >= ? AND created_at < ?",
    [hospitalId, dayStart, new Date(dayStart.getTime() + 86_400_000)],
  );
  const today = Number(t[0]!.n);

  const q = (o.q ?? "").trim().toLowerCase().slice(0, 80);
  if (!q) {
    const [rows] = await pool.query<Row[]>(
      "SELECT * FROM patients WHERE hospital_id = ? ORDER BY seq DESC LIMIT ? OFFSET ?",
      [hospitalId, o.limit, o.offset],
    );
    return { rows: rows.map(toPatient), total: all, all, today, hasMore: o.offset + o.limit < all };
  }

  // Names, phones and addresses are encrypted, so a search reads the newest records and compares them here.
  // It works through the register 1,000 records at a time and lets the server answer other requests between steps
  // (the earlier version decrypted 20,000 records in one go: 3 to 5 seconds during which NOBODY got an answer).
  const hits = await searchGate.run(async () => {
    const found: Patient[] = [];
    let before = 2_147_483_647; // seq is a 32-bit integer column
    for (let scanned = 0; scanned < SEARCH_SCAN_LIMIT; scanned += SCAN_CHUNK) {
      const [chunk] = await pool.query<Row[]>(
        "SELECT * FROM patients WHERE hospital_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?",
        [hospitalId, before, SCAN_CHUNK],
      );
      if (chunk.length === 0) break;
      for (const r of chunk) {
        const p = toPatient(r);
        if ([p.name, p.phone, p.no, p.address, p.service].some((v) => v.toLowerCase().includes(q))) found.push(p);
      }
      before = chunk[chunk.length - 1]!.seq;
      await yieldToEventLoop();
    }
    return found;
  });
  return { rows: hits.slice(o.offset, o.offset + o.limit), total: hits.length, all, today, hasMore: o.offset + o.limit < hits.length };
}

// ---------- change ----------

export type AddResult = { patient: Patient } | { error: "NOT_LISTED" } | { error: "INSUFFICIENT"; available: number };

/** Saves a patient. With an allotment, the count is lowered in the same transaction (nothing is saved if there is not enough). */
export async function addPatient(hospitalCrypt: string, input: PatientInput, a?: Allotment): Promise<AddResult> {
  const hospitalId = await need(hospitalCrypt);
  const result = await tx(hospitalId, async (c): Promise<AddResult> => {
    if (a) {
      const r = await allot(hospitalId, a, c);
      if (r === "NOT_LISTED") return { error: "NOT_LISTED" };
      if (typeof r === "object") return { error: "INSUFFICIENT", available: r.available };
    }
    const seq = await nextSeq(c, hospitalId);
    const cryptId = generateCryptId(CRYPT_PREFIX.patient);
    await c.query(
      `INSERT INTO patients
         (crypt_id, hospital_id, seq, name_enc, phone_enc, address_enc, age, gender, visit_type, resource_type, sub_type, quantity, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now(), now())`,
      [
        cryptId, hospitalId, seq, encryptText(input.name), encryptText(input.phone), encryptText(input.address), input.age, input.gender,
        input.visitType, a?.resourceType ?? null, a?.subType ?? "", a?.quantity ?? 0, a ? "Allotted" : "",
      ],
    );
    const [row] = await c.query<Row[]>("SELECT * FROM patients WHERE crypt_id = ?", [cryptId]);
    return { patient: toPatient(row[0]!) };
  });
  if (a && "patient" in result) invalidatePublicCache(); // after the commit, so nobody re-caches the old count
  return result;
}

/** Corrects a record. The service, quantity and status stay as they were. */
export async function updatePatient(hospitalCrypt: string, id: string, input: PatientInput): Promise<Patient | null> {
  const hospitalId = await need(hospitalCrypt);
  const pool = await getPoolWithTables();
  const [r] = await pool.query<ResultSetHeader>(
    `UPDATE patients SET name_enc = ?, phone_enc = ?, address_enc = ?, age = ?, gender = ?, visit_type = ?, updated_at = now()
      WHERE hospital_id = ? AND crypt_id = ?`,
    [encryptText(input.name), encryptText(input.phone), encryptText(input.address), input.age, input.gender, input.visitType, hospitalId, id],
  );
  if (r.affectedRows === 0) return null;
  const [row] = await pool.query<Row[]>("SELECT * FROM patients WHERE hospital_id = ? AND crypt_id = ?", [hospitalId, id]);
  return row[0] ? toPatient(row[0]) : null;
}

/** Deletes a record. A service it still holds is given back to the count in the same transaction. */
export async function deletePatient(hospitalCrypt: string, id: string): Promise<Patient | null> {
  const hospitalId = await need(hospitalCrypt);
  let gave = false;
  const out = await tx(hospitalId, async (c) => {
    const [rows] = await c.query<Row[]>("SELECT * FROM patients WHERE hospital_id = ? AND crypt_id = ? FOR UPDATE", [hospitalId, id]);
    const r = rows[0];
    if (!r) return null;
    const held = allotmentOf(r);
    if (held) {
      await giveBack(hospitalId, held, c);
      gave = true;
    }
    await c.query("DELETE FROM patients WHERE hospital_id = ? AND crypt_id = ?", [hospitalId, id]);
    return toPatient(r);
  });
  if (gave) invalidatePublicCache();
  return out;
}

/** The patient left: the bed or units go back to the count (never above the total) and the record is marked Released. */
export async function releasePatient(hospitalCrypt: string, id: string): Promise<Patient | "NOT_FOUND" | "NOT_ALLOTTED"> {
  const hospitalId = await need(hospitalCrypt);
  const out = await tx(hospitalId, async (c) => {
    const [rows] = await c.query<Row[]>("SELECT * FROM patients WHERE hospital_id = ? AND crypt_id = ? FOR UPDATE", [hospitalId, id]);
    const r = rows[0];
    if (!r) return "NOT_FOUND" as const;
    const held = allotmentOf(r);
    if (!held) return "NOT_ALLOTTED" as const;
    await giveBack(hospitalId, held, c);
    await c.query("UPDATE patients SET status = 'Released', released_at = now(), updated_at = now() WHERE hospital_id = ? AND crypt_id = ?", [hospitalId, id]);
    const [after] = await c.query<Row[]>("SELECT * FROM patients WHERE hospital_id = ? AND crypt_id = ?", [hospitalId, id]);
    return toPatient(after[0]!);
  });
  if (typeof out === "object") invalidatePublicCache();
  return out;
}

// ---------- Excel: built and read in memory ----------

const HEADERS = ["Patient ID", "Date", "Time", "Name", "Phone", "Age", "Gender", "Address", "Visit type", "Service", "Quantity", "Status", "Released on"] as const;

const cellText = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("text" in v) return String(v.text ?? "");
    if ("result" in v) return String(v.result ?? "");
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return "";
  }
  return String(v);
};

/** At most one register is exported at a time, and one that is waiting too long is refused (503): an export is the heaviest thing the API does. */
const exportGate = new Semaphore(1, 3);

/**
 * Writes the register as an .xlsx file straight into `out` (the HTTP response), 1,000 patients at a time.
 * Memory stays flat and the server keeps answering other requests, however large the register is (the earlier
 * version built the whole workbook in memory: 100,000 patients took 1.5 GB and froze the API for 16 seconds).
 * With no records yet it is a blank template.
 */
export async function exportToStream(hospitalCrypt: string, out: Writable, onStart?: () => void): Promise<void> {
  const hospitalId = await need(hospitalCrypt);
  await exportGate.run(async () => {
    onStart?.(); // the download headers are set only now, so a refused (503) export is still a normal JSON error
    const pool = await getPoolWithTables();
    const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true, useSharedStrings: false });
    wb.creator = "LifeLine";
    const ws = wb.addWorksheet("Patients", { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = [12, 12, 10, 28, 16, 7, 10, 40, 12, 16, 10, 11, 20].map((width, i) => ({ key: "c" + i, width }));
    ws.autoFilter = "A1:M1";

    const head = ws.addRow([...HEADERS]);
    head.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F766E" } };
    });
    head.commit();

    let last = 0;
    for (;;) {
      const [rows] = await pool.query<Row[]>(
        "SELECT * FROM patients WHERE hospital_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?",
        [hospitalId, last, EXPORT_CHUNK],
      );
      if (rows.length === 0) break;
      for (const r of rows) {
        const p = toPatient(r);
        const row = ws.addRow([p.no, p.date, p.time, p.name, p.phone, p.age, p.gender, p.address, p.visitType, p.service, p.quantity || null, p.status, p.releasedAt]);
        row.getCell(5).numFmt = "@"; // keep leading zeros and the + sign
        row.commit();
        last = r.seq;
      }
      await yieldToEventLoop();
    }
    ws.commit();
    await wb.commit();
  });
}

export interface ImportResult {
  imported: number;
  skipped: { row: number; reason: string }[];
}

const HEAD_ALIASES: Record<string, string[]> = {
  name: ["name", "patient name", "patientname", "full name"],
  phone: ["phone", "phone number", "mobile", "mobile number", "contact", "contact number"],
  age: ["age", "age (years)"],
  gender: ["gender", "sex"],
  address: ["address", "city", "location"],
  visit: ["visit type", "visittype", "type", "visit"],
};

/** Reads an uploaded .xlsx (any layout with a header row) and adds the valid rows. They carry no service allotment. */
export async function importPatients(hospitalCrypt: string, data: ArrayBuffer): Promise<ImportResult | "BAD_FILE" | "NO_HEADER" | "TOO_MANY" | "TOO_BIG"> {
  // A small upload can unpack to gigabytes. Check what is really inside before the spreadsheet library reads it.
  const verdict = await checkXlsxSize(Buffer.from(data));
  if (verdict === "TOO_BIG") return "TOO_BIG";
  if (verdict !== "OK") return "BAD_FILE";
  const src = new ExcelJS.Workbook();
  try {
    await src.xlsx.load(data);
  } catch {
    return "BAD_FILE";
  }
  const sws = src.worksheets[0];
  if (!sws) return "BAD_FILE";

  let headRow = 0;
  const col: Record<string, number> = {};
  for (let r = 1; r <= Math.min(10, sws.rowCount) && !headRow; r++) {
    const found: Record<string, number> = {};
    sws.getRow(r).eachCell((c, n) => {
      const h = cellText(c.value).trim().toLowerCase();
      for (const [key, names] of Object.entries(HEAD_ALIASES)) if (names.includes(h) && !found[key]) found[key] = n;
    });
    if (found.name && found.age && found.gender) {
      headRow = r;
      Object.assign(col, found);
    }
  }
  if (!headRow) return "NO_HEADER";
  if (sws.rowCount - headRow > MAX_IMPORT_ROWS) return "TOO_MANY";

  const result: ImportResult = { imported: 0, skipped: [] };
  const good: PatientInput[] = [];
  for (let r = headRow + 1; r <= sws.rowCount; r++) {
    const row = sws.getRow(r);
    const get = (k: string) => (col[k] ? cellText(row.getCell(col[k]).value) : "");
    if (!get("name") && !get("age") && !get("phone")) continue; // empty line
    const parsed = parsePatient({ name: get("name"), phone: get("phone"), age: get("age"), gender: get("gender"), address: get("address"), visitType: get("visit") });
    if (typeof parsed === "string") result.skipped.push({ row: r, reason: parsed });
    else good.push(parsed);
  }
  if (good.length === 0) return result;
  const hospitalId = await need(hospitalCrypt);
  await tx(hospitalId, async (c) => {
    let seq = await nextSeq(c, hospitalId);
    for (let i = 0; i < good.length; i += 200) {
      const chunk = good.slice(i, i + 200);
      const params: unknown[] = [];
      for (const p of chunk) {
        const now = new Date();
        params.push(generateCryptId(CRYPT_PREFIX.patient), hospitalId, seq++, encryptText(p.name), encryptText(p.phone), encryptText(p.address), p.age, p.gender, p.visitType, "", 0, "", now, now);
      }
      const row = "(" + Array(14).fill("?").join(", ") + ")";
      await c.query(
        `INSERT INTO patients (crypt_id, hospital_id, seq, name_enc, phone_enc, address_enc, age, gender, visit_type, sub_type, quantity, status, created_at, updated_at) VALUES ${Array(chunk.length).fill(row).join(", ")}`,
        params,
      );
    }
  });
  result.imported = good.length;
  return result;
}
