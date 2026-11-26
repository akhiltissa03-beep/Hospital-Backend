import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import type { ResourceType } from "../../common/types.js";
import { Hospital } from "../../hospital/entities/hospital.entity.js";

/**
 * Patients of each hospital. Name, phone and address are saved encrypted (see common/utils/crypt.ts); the rest are
 * plain so beds and blood can be counted. `seq` is the hospital's own running number (P000001, P000002 ...).
 */
@Entity("patients")
@Index("uq_patients_hospital_seq", ["hospitalId", "seq"], { unique: true })
@Index("idx_patients_hospital_created", ["hospitalId", "createdAt"])
export class Patient {
  @PrimaryGeneratedColumn({ type: "bigint" })
  id!: string;

  @Column({ name: "crypt_id", type: "varchar", length: 32, unique: true })
  cryptId!: string;

  @Column({ name: "hospital_id", type: "varchar", length: 32 })
  hospitalId!: string; // the hospital's crypt_id

  @Column({ type: "int" })
  seq!: number;

  @Column({ name: "name_enc", type: "varchar", length: 800 })
  nameEnc!: string;

  @Column({ name: "phone_enc", type: "varchar", length: 160, default: "" })
  phoneEnc!: string;

  @Column({ name: "address_enc", type: "varchar", length: 1400, default: "" })
  addressEnc!: string;

  @Column({ type: "smallint" })
  age!: number;

  @Column({ type: "varchar", length: 8 })
  gender!: string;

  @Column({ name: "visit_type", type: "varchar", length: 10, default: "OPD" })
  visitType!: string;

  @Column({ name: "resource_type", type: "varchar", length: 20, nullable: true })
  resourceType!: ResourceType | null;

  @Column({ name: "sub_type", type: "varchar", length: 10, default: "" })
  subType!: string;

  @Column({ type: "int", default: 0 })
  quantity!: number;

  @Column({ type: "varchar", length: 10, default: "" })
  status!: string;

  @Column({ name: "released_at", type: "timestamptz", precision: 3, nullable: true })
  releasedAt!: Date | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz", precision: 3, default: () => "now()" })
  createdAt!: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz", precision: 3, default: () => "now()" })
  updatedAt!: Date;

  @ManyToOne(() => Hospital, { onDelete: "CASCADE" })
  @JoinColumn({ name: "hospital_id", referencedColumnName: "cryptId", foreignKeyConstraintName: "fk_patients_hospital" })
  hospital?: Hospital;
}
