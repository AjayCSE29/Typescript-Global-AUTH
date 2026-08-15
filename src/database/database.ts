import { randomUUID } from "node:crypto";
import BetterSqlite3 from "better-sqlite3";
import { Pool, type PoolClient, type QueryResult } from "pg";
import { settings } from "../core/config.js";

export type QueryParam = string | number | boolean | Date | null;
export type DatabaseKind = "postgres" | "sqlite";

export interface RunResult {
  rowCount: number;
  lastInsertId?: number;
}

export interface DatabaseOptions {
  url?: string;
  sqliteFilename?: string;
  tablePrefix?: string;
  pool?: Pool;
}

const postgresSchema = (prefix: string) => `
CREATE TABLE IF NOT EXISTS ${prefix}users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(255) NOT NULL UNIQUE,
  email VARCHAR(320) NOT NULL UNIQUE,
  hashed_password TEXT NOT NULL,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ip_address VARCHAR(45)
);
CREATE TABLE IF NOT EXISTS ${prefix}email_verifications (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES ${prefix}users(id) ON DELETE CASCADE,
  otp_hash VARCHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS ${prefix}uq_email_verifications_active_user
  ON ${prefix}email_verifications (user_id) WHERE used_at IS NULL;
CREATE TABLE IF NOT EXISTS ${prefix}login_verifications (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES ${prefix}users(id) ON DELETE CASCADE,
  challenge_id VARCHAR(255) NOT NULL UNIQUE,
  otp_hash VARCHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS ${prefix}uq_login_verifications_active_user
  ON ${prefix}login_verifications (user_id) WHERE used_at IS NULL;
`;

const sqliteSchema = (prefix: string) => `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS ${prefix}users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  hashed_password TEXT NOT NULL,
  email_verified INTEGER NOT NULL DEFAULT 0,
  ip_address TEXT
);
CREATE TABLE IF NOT EXISTS ${prefix}email_verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES ${prefix}users(id) ON DELETE CASCADE,
  otp_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS ${prefix}uq_email_verifications_active_user
  ON ${prefix}email_verifications (user_id) WHERE used_at IS NULL;
CREATE TABLE IF NOT EXISTS ${prefix}login_verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES ${prefix}users(id) ON DELETE CASCADE,
  challenge_id TEXT NOT NULL UNIQUE,
  otp_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS ${prefix}uq_login_verifications_active_user
  ON ${prefix}login_verifications (user_id) WHERE used_at IS NULL;
`;

const toSqliteValue = (value: QueryParam): string | number | null => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
};

const parseDate = (value: string | Date | null): Date | null => {
  if (value === null) return null;
  return value instanceof Date ? value : new Date(value);
};

export class Database {
  readonly kind: DatabaseKind;
  readonly tablePrefix: string;
  private readonly sqlite?: BetterSqlite3.Database;
  private readonly pool?: Pool;

  constructor(options: DatabaseOptions = {}) {
    this.tablePrefix = options.tablePrefix ?? settings.TABLE_PREFIX;
    const url = options.url ?? settings.DATABASE_URL;
    if (options.pool !== undefined) {
      this.kind = "postgres";
      this.pool = options.pool;
    } else if (url.startsWith("postgres")) {
      this.kind = "postgres";
      this.pool = new Pool({ connectionString: url });
    } else {
      this.kind = "sqlite";
      const filename = options.sqliteFilename ?? (url.startsWith("sqlite://") ? url.slice("sqlite://".length) : ":memory:");
      this.sqlite = new BetterSqlite3(filename || ":memory:");
      this.sqlite.pragma("foreign_keys = ON");
    }
  }

  static fromPool(pool: Pool, options: { tablePrefix?: string } = {}): Database {
    return options.tablePrefix === undefined
      ? new Database({ pool })
      : new Database({ pool, tablePrefix: options.tablePrefix });
  }

  async initialize(): Promise<void> {
    if (this.kind === "postgres") {
      await this.pool!.query(postgresSchema(this.tablePrefix));
    } else {
      this.sqlite!.exec(sqliteSchema(this.tablePrefix));
    }
  }

  async query<T extends Record<string, unknown>>(sql: string, params: QueryParam[] = []): Promise<T[]> {
    if (this.kind === "postgres") {
      const result: QueryResult<T> = await this.pool!.query(sql, params);
      return result.rows;
    }
    const statement = this.sqlite!.prepare(sql);
    return statement.all(...params.map(toSqliteValue)) as T[];
  }

  async one<T extends Record<string, unknown>>(sql: string, params: QueryParam[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async run(sql: string, params: QueryParam[] = []): Promise<RunResult> {
    if (this.kind === "postgres") {
      const result = await this.pool!.query(sql, params);
      return { rowCount: result.rowCount ?? 0 };
    }
    const result = this.sqlite!.prepare(sql).run(...params.map(toSqliteValue));
    return { rowCount: result.changes, lastInsertId: Number(result.lastInsertRowid) };
  }

  async withTransaction<T>(callback: (client: Database) => Promise<T>): Promise<T> {
    if (this.kind === "sqlite") {
      const transaction = this.sqlite!.transaction(() => undefined);
      transaction();
      return callback(this);
    }

    const client: PoolClient = await this.pool!.connect();
    const transactional = new TransactionDatabase(client);
    try {
      await client.query("BEGIN");
      const result = await callback(transactional);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    if (this.kind === "postgres") await this.pool!.end();
    else this.sqlite!.close();
  }
}

class TransactionDatabase extends Database {
  constructor(private readonly client: PoolClient) {
    super({ url: `postgres://${randomUUID()}` });
  }

  override async query<T extends Record<string, unknown>>(sql: string, params: QueryParam[] = []): Promise<T[]> {
    const result: QueryResult<T> = await this.client.query(sql, params);
    return result.rows;
  }

  override async run(sql: string, params: QueryParam[] = []): Promise<RunResult> {
    const result = await this.client.query(sql, params);
    return { rowCount: result.rowCount ?? 0 };
  }
}

export { parseDate };
