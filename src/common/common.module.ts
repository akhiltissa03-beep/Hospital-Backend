import { Global, Module } from "@nestjs/common";
import { AuditService } from "./services/audit.service.js";
import { CryptIdService } from "./services/crypt-id.service.js";

/** Shared providers every feature module can inject without importing this module again. */
@Global()
@Module({
  providers: [AuditService, CryptIdService],
  exports: [AuditService, CryptIdService],
})
export class CommonModule {}
