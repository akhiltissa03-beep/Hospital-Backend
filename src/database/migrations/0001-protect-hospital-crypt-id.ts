import type { Migration } from "../migrator.js";

/**
 * A public id that changes would break every link, app and token that holds it, so the database itself refuses to
 * change `hospitals.crypt_id` after the row exists (the app never does, this protects against a mistake or a
 * hand-typed UPDATE).
 */
export const protectHospitalCryptId: Migration = {
  name: "0001_protect_hospital_crypt_id",
  async up(db) {
    await db.query(`
      CREATE OR REPLACE FUNCTION hospitals_crypt_id_immutable() RETURNS trigger AS $$
      BEGIN
        IF NEW.crypt_id IS DISTINCT FROM OLD.crypt_id THEN
          RAISE EXCEPTION 'hospitals.crypt_id cannot be changed';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`);
    await db.query("DROP TRIGGER IF EXISTS trg_hospitals_crypt_id_immutable ON hospitals");
    await db.query(`
      CREATE TRIGGER trg_hospitals_crypt_id_immutable BEFORE UPDATE ON hospitals
      FOR EACH ROW EXECUTE FUNCTION hospitals_crypt_id_immutable()`);
  },
};
