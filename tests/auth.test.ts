import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { createApp, authPlugin } from "../src/app.js";
import { hashOtp, verifyOtpHash, generateOtp, hashPassword, decodeAccessToken } from "../src/core/security.js";
import { Database } from "../src/database/database.js";
import { AuthRepository } from "../src/database/repository.js";
import type { User } from "../src/database/models.js";
import { settings } from "../src/core/config.js";

interface SentEmail { email: string; otp: string; kind: "verification" | "login" }

const bodyOf = <T>(response: { body: string }): T => JSON.parse(response.body) as T;

let database: Database;
let app: FastifyInstance;
let sentEmails: SentEmail[];

const register = (email = "user@example.com", username = "user", ip = "10.0.0.5") => app.inject({
  method: "POST",
  url: "/register",
  remoteAddress: ip,
  payload: { username, email, password: "password123" },
});

const latestOtp = (email: string, kind?: SentEmail["kind"]): string => {
  const emailRecord = [...sentEmails].reverse().find((item) => item.email === email && (!kind || item.kind === kind));
  if (!emailRecord) throw new Error("No OTP was sent");
  return emailRecord.otp;
};

const verifyEmail = (email = "user@example.com") => app.inject({
  method: "POST",
  url: "/verify-email",
  payload: { email, otp: latestOtp(email, "verification") },
});

const login = (email = "user@example.com", password = "password123", ip = "10.0.0.5") => app.inject({
  method: "POST",
  url: "/login",
  remoteAddress: ip,
  payload: new URLSearchParams({ username: email, password }).toString(),
  headers: { "content-type": "application/x-www-form-urlencoded" },
});

beforeEach(async () => {
  database = new Database({ url: "sqlite://", sqliteFilename: ":memory:" });
  sentEmails = [];
  app = await createApp(database, {
    sendVerificationOtp: async (email, otp) => { sentEmails.push({ email, otp, kind: "verification" }); },
    sendLoginOtp: async (email, otp) => { sentEmails.push({ email, otp, kind: "login" }); },
  });
});

afterEach(async () => {
  await app.close();
  await database.close();
});

describe("security primitives", () => {
  it("generates fixed-length numeric, non-plaintext OTP hashes", () => {
    const first = generateOtp();
    const second = generateOtp();
    expect(first).toMatch(/^\d{6}$/);
    expect(second).toMatch(/^\d{6}$/);
    expect(hashOtp(first)).not.toBe(first);
    expect(verifyOtpHash(first, hashOtp(first))).toBe(true);
    expect(verifyOtpHash("000000", hashOtp(first))).toBe(false);
  });
});

describe("registration and email verification", () => {
  it("registers, sends a hashed verification OTP, and never exposes the IP", async () => {
    const response = await register();
    expect(response.statusCode).toBe(200);
    const user = bodyOf<Record<string, unknown>>(response);
    expect(user).toMatchObject({ username: "user", email: "user@example.com", email_verified: false });
    expect(user).not.toHaveProperty("ip_address");
    expect(sentEmails).toHaveLength(1);
    const repo = new AuthRepository(database);
    const stored = await repo.getLastEmailVerification(1);
    expect(stored?.otp_hash).not.toBe(latestOtp("user@example.com", "verification"));
  });

  it("rejects duplicate email and username", async () => {
    expect((await register()).statusCode).toBe(200);
    expect((await register("user2@example.com", "user2")).statusCode).toBe(200);
    expect((await register("user@example.com", "user3")).statusCode).toBe(400);
    expect((await register("user3@example.com", "user2")).statusCode).toBe(400);
  });

  it("verifies the correct OTP and rejects reuse or invalid codes", async () => {
    await register();
    expect((await verifyEmail()).statusCode).toBe(200);
    expect((await verifyEmail()).statusCode).toBe(400);
    const response = await app.inject({ method: "POST", url: "/verify-email", payload: { email: "user@example.com", otp: "000000" } });
    expect(response.statusCode).toBe(400);
  });

  it("enforces resend cooldown", async () => {
    await register();
    const response = await app.inject({ method: "POST", url: "/resend-verification", payload: { email: "user@example.com" } });
    expect(response.statusCode).toBe(429);
  });

  it("does not allow unverified users to log in", async () => {
    await register();
    const response = await login();
    expect(response.statusCode).toBe(403);
  });
});

describe("login two-factor authentication", () => {
  it("does not issue a JWT until the login OTP is verified", async () => {
    await register();
    await verifyEmail();
    const loginResponse = await login();
    expect(loginResponse.statusCode).toBe(200);
    expect(bodyOf<Record<string, unknown>>(loginResponse)).not.toHaveProperty("access_token");
    const challenge = bodyOf<{ challenge_id: string }>(loginResponse);
    const verifyResponse = await app.inject({
      method: "POST", url: "/verify-login", payload: { challenge_id: challenge.challenge_id, otp: latestOtp("user@example.com", "login") },
      remoteAddress: "203.0.113.9",
    });
    expect(verifyResponse.statusCode).toBe(200);
    expect(bodyOf<Record<string, unknown>>(verifyResponse)).toMatchObject({ token_type: "bearer" });
    expect(bodyOf<Record<string, unknown>>(verifyResponse).access_token).toEqual(expect.any(String));
  });

  it("rejects an incorrect password without sending a login OTP", async () => {
    await register();
    await verifyEmail();
    const before = sentEmails.length;
    expect((await login("user@example.com", "wrong-password")).statusCode).toBe(401);
    expect(sentEmails.length).toBe(before);
  });

  it("rejects an incorrect login OTP and invalidates a challenge after the attempt limit", async () => {
    await register();
    await verifyEmail();
    const loginResponse = await login();
    const challenge = bodyOf<{ challenge_id: string }>(loginResponse);
    for (let index = 0; index < settings.OTP_MAX_ATTEMPTS; index += 1) {
      const response = await app.inject({ method: "POST", url: "/verify-login", payload: { challenge_id: challenge.challenge_id, otp: "000000" } });
      expect(response.statusCode).toBe(400);
    }
    const response = await app.inject({ method: "POST", url: "/verify-login", payload: { challenge_id: challenge.challenge_id, otp: latestOtp("user@example.com", "login") } });
    expect(response.statusCode).toBe(400);
    expect(bodyOf<{ detail: string }>(response).detail).toContain("already used");
  });

  it("updates the stored IP only after successful login OTP verification", async () => {
    await register("user@example.com", "user", "10.0.0.5");
    await verifyEmail();
    const loginResponse = await login("user@example.com", "password123", "203.0.113.9");
    const repo = new AuthRepository(database);
    expect((await repo.findUserByEmail("user@example.com"))?.ip_address).toBe("10.0.0.5");
    await app.inject({ method: "POST", url: "/verify-login", remoteAddress: "203.0.113.9", payload: { challenge_id: bodyOf<{ challenge_id: string }>(loginResponse).challenge_id, otp: latestOtp("user@example.com", "login") } });
    expect((await repo.findUserByEmail("user@example.com"))?.ip_address).toBe("203.0.113.9");
  });

  it("returns the authenticated user without private fields", async () => {
    await register();
    await verifyEmail();
    const loginResponse = await login();
    const verifyResponse = await app.inject({ method: "POST", url: "/verify-login", payload: { challenge_id: bodyOf<{ challenge_id: string }>(loginResponse).challenge_id, otp: latestOtp("user@example.com", "login") } });
    const token = bodyOf<{ access_token: string }>(verifyResponse).access_token;
    const response = await app.inject({ method: "GET", url: "/me", headers: { authorization: `Bearer ${token}` } });
    expect(response.statusCode).toBe(200);
    expect(bodyOf<Record<string, unknown>>(response)).toMatchObject({ email: "user@example.com", email_verified: true });
    expect(bodyOf<Record<string, unknown>>(response)).not.toHaveProperty("ip_address");
  });

  it("rejects missing and invalid bearer tokens", async () => {
    expect((await app.inject({ method: "GET", url: "/me" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/me", headers: { authorization: "Bearer invalid" } })).statusCode).toBe(401);
  });
});

describe("database compatibility", () => {
  it("supports an existing user with a nullable IP address", async () => {
    const repo = new AuthRepository(database);
    const user = await repo.createUser({ username: "existing", email: "existing@example.com", hashed_password: hashPassword("password123"), ip_address: null });
    expect(user.ip_address).toBeNull();
  });
});

describe("fastify plugin mounting", () => {
  it("registers auth routes on a host Fastify instance", async () => {
    const host = Fastify();
    app = host;
    await host.register(authPlugin, {
      database,
      dependencies: {
        sendVerificationOtp: async (email, otp) => { sentEmails.push({ email, otp, kind: "verification" }); },
        sendLoginOtp: async (email, otp) => { sentEmails.push({ email, otp, kind: "login" }); },
      },
    });
    const response = await host.inject({
      method: "POST",
      url: "/register",
      payload: { username: "pluguser", email: "plug@example.com", password: "password123" },
    });
    expect(response.statusCode).toBe(200);
    expect(sentEmails).toHaveLength(1);
  });

  it("mounts the auth routes under the given prefix", async () => {
    const host = Fastify();
    app = host;
    await host.register(authPlugin, {
      prefix: "/api/v1/auth",
      database,
      dependencies: {
        sendVerificationOtp: async (email, otp) => { sentEmails.push({ email, otp, kind: "verification" }); },
      },
    });
    const response = await host.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { username: "prefixed", email: "prefixed@example.com", password: "password123" },
    });
    expect(response.statusCode).toBe(200);
    expect(host.hasRoute({ method: "POST", url: "/register" })).toBe(false);
  });
});

describe("integration options", () => {
  it("includes custom claims in the issued access token", async () => {
    await app.close();
    app = await createApp(
      database,
      {
        sendVerificationOtp: async (email, otp) => { sentEmails.push({ email, otp, kind: "verification" }); },
        sendLoginOtp: async (email, otp) => { sentEmails.push({ email, otp, kind: "login" }); },
      },
      {},
      (user) => ({ role: user.email === "user@example.com" ? "admin" : "user" }),
    );
    await register();
    await verifyEmail();
    const loginResponse = await login();
    const verifyResponse = await app.inject({
      method: "POST",
      url: "/verify-login",
      payload: { challenge_id: bodyOf<{ challenge_id: string }>(loginResponse).challenge_id, otp: latestOtp("user@example.com", "login") },
    });
    const token = bodyOf<{ access_token: string }>(verifyResponse).access_token;
    expect(decodeAccessToken(token)).toMatchObject({ sub: "1", role: "admin" });
  });

  it("stores users in prefixed tables", async () => {
    const prefixed = new Database({ url: "sqlite://", sqliteFilename: ":memory:", tablePrefix: "ga_" });
    const prefixedApp = await createApp(prefixed, {
      sendVerificationOtp: async (email, otp) => { sentEmails.push({ email, otp, kind: "verification" }); },
      sendLoginOtp: async (email, otp) => { sentEmails.push({ email, otp, kind: "login" }); },
    });
    const response = await prefixedApp.inject({
      method: "POST",
      url: "/register",
      payload: { username: "prefixed", email: "prefixed@example.com", password: "password123" },
    });
    expect(response.statusCode).toBe(200);
    const repo = new AuthRepository(prefixed);
    expect((await repo.findUserByEmail("prefixed@example.com"))?.username).toBe("prefixed");
    await prefixedApp.close();
    await prefixed.close();
  });

  it("wraps an existing pg pool via fromPool", () => {
    const db = Database.fromPool(new Pool({ connectionString: "postgres://user:pass@localhost:1/global_auth" }));
    expect(db.kind).toBe("postgres");
    expect(db.tablePrefix).toBe(settings.TABLE_PREFIX);
  });
});
