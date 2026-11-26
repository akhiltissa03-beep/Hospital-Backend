import "dotenv/config"; // must stay first: the other files read process.env when they load
import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import helmet from "helmet";
import { AppModule } from "./app.module.js";
import { validateEnv } from "./config/env.validation.js";
import { getPool } from "./database/pool.js";

async function bootstrap() {
  validateEnv(); // stops here with a clear message if production settings are unsafe

  // JSON only: forms and other body types are not accepted by any route (files go through the upload route's own parser)
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  app.useBodyParser("json", { limit: "100kb" });
  const log = new Logger("Bootstrap");
  app.setGlobalPrefix("api");
  app.disable("x-powered-by");

  // Security headers (HSTS, no sniffing, no framing, referrer policy ...). The API only returns JSON and files.
  app.use(helmet());

  // Logged-in answers (hospital data, tokens, patient records) must never be kept by a browser or a proxy cache.
  // Only the public list (/api/availability) is cacheable; it sets its own header.
  app.use((req: { path: string }, res: { setHeader(name: string, value: string): void }, next: () => void) => {
    if (/^\/api\/(hospital|admin)(\/|$)/.test(req.path)) res.setHeader("Cache-Control", "no-store");
    next();
  });

  // Behind nginx / a load balancer, set TRUST_PROXY=1 (number of proxies) so the rate limit sees the real client IP.
  if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);

  // Requests carry a Bearer token in the Authorization header, which a foreign website cannot add, so CSRF does not
  // apply to them. The only cookie is the refresh cookie (see auth/cookie.ts), guarded by SameSite=Strict and the
  // X-Auth-Mode header, which a foreign website cannot send without passing this CORS check.
  // CORS_ORIGINS = comma separated addresses of the dashboard. Empty = any address (development only: validateEnv refuses it in production).
  const origins = (process.env.CORS_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  // credentials: true lets the dashboard send its httpOnly refresh cookie to /api/hospital/refresh and /logout.
  app.enableCors({ origin: origins.length ? origins : true, credentials: true, exposedHeaders: ["Content-Disposition"], maxAge: 600 });

  // Create / update the PostgreSQL tables now. If the database is not up yet the server still starts and retries on the first request.
  try {
    await getPool();
  } catch (e) {
    log.warn(`The database is not reachable yet, will retry on the first request: ${(e as { code?: string }).code ?? "error"}`);
  }

  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port, "0.0.0.0");
  log.log(`API ready on http://localhost:${port}/api`);
}

await bootstrap();
