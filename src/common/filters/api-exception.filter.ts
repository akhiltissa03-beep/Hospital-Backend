import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger, NotFoundException } from "@nestjs/common";
import type { Response } from "express";
import { BusyError } from "../utils/semaphore.js";

/**
 * Every error leaves the API as { "error": "readable text" }, the shape the dashboard and the app read.
 * The client only ever gets a fixed, safe sentence for unexpected errors; details stay in the server log.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger("API");

  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();

    if (e instanceof BusyError) {
      res.setHeader("Retry-After", "5");
      return res.status(503).json({ error: e.message });
    }

    if (e instanceof HttpException) {
      const body = e.getResponse();
      let msg = typeof body === "string" ? body : ((body as { message?: string | string[] }).message ?? e.message);
      // "Cannot GET /api/x" names the framework's routing; an unknown address just gets a plain answer
      if (e instanceof NotFoundException && typeof msg === "string" && /^Cannot [A-Z]+ \//.test(msg)) msg = "Not found";
      return res.status(e.getStatus()).json({ error: Array.isArray(msg) ? msg.join(", ") : msg });
    }

    // Errors from the body parser (bad JSON, body too large) carry their own 4xx status.
    const status = (e as { status?: number }).status;
    if (typeof status === "number" && status >= 400 && status < 500) {
      return res.status(status).json({ error: status === 413 ? "The request is too large" : "Invalid request" });
    }

    this.log.error(describe(e));
    const code = (e as { code?: string }).code;
    const message = e instanceof Error ? e.message : "";
    const error = message.startsWith("PATIENT_DATA_KEY")
      ? "The patient data key is missing. Add PATIENT_DATA_KEY to .env (see .env.example) and restart the server."
      : code === "28P01"
        ? "Database login failed. Check DATABASE_URL (or DB_USER and DB_PASSWORD), then restart the server."
        : code === "42P01"
          ? "A database table is missing. Restart the server once so it can be created (or run npm run db:migrate)."
          : code === "ECONNREFUSED" || code === "ETIMEDOUT"
            ? "Cannot reach the database. Check DATABASE_URL (or DB_HOST / DB_PORT) and that PostgreSQL is running."
            : "Server error. Please try again.";
    return res.status(500).json({ error });
  }
}

/**
 * A log line that is safe to keep. Database errors carry the SQL text or the offending values (emails, phone
 * numbers: 'Key (email)=(someone@example.com) already exists'), so for those only the error code is logged. Other errors are logged by name and message, without the stack's object dump.
 */
export function describe(e: unknown): string {
  const x = e as { code?: string; severity?: string; routine?: string; query?: string; message?: string; name?: string };
  if (x && (x.query !== undefined || x.severity !== undefined || x.routine !== undefined)) {
    return `database error ${x.code ?? "unknown"}`;
  }
  const msg = (x?.message ?? String(e)).replace(/'[^']{1,200}'/g, "'…'").slice(0, 300);
  return `${x?.name ?? "Error"}: ${msg}`;
}
