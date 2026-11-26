import { inflateRaw } from "node:zlib";
import { promisify } from "node:util";

const inflate = promisify(inflateRaw);

/**
 * An .xlsx file is a zip. A "zip bomb" is a tiny upload (under the 5 MB limit) that unpacks to hundreds of MB; reading
 * one with the spreadsheet library used 1.3 GB of memory and froze the server for 5 seconds. This check runs BEFORE the
 * library sees the file: it reads the zip's table of contents, then really inflates every part with a hard output
 * limit (so a file that lies about its sizes cannot get past it either).
 *
 * A genuine register of 5,000 patients unpacks to well under 2 MB, so the limits below are very generous for real use.
 */
export const MAX_UNPACKED_TOTAL = 15 * 1024 * 1024;
export const MAX_UNPACKED_ENTRY = 12 * 1024 * 1024;
const MAX_ENTRIES = 60;

export type XlsxCheck = "OK" | "NOT_A_ZIP" | "TOO_BIG";

export async function checkXlsxSize(buf: Buffer): Promise<XlsxCheck> {
  // End of central directory record: the last 22+ bytes
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return "NOT_A_ZIP";
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return "TOO_BIG"; // zip64: not used by spreadsheets of this size
  if (count > MAX_ENTRIES) return "TOO_BIG";
  if (cdOffset + cdSize > buf.length) return "NOT_A_ZIP";

  const parts: { method: number; compSize: number; declared: number; local: number }[] = [];
  let p = cdOffset;
  let declaredTotal = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return "NOT_A_ZIP";
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const declared = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    if (declared > MAX_UNPACKED_ENTRY) return "TOO_BIG";
    declaredTotal += declared;
    if (declaredTotal > MAX_UNPACKED_TOTAL) return "TOO_BIG";
    parts.push({ method, compSize, declared, local });
    p += 46 + nameLen + extraLen + commentLen;
  }

  // The sizes above are only what the file CLAIMS. Inflate for real, with a limit, and count what comes out.
  let real = 0;
  for (const part of parts) {
    if (part.local + 30 > buf.length || buf.readUInt32LE(part.local) !== 0x04034b50) return "NOT_A_ZIP";
    const start = part.local + 30 + buf.readUInt16LE(part.local + 26) + buf.readUInt16LE(part.local + 28);
    const data = buf.subarray(start, start + part.compSize);
    if (part.method === 0) {
      real += data.length;
    } else if (part.method === 8) {
      try {
        const out = await inflate(data, { maxOutputLength: Math.min(MAX_UNPACKED_ENTRY, MAX_UNPACKED_TOTAL - real) + 1 });
        real += out.length;
      } catch (e) {
        return (e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? "TOO_BIG" : "NOT_A_ZIP";
      }
    } else {
      return "NOT_A_ZIP";
    }
    if (real > MAX_UNPACKED_TOTAL) return "TOO_BIG";
  }
  return "OK";
}
