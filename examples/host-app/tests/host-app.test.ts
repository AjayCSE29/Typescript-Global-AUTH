import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { authPlugin, Database } from "global-auth";

interface SentEmail { email: string; otp: string; kind: "verification" | "login" }

const bodyOf = <T>(response: { body: string }): T => JSON.parse(response.body) as T;

let database: Database;
let app: FastifyInstance;
let emails: SentEmail[];

beforeEach(async () => {
  emails = [];
  database = new Database({ url: "sqlite://", sqliteFilename: ":memory:" });
  app = Fastify();
  await app.register(authPlugin, {
    database,
    config: { JWT_SECRET: "test-secret", SECRET_KEY: "test-secret" },
    dependencies: {
      sendVerificationOtp: async (email, otp) => { emails.push({ email, otp, kind: "verification" }); },
      sendLoginOtp: async (email, otp) => { emails.push({ email, otp, kind: "login" }); },
    },
  });
});

afterEach(async () => {
  await app.close();
  await database.close();
});

const latestOtp = (email: string, kind: SentEmail["kind"]): string => {
  const record = [...emails].reverse().find((item) => item.email === email && item.kind === kind);
  if (!record) throw new Error("No OTP was sent");
  return record.otp;
};

describe("global-auth host integration", () => {
  it("registers, verifies, logs in, and returns the user", async () => {
    const registerResponse = await app.inject({
      method: "POST",
      url: "/register",
      payload: { username: "alice", email: "alice@example.com", password: "password123" },
    });
    expect(registerResponse.statusCode).toBe(200);
    expect(bodyOf<Record<string, unknown>>(registerResponse)).toMatchObject({ email: "alice@example.com", email_verified: false });

    const verifyResponse = await app.inject({
      method: "POST",
      url: "/verify-email",
      payload: { email: "alice@example.com", otp: latestOtp("alice@example.com", "verification") },
    });
    expect(verifyResponse.statusCode).toBe(200);

    const loginResponse = await app.inject({
      method: "POST",
      url: "/login",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ username: "alice@example.com", password: "password123" }).toString(),
    });
    expect(loginResponse.statusCode).toBe(200);
    const challenge = bodyOf<{ challenge_id: string }>(loginResponse);
    expect(loginResponse.body).not.toContain("access_token");

    const verifyLoginResponse = await app.inject({
      method: "POST",
      url: "/verify-login",
      payload: { challenge_id: challenge.challenge_id, otp: latestOtp("alice@example.com", "login") },
    });
    expect(verifyLoginResponse.statusCode).toBe(200);
    const token = bodyOf<{ access_token: string }>(verifyLoginResponse).access_token;
    expect(token).toEqual(expect.any(String));

    const meResponse = await app.inject({ method: "GET", url: "/me", headers: { authorization: `Bearer ${token}` } });
    expect(meResponse.statusCode).toBe(200);
    expect(bodyOf<Record<string, unknown>>(meResponse)).toMatchObject({ email: "alice@example.com", email_verified: true });
  });
});
