import { createCipheriv, createDecipheriv, randomBytes } from "crypto";

/**
 * Encrypts sensitive patient text (name, phone, address) before it is saved in PostgreSQL, and decrypts it when
 * the hospital reads it. AES-256-GCM with a fresh random value per field, so the same name never looks the
 * same twice and any change to the stored text is detected. The key comes from PATIENT_DATA_KEY in .env.
 */

let cached: { raw: string; key: Buffer } | null = null; // decoded once, not for every one of the thousands of fields in a search or export

function key(): Buffer {
  const raw = process.env.PATIENT_DATA_KEY?.trim();
  if (!raw) throw new Error("PATIENT_DATA_KEY is not set. Add it to .env (see .env.example) and restart the server.");
  if (cached?.raw === raw) return cached.key;
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("PATIENT_DATA_KEY must be 32 random bytes in base64 (see .env.example).");
  cached = { raw, key: k };
  return k;
}

/** "" stays "". Everything else becomes "v1:<base64 of iv + tag + ciphertext>". */
export function encryptText(plain: string): string {
  if (!plain) return "";
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return "v1:" + Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64");
}

export function decryptText(stored: string): string {
  if (!stored) return "";
  if (!stored.startsWith("v1:")) throw new Error("Unreadable patient field");
  const buf = Buffer.from(stored.slice(3), "base64");
  const d = createDecipheriv("aes-256-gcm", key(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
}
