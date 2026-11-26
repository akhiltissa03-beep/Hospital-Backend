/**
 * Checks the environment once at start-up and stops the server with a clear message if something unsafe or
 * missing would otherwise only show up later (a patient saved with no key, a login token signed with a guessable secret).
 * Development is forgiving (warnings), production is strict (errors).
 */
export function validateEnv(env: NodeJS.ProcessEnv = process.env): void {
  const prod = env.NODE_ENV === "production";
  const errors: string[] = [];
  const warnings: string[] = [];
  const problem = (msg: string) => (prod ? errors : warnings).push(msg);

  const secret = env.JWT_SECRET?.trim() ?? "";
  if (secret.length < 32) problem("JWT_SECRET must be at least 32 random characters.");

  const key = env.PATIENT_DATA_KEY?.trim();
  if (!key) problem("PATIENT_DATA_KEY is not set: patient records cannot be saved or read.");
  else if (Buffer.from(key, "base64").length !== 32) errors.push("PATIENT_DATA_KEY must be 32 random bytes in base64.");

  if (!env.DATABASE_URL?.trim() && !env.DB_PASSWORD) problem("Set DATABASE_URL (or DB_HOST / DB_USER / DB_PASSWORD): there is no database to connect to.");
  if (!(env.CORS_ORIGINS ?? "").trim()) problem("CORS_ORIGINS is empty: any website could call this API from a browser.");

  const adminPw = env.ADMIN_PASSWORD;
  if (env.ADMIN_EMAIL && (!adminPw || adminPw.length < 12)) problem("ADMIN_PASSWORD should be at least 12 characters.");

  for (const w of warnings) console.warn(`[LifeLine config] WARNING: ${w}`);
  if (errors.length) {
    throw new Error(`Unsafe or missing configuration:\n - ${errors.join("\n - ")}`);
  }
}
