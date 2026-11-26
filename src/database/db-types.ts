/**
 * The small shape every repository codes against: `query()` returns `[rows]` for a SELECT (or INSERT ... RETURNING)
 * and `[{ affectedRows }]` for INSERT / UPDATE / DELETE. Implemented on top of `pg` in database/pool.ts.
 * SQL uses `?` placeholders; they are numbered ($1, $2 ...) for PostgreSQL by the pool.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface RowDataPacket {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [column: string]: any;
}

export interface ResultSetHeader {
  affectedRows: number;
}

export interface Queryable {
  query<T = RowDataPacket[] | ResultSetHeader>(sql: string, params?: readonly unknown[]): Promise<[T, undefined]>;
}

export interface PoolConnection extends Queryable {
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  release(): void;
}

export interface Pool extends Queryable {
  getConnection(): Promise<PoolConnection>;
  end(): Promise<void>;
}
