import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import type { ResourceType } from "../../common/types.js";
import { Hospital } from "./hospital.entity.js";

/** One kind of stock (beds, blood group, ventilators ...) a hospital holds. sub_type is the blood group, '' otherwise. One row per (hospital, type, sub_type). */
@Entity("inventory")
@Check("chk_inventory_counts", "total >= 0 AND available >= 0 AND available <= total")
@Index("uq_inventory_key", ["hospitalId", "resourceType", "subType"], { unique: true })
@Index("idx_inventory_type", ["resourceType", "subType", "hospitalId"])
export class InventoryItem {
  @PrimaryGeneratedColumn({ type: "int" })
  id!: number;

  @Column({ name: "crypt_id", type: "varchar", length: 32, unique: true })
  cryptId!: string;

  @Column({ name: "hospital_id", type: "varchar", length: 32 })
  hospitalId!: string; // the hospital's crypt_id

  @Column({ name: "resource_type", type: "varchar", length: 20 })
  resourceType!: ResourceType;

  @Column({ name: "sub_type", type: "varchar", length: 10, default: "" })
  subType!: string;

  @Column({ type: "int" })
  total!: number;

  @Column({ type: "int" })
  available!: number;

  @Column({ name: "last_updated_at", type: "timestamptz", precision: 3 })
  lastUpdatedAt!: Date;

  @ManyToOne(() => Hospital, { onDelete: "CASCADE" })
  @JoinColumn({ name: "hospital_id", referencedColumnName: "cryptId", foreignKeyConstraintName: "fk_inventory_hospital" })
  hospital?: Hospital;
}
