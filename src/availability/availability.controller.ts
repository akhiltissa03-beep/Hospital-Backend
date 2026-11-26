import { Controller, Get, Header, Query } from "@nestjs/common";
import { queryAvailability } from "./availability.service.js";
import { RESOURCES, type ResourceType } from "../common/types.js";

const num = (v: string | undefined) => (v !== undefined && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : undefined);

/** Public, read-only list of verified hospitals with their live counts. No login. */
@Controller("availability")
export class AvailabilityController {
  @Get()
  @Header("Cache-Control", "public, s-maxage=15, stale-while-revalidate=30")
  async list(@Query() p: Record<string, string | undefined>) {
    const type = p.type && p.type in RESOURCES ? (p.type as ResourceType) : undefined;
    const page = await queryAvailability({
      q: p.q,
      type,
      subType: p.subType,
      onlyAvailable: p.available === "1",
      lat: num(p.lat),
      lng: num(p.lng),
      radiusKm: num(p.radius),
      limit: num(p.limit),
      offset: num(p.offset),
    });
    return { generatedAt: new Date().toISOString(), ...page };
  }
}
