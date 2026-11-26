import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * Who did what, and when, for the actions that matter. It never stores passwords, tokens or patient details, only
 * references. No foreign keys on purpose: the trail must survive when a hospital is deleted.
 */
@Entity("audit_log")
@Index("idx_audit_actor", ["actorType", "actorRef", "createdAt"])
@Index("idx_audit_action", ["action", "createdAt"])
export class AuditLog {
  @PrimaryGeneratedColumn({ type: "bigint" })
  id!: string;

  @Column({ name: "crypt_id", type: "varchar", length: 32, unique: true })
  cryptId!: string;

  @Column({ name: "actor_type", type: "varchar", length: 10 })
  actorType!: string;

  @Column({ name: "actor_ref", type: "varchar", length: 48, default: "" })
  actorRef!: string;

  @Column({ type: "varchar", length: 40 })
  action!: string;

  @Column({ name: "target_ref", type: "varchar", length: 64, default: "" })
  targetRef!: string;

  @Column({ type: "varchar", length: 45, default: "" })
  ip!: string;

  @Column({ type: "varchar", length: 255, default: "" })
  detail!: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz", precision: 3, default: () => "now()" })
  createdAt!: Date;
}
