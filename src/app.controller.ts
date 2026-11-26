import { Controller, Get } from "@nestjs/common";

@Controller()
export class AppController {
  /** For uptime checks and for "is the backend running?" from the dashboard or the app. */
  @Get("health")
  health() {
    return { ok: true, service: "lifeline-backend" };
  }
}
