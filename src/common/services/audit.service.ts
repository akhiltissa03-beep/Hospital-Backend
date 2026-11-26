import { Injectable, Logger } from "@nestjs/common";
import { getPool } from "../../database/pool.js";
import { CRYPT_PREFIX, generateCryptId } from "../utils/crypt-id.js";

export type AuditActor = "HOSPITAL" | "ADMIN" | "SYSTEM";

export interface AuditEvent {
  actorType: AuditActor;
  /** the hospital's crypt_id, or "admin" */
  actorRef?: string;
  /** SCREAMING_SNAKE_CASE, e.g. LOGIN, LOGIN_FAILED, REVIEW, PATIENT_EXPORT */
  action: string;
  /** what was acted on: a crypt_id or a patient number. Never a name, phone, email, password or token. */
  targetRef?: string;
  ip?: string;
  /** short free text for context ("VERIFIED", "12 rows"). Never personal data. */
  detail?: string;
}

/**
 * Writes security-relevant events to `audit_log`. A failure to write is logged and swallowed: the audit trail must
 * never be the reason a patient cannot be admitted. Callers must pass references only, never personal data or secrets.
 */
@Injectable()
export class AuditService {
  private readonly log = new Logger(AuditService.name);

  async record(e: AuditEvent): Promise<void> {
    try {
      const pool = await getPool();
      await pool.query(
        `INSERT INTO audit_log (crypt_id, actor_type, actor_ref, action, target_ref, ip, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, now())`,
        [generateCryptId(CRYPT_PREFIX.auditLog), e.actorType, (e.actorRef ?? "").slice(0, 48), e.action.slice(0, 40), (e.targetRef ?? "").slice(0, 64), (e.ip ?? "").slice(0, 45), (e.detail ?? "").slice(0, 255)],
      );
    } catch (err) {
      this.log.warn(`could not write audit event ${e.action}: ${(err as { code?: string }).code ?? "error"}`);
    }
  }
}
