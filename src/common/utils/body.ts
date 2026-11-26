import { BadRequestException } from "@nestjs/common";

/** The JSON body must be an object (not missing, not a list). */
export function asObject(b: unknown): Record<string, unknown> {
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new BadRequestException("Invalid request");
  return b as Record<string, unknown>;
}
