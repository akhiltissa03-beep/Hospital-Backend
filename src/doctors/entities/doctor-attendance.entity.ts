import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { Doctor } from "./doctor.entity.js";

/** Daily coming and going of a doctor or employee. `day` is the calendar day in India (IST). */
@Entity("doctor_attendance")
@Index("uq_attendance_doctor_day", ["doctorId", "day"], { unique: true })
@Index("idx_attendance_day", ["day"])
export class DoctorAttendance {
  @PrimaryGeneratedColumn({ type: "int" })
  id!: number;

  @Column({ name: "crypt_id", type: "varchar", length: 32, unique: true })
  cryptId!: string;

  @Column({ name: "doctor_id", type: "varchar", length: 32 })
  doctorId!: string; // the doctor's crypt_id

  @Column({ type: "date" })
  day!: string;

  @Column({ name: "check_in", type: "timestamptz", precision: 3, nullable: true })
  checkIn!: Date | null;

  @Column({ name: "check_out", type: "timestamptz", precision: 3, nullable: true })
  checkOut!: Date | null;

  @ManyToOne(() => Doctor, { onDelete: "CASCADE" })
  @JoinColumn({ name: "doctor_id", referencedColumnName: "cryptId", foreignKeyConstraintName: "fk_attendance_doctor" })
  doctor?: Doctor;
}
