import { Check, Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type { FacilityType } from "../../common/types.js";

export type ReviewStatus = "PENDING" | "VERIFIED" | "REJECTED";

/**
 * A registered hospital: registration and login details only. `id` is an AUTO_INCREMENT number used inside PostgreSQL
 * (foreign keys, joins). `crypt_id` is the random public id that leaves the database (tokens, API, links).
 * Stock, doctors and patients live in their own tables and point at hospitals.id.
 */
@Entity("hospitals")
@Index("idx_hospitals_name", ["name", "id"])
@Index("idx_hospitals_status_created", ["status", "createdAt"])
@Index("idx_hospitals_status_name", ["status", "name", "id"]) // the public list: verified hospitals by name
@Index("idx_hospitals_geo", ["lat", "lng"])
@Index("ft_hospitals_name", { synchronize: false }) // trigram search indexes, created by migration 0002 (TypeORM must not drop them)
@Index("ft_hospitals_address", { synchronize: false })
@Check("chk_hospitals_status", "status IN ('PENDING', 'VERIFIED', 'REJECTED')")
@Check("chk_hospitals_geo", "lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180")
export class Hospital {
  @PrimaryGeneratedColumn({ type: "int" })
  id!: number;

  @Column({ name: "crypt_id", type: "varchar", length: 32, unique: true })
  cryptId!: string;

  @Column({ type: "varchar", length: 120 })
  name!: string;

  @Column({ type: "varchar", length: 20 })
  type!: FacilityType;

  @Column({ name: "registration_no", type: "varchar", length: 40 })
  registrationNo!: string;

  @Column({ type: "varchar", length: 200 })
  address!: string;

  @Column({ type: "varchar", length: 20 })
  phone!: string;

  @Column({ name: "alt_phone", type: "varchar", length: 20, default: "" })
  altPhone!: string;

  @Column({ type: "double precision" })
  lat!: number;

  @Column({ type: "double precision" })
  lng!: number;

  @Column({ type: "varchar", length: 190, unique: true })
  email!: string;

  @Column({ name: "password_hash", type: "varchar", length: 255 })
  passwordHash!: string;

  @Column({ type: "varchar", length: 10, default: "PENDING" })
  status!: ReviewStatus;

  @Column({ name: "status_note", type: "varchar", length: 255, default: "" })
  statusNote!: string;

  @Column({ name: "verified_at", type: "timestamptz", precision: 3, nullable: true })
  verifiedAt!: Date | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz", precision: 3, default: () => "now()" })
  createdAt!: Date;
}
