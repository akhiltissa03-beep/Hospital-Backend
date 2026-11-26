import type { Migration } from "../migrator.js";
import { protectHospitalCryptId } from "./0001-protect-hospital-crypt-id.js";
import { addTrigramSearch } from "./0002-trigram-search.js";

/**
 * Tables, columns, indexes and CHECK rules are NOT listed here: they come from the entity classes
 * (database/data-source.ts) and TypeORM keeps them in sync. Only what an entity cannot express lives here,
 * in order, never edited once released.
 */
export const MIGRATIONS: Migration[] = [protectHospitalCryptId, addTrigramSearch];
