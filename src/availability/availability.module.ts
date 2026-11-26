import { Module } from "@nestjs/common";
import { AvailabilityController } from "./availability.controller.js";

@Module({ controllers: [AvailabilityController] })
export class AvailabilityModule {}
