import { Module, ValidationPipe } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_PIPE } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { AdminModule } from "./admin/admin.module.js";
import { AppController } from "./app.controller.js";
import { AvailabilityModule } from "./availability/availability.module.js";
import { ApiExceptionFilter } from "./common/filters/api-exception.filter.js";
import { CommonModule } from "./common/common.module.js";
import { RATE_LIMIT_WINDOW_MS, rateLimitGlobal } from "./common/utils/rate-limit.js";
import { HospitalModule } from "./hospital/hospital.module.js";
import { DoctorsModule } from "./doctors/doctors.module.js";
import { EmployeesModule } from "./employees/employees.module.js";
import { PatientsModule } from "./patients/patients.module.js";

@Module({
  imports: [
    // Rate limit for every route: 120 requests per minute per IP. Login, register, refresh and admin login
    // have a stricter limit set on the route itself (10 per minute). Behind a proxy set TRUST_PROXY (see main.ts).
    ThrottlerModule.forRoot([{ name: "default", ttl: RATE_LIMIT_WINDOW_MS, limit: rateLimitGlobal() }]),
    CommonModule,
    AvailabilityModule,
    HospitalModule,
    DoctorsModule,
    EmployeesModule,
    PatientsModule,
    AdminModule,
  ],
  controllers: [AppController],
  providers: [
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    {
      // Checks every request body that is typed with a DTO class. Unknown fields are rejected, not ignored.
      provide: APP_PIPE,
      useValue: new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, stopAtFirstError: true }),
    },
  ],
})
export class AppModule {}
