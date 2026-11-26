import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { Hospital } from "../../hospital/entities/hospital.entity.js";

/**
 * One row per refresh token handed out. Only a SHA-256 hash is stored, so a copy of the database cannot be used to
 * log in. `family_id` ties together every token from one login: reusing an old token revokes the whole family.
 */
@Entity("refresh_tokens")
@Index("idx_refresh_family", ["familyId"])
@Index("idx_refresh_hospital", ["hospitalId"])
@Index("idx_refresh_expires", ["expiresAt"])
export class RefreshToken {
  @PrimaryGeneratedColumn({ type: "bigint" })
  id!: string;

  @Column({ name: "crypt_id", type: "varchar", length: 32, unique: true })
  cryptId!: string;

  @Column({ name: "hospital_id", type: "varchar", length: 32 })
  hospitalId!: string; // the hospital's crypt_id

  @Column({ name: "family_id", type: "char", length: 32 })
  familyId!: string;

  @Column({ name: "token_hash", type: "char", length: 64, unique: true })
  tokenHash!: string;

  @Column({ name: "expires_at", type: "timestamptz", precision: 3 })
  expiresAt!: Date;

  @Column({ name: "revoked_at", type: "timestamptz", precision: 3, nullable: true })
  revokedAt!: Date | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz", precision: 3, default: () => "now()" })
  createdAt!: Date;

  @ManyToOne(() => Hospital, { onDelete: "CASCADE" })
  @JoinColumn({ name: "hospital_id", referencedColumnName: "cryptId", foreignKeyConstraintName: "fk_refresh_hospital" })
  hospital?: Hospital;
}
