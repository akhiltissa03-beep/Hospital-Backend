import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { Hospital } from "../../hospital/entities/hospital.entity.js";

/** Doctors and other employees (nurses, technicians ...) of a hospital, told apart by `kind`. */
@Entity("doctors")
@Index("idx_doctors_hospital", ["hospitalId", "active", "name"])
export class Doctor {
  @PrimaryGeneratedColumn({ type: "int" })
  id!: number;

  @Column({ name: "crypt_id", type: "varchar", length: 32, unique: true })
  cryptId!: string;

  @Column({ name: "hospital_id", type: "varchar", length: 32 })
  hospitalId!: string; // the hospital's crypt_id

  @Column({ type: "varchar", length: 10, default: "DOCTOR" })
  kind!: "DOCTOR" | "EMPLOYEE";

  @Column({ type: "varchar", length: 100 })
  name!: string;

  @Column({ type: "varchar", length: 60, default: "" })
  specialty!: string;

  @Column({ type: "varchar", length: 80, default: "" })
  qualification!: string;

  @Column({ type: "varchar", length: 20, default: "" })
  phone!: string;

  @Column({ type: "boolean", default: true })
  active!: boolean;

  @CreateDateColumn({ name: "created_at", type: "timestamptz", precision: 3, default: () => "now()" })
  createdAt!: Date;

  @ManyToOne(() => Hospital, { onDelete: "CASCADE" })
  @JoinColumn({ name: "hospital_id", referencedColumnName: "cryptId", foreignKeyConstraintName: "fk_doctors_hospital" })
  hospital?: Hospital;
}
