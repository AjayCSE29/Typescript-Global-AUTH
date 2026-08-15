import { Database, parseDate, type QueryParam } from "./database.js";
import type { EmailVerification, LoginChallengeWithUser, LoginVerification, User } from "./models.js";

const placeholder = (db: Database, index: number): string => db.kind === "postgres" ? `$${index}` : "?";

const mapUser = (row: Record<string, unknown>): User => ({
  id: Number(row.id),
  username: String(row.username),
  email: String(row.email),
  hashed_password: String(row.hashed_password),
  email_verified: Boolean(row.email_verified),
  ip_address: row.ip_address === null || row.ip_address === undefined ? null : String(row.ip_address),
});

const mapEmailVerification = (row: Record<string, unknown>): EmailVerification => ({
  id: Number(row.id),
  user_id: Number(row.user_id),
  otp_hash: String(row.otp_hash),
  expires_at: parseDate(row.expires_at as string | Date)!,
  attempts: Number(row.attempts),
  used_at: parseDate(row.used_at as string | Date | null),
  created_at: parseDate(row.created_at as string | Date)!,
});

const mapLoginVerification = (row: Record<string, unknown>): LoginVerification => ({
  id: Number(row.id),
  user_id: Number(row.user_id),
  challenge_id: String(row.challenge_id),
  otp_hash: String(row.otp_hash),
  expires_at: parseDate(row.expires_at as string | Date)!,
  attempts: Number(row.attempts),
  used_at: parseDate(row.used_at as string | Date | null),
  created_at: parseDate(row.created_at as string | Date)!,
});

export class AuthRepository {
  private readonly users: string;
  private readonly emailVerifications: string;
  private readonly loginVerifications: string;

  constructor(private readonly db: Database) {
    this.users = `${db.tablePrefix}users`;
    this.emailVerifications = `${db.tablePrefix}email_verifications`;
    this.loginVerifications = `${db.tablePrefix}login_verifications`;
  }

  async findUserByEmail(email: string): Promise<User | null> {
    const p = placeholder(this.db, 1);
    const row = await this.db.one<Record<string, unknown>>(`SELECT * FROM ${this.users} WHERE email = ${p} LIMIT 1`, [email]);
    return row ? mapUser(row) : null;
  }

  async findUserByUsername(username: string): Promise<User | null> {
    const p = placeholder(this.db, 1);
    const row = await this.db.one<Record<string, unknown>>(`SELECT * FROM ${this.users} WHERE username = ${p} LIMIT 1`, [username]);
    return row ? mapUser(row) : null;
  }

  async findUserById(id: number): Promise<User | null> {
    const p = placeholder(this.db, 1);
    const row = await this.db.one<Record<string, unknown>>(`SELECT * FROM ${this.users} WHERE id = ${p} LIMIT 1`, [id]);
    return row ? mapUser(row) : null;
  }

  async createUser(input: Omit<User, "id" | "email_verified">): Promise<User> {
    if (this.db.kind === "postgres") {
      const row = await this.db.one<Record<string, unknown>>(
        `INSERT INTO ${this.users} (username, email, hashed_password, email_verified, ip_address) VALUES ($1, $2, $3, FALSE, $4) RETURNING *`,
        [input.username, input.email, input.hashed_password, input.ip_address],
      );
      if (!row) throw new Error("Failed to create user");
      return mapUser(row);
    }
    const result = await this.db.run(
      `INSERT INTO ${this.users} (username, email, hashed_password, email_verified, ip_address) VALUES (?, ?, ?, 0, ?)`,
      [input.username, input.email, input.hashed_password, input.ip_address],
    );
    const created = await this.findUserById(result.lastInsertId!);
    if (!created) throw new Error("Failed to create user");
    return created;
  }

  async updateUser(user: User): Promise<void> {
    const params: QueryParam[] = [user.email_verified, user.ip_address, user.id];
    const p1 = placeholder(this.db, 1);
    const p2 = placeholder(this.db, 2);
    const p3 = placeholder(this.db, 3);
    await this.db.run(`UPDATE ${this.users} SET email_verified = ${p1}, ip_address = ${p2} WHERE id = ${p3}`, params);
  }

  async invalidateEmailVerifications(userId: number, now: Date): Promise<void> {
    const p1 = placeholder(this.db, 1);
    const p2 = placeholder(this.db, 2);
    await this.db.run(`UPDATE ${this.emailVerifications} SET used_at = ${p1} WHERE user_id = ${p2} AND used_at IS NULL`, [now, userId]);
  }

  async createEmailVerification(userId: number, otpHash: string, expiresAt: Date, createdAt: Date): Promise<EmailVerification> {
    if (this.db.kind === "postgres") {
      const row = await this.db.one<Record<string, unknown>>(
        `INSERT INTO ${this.emailVerifications} (user_id, otp_hash, expires_at, attempts, created_at) VALUES ($1, $2, $3, 0, $4) RETURNING *`,
        [userId, otpHash, expiresAt, createdAt],
      );
      if (!row) throw new Error("Failed to create email verification");
      return mapEmailVerification(row);
    }
    const result = await this.db.run(
      `INSERT INTO ${this.emailVerifications} (user_id, otp_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, 0, ?)`,
      [userId, otpHash, expiresAt, createdAt],
    );
    const row = await this.db.one<Record<string, unknown>>(`SELECT * FROM ${this.emailVerifications} WHERE id = ?`, [result.lastInsertId!]);
    if (!row) throw new Error("Failed to create email verification");
    return mapEmailVerification(row);
  }

  async getActiveEmailVerification(userId: number): Promise<EmailVerification | null> {
    const p = placeholder(this.db, 1);
    const row = await this.db.one<Record<string, unknown>>(
      `SELECT * FROM ${this.emailVerifications} WHERE user_id = ${p} AND used_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      [userId],
    );
    return row ? mapEmailVerification(row) : null;
  }

  async getLastEmailVerification(userId: number): Promise<EmailVerification | null> {
    const p = placeholder(this.db, 1);
    const row = await this.db.one<Record<string, unknown>>(
      `SELECT * FROM ${this.emailVerifications} WHERE user_id = ${p} ORDER BY created_at DESC LIMIT 1`,
      [userId],
    );
    return row ? mapEmailVerification(row) : null;
  }

  async incrementEmailAttempts(record: EmailVerification): Promise<void> {
    record.attempts += 1;
    const p1 = placeholder(this.db, 1);
    const p2 = placeholder(this.db, 2);
    await this.db.run(`UPDATE ${this.emailVerifications} SET attempts = ${p1} WHERE id = ${p2}`, [record.attempts, record.id]);
  }

  async useEmailVerifications(userId: number, now: Date): Promise<void> {
    await this.invalidateEmailVerifications(userId, now);
  }

  async invalidateLoginChallenges(userId: number, now: Date): Promise<void> {
    const p1 = placeholder(this.db, 1);
    const p2 = placeholder(this.db, 2);
    await this.db.run(`UPDATE ${this.loginVerifications} SET used_at = ${p1} WHERE user_id = ${p2} AND used_at IS NULL`, [now, userId]);
  }

  async createLoginVerification(userId: number, challengeId: string, otpHash: string, expiresAt: Date, createdAt: Date): Promise<LoginVerification> {
    if (this.db.kind === "postgres") {
      const row = await this.db.one<Record<string, unknown>>(
        `INSERT INTO ${this.loginVerifications} (user_id, challenge_id, otp_hash, expires_at, attempts, created_at) VALUES ($1, $2, $3, $4, 0, $5) RETURNING *`,
        [userId, challengeId, otpHash, expiresAt, createdAt],
      );
      if (!row) throw new Error("Failed to create login verification");
      return mapLoginVerification(row);
    }
    const result = await this.db.run(
      `INSERT INTO ${this.loginVerifications} (user_id, challenge_id, otp_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, ?, 0, ?)`,
      [userId, challengeId, otpHash, expiresAt, createdAt],
    );
    const row = await this.db.one<Record<string, unknown>>(`SELECT * FROM ${this.loginVerifications} WHERE id = ?`, [result.lastInsertId!]);
    if (!row) throw new Error("Failed to create login verification");
    return mapLoginVerification(row);
  }

  async getLoginChallenge(challengeId: string): Promise<LoginChallengeWithUser | null> {
    const p = placeholder(this.db, 1);
    const row = await this.db.one<Record<string, unknown>>(
      `SELECT lv.*, u.username, u.email, u.hashed_password, u.email_verified, u.ip_address FROM ${this.loginVerifications} lv JOIN ${this.users} u ON u.id = lv.user_id WHERE lv.challenge_id = ${p} LIMIT 1`,
      [challengeId],
    );
    if (!row) return null;
    return {
      ...mapLoginVerification(row),
      user: mapUser(row),
    };
  }

  async updateLoginVerification(record: LoginVerification): Promise<void> {
    const values: QueryParam[] = [record.otp_hash, record.expires_at, record.attempts, record.used_at, record.id];
    const ps = values.map((_, index) => placeholder(this.db, index + 1));
    await this.db.run(
      `UPDATE ${this.loginVerifications} SET otp_hash = ${ps[0]}, expires_at = ${ps[1]}, attempts = ${ps[2]}, used_at = ${ps[3]} WHERE id = ${ps[4]}`,
      values,
    );
  }
}
