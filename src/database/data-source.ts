import { DataSource } from "typeorm";
import { Admin } from "../admin/entities/admin.entity.js";
import { RefreshToken } from "../auth/entities/refresh-token.entity.js";
import { AuditLog } from "../common/entities/audit-log.entity.js";
import { databaseConfig } from "../config/database.config.js";
import { Doctor } from "../doctors/entities/doctor.entity.js";
import { DoctorAttendance } from "../doctors/entities/doctor-attendance.entity.js";
import { Hospital } from "../hospital/entities/hospital.entity.js";
import { InventoryItem } from "../hospital/entities/inventory-item.entity.js";
import { Patient } from "../patients/entities/patient.entity.js";

/**
 * Every table of the app is an entity class (a `*.entity.ts` file next to the feature that owns it). A new entity
 * must be added to this list. On start-up (and with `npm run db:migrate`) TypeORM compares these classes with the
 * database and creates the missing tables and columns, so a new `@Column` shows up in PostgreSQL by itself.
 *
 * Queries go through the pg pool in database/pool.ts; TypeORM is only used here, to keep the structure in sync.
 */
export const ENTITIES = [Hospital, InventoryItem, Doctor, DoctorAttendance, Patient, Admin, RefreshToken, AuditLog];

export async function syncSchema(): Promise<void> {
  const c = databaseConfig();
  const ds = new DataSource({
    type: "postgres",
    ...(c.url ? { url: c.url } : { host: c.host, port: c.port, username: c.user, password: c.password, database: c.database }),
    ssl: c.ssl as unknown as boolean | undefined, // same TLS settings as the pg pool
    entities: ENTITIES,
    synchronize: false,
    logging: ["error"],
    poolSize: 2,
    connectTimeoutMS: 10_000,
  });
  await ds.initialize();
  try {
    await ds.synchronize(); // creates tables and adds / changes columns and indexes to match the entities
  } finally {
    await ds.destroy();
  }
}
