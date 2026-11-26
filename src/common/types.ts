export type ResourceType =
  | "ICU_BED"
  | "HDU_BED"
  | "GENERAL_BED"
  | "OXYGEN_BED"
  | "VENTILATOR"
  | "BLOOD"
  | "ANTIVENOM"
  | "DIALYSIS";

export type Status = "AVAILABLE" | "LOW" | "FULL" | "UNKNOWN";

export interface ResourceMeta {
  label: string;
  icon: string;
}

export const RESOURCES: Record<ResourceType, ResourceMeta> = {
  ICU_BED: { label: "ICU Bed", icon: "🛏️" },
  HDU_BED: { label: "HDU Bed", icon: "🏥" },
  GENERAL_BED: { label: "General Bed", icon: "🛌" },
  OXYGEN_BED: { label: "Oxygen Bed", icon: "💨" },
  VENTILATOR: { label: "Ventilator", icon: "🫁" },
  BLOOD: { label: "Blood", icon: "🩸" },
  ANTIVENOM: { label: "Antivenom", icon: "🐍" },
  DIALYSIS: { label: "Dialysis", icon: "💧" },
};

export interface InventoryItem {
  resourceType: ResourceType;
  /** e.g. blood group "O-" */
  subType?: string;
  total: number;
  available: number;
  lastUpdatedAt: string; // ISO
  status: Status; // derived on the server
}

export type FacilityType = "GOVT_HOSPITAL" | "PRIVATE_HOSPITAL" | "MEDICAL_COLLEGE" | "BLOOD_BANK" | "CHC";

export interface Facility {
  id: string;
  name: string;
  type: FacilityType;
  verified: boolean;
  lat: number;
  lng: number;
  address: string;
  phone: string;
  altPhone?: string;
  inventory: InventoryItem[];
}

export interface FacilityResult extends Facility {
  distanceKm: number | null;
}

export const HELPLINES = [
  { label: "Ambulance", number: "108" },
  { label: "Emergency", number: "112" },
  { label: "Poison Helpline", number: "1800116117" },
  { label: "Blood Helpline", number: "104" },
];

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
