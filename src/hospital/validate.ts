import type { FacilityType } from "../common/types.js";

export const FACILITY_TYPES: FacilityType[] = ["GOVT_HOSPITAL", "PRIVATE_HOSPITAL", "MEDICAL_COLLEGE", "BLOOD_BANK", "CHC"];

export const FACILITY_TYPE_LABEL: Record<FacilityType, string> = {
  GOVT_HOSPITAL: "Government Hospital",
  PRIVATE_HOSPITAL: "Private Hospital",
  MEDICAL_COLLEGE: "Medical College Hospital",
  BLOOD_BANK: "Blood Bank",
  CHC: "Community Health Centre",
};

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export interface ProfileInput {
  name: string;
  type: FacilityType;
  registrationNo: string;
  address: string;
  phone: string;
  altPhone: string;
  lat: number;
  lng: number;
}

/** Validates the hospital profile fields shared by registration and profile edit. */
export function parseProfile(b: Record<string, unknown>): ProfileInput | string {
  const name = str(b.name, 120);
  const type = b.type as FacilityType;
  const registrationNo = str(b.registrationNo, 40);
  const address = str(b.address, 200);
  const phone = str(b.phone, 20).replace(/[\s-]/g, "");
  const altPhone = str(b.altPhone, 20).replace(/[\s-]/g, "");
  const lat = Number(b.lat);
  const lng = Number(b.lng);

  if (name.length < 3) return "Enter the hospital name";
  if (!FACILITY_TYPES.includes(type)) return "Choose a facility type";
  if (registrationNo.length < 3) return "Enter the registration number (HFR ID or state registration)";
  if (address.length < 5) return "Enter the address";
  if (!/^\+?\d{8,15}$/.test(phone)) return "Enter a valid emergency phone number";
  if (altPhone && !/^\+?\d{8,15}$/.test(altPhone))
    return "Enter a valid alternative phone number (or leave it empty)";
  if (altPhone && altPhone === phone) return "Alternative number must differ from the emergency number";
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180)
    return "Set the hospital location (use the location button or enter latitude/longitude)";
  return { name, type, registrationNo, address, phone, altPhone, lat, lng };
}
