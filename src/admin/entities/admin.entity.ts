import { Check, Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

export const ADMIN_ROLES = ["SUPER_ADMIN", "ADMIN_STAFF"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

/**
 * The verification team: ONE table, same columns for every admin, only `role` differs.
 * Accounts are disabled (`active` = false), never deleted, so the audit trail keeps pointing at a real person.
 * `id` is internal (PostgreSQL); `crypt_id` is the random public id.
 */
@Entity("admins")
@Check("chk_admins_role", "role IN ('SUPER_ADMIN', 'ADMIN_STAFF')")
@Index("idx_admins_role_active", ["role", "active"])
export class Admin {
  @PrimaryGeneratedColumn({ type: "int" })
  id!: number;

  @Column({ name: "crypt_id", type: "varchar", length: 32, unique: true })
  cryptId!: string;

  @Column({ type: "varchar", length: 120 })
  name!: string;

  @Column({ type: "varchar", length: 190, unique: true })
  email!: string;

  @Column({ name: "password_hash", type: "varchar", length: 255 })
  passwordHash!: string;

  @Column({ type: "varchar", length: 20, default: "ADMIN_STAFF" })
  role!: AdminRole;

  @Column({ type: "boolean", default: true })
  active!: boolean;

  @Column({ name: "last_login_at", type: "timestamptz", precision: 3, nullable: true })
  lastLoginAt!: Date | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz", precision: 3, default: () => "now()" })
  createdAt!: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz", precision: 3, default: () => "now()" })
  updatedAt!: Date;
}
