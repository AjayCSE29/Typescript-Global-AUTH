import Fastify, { type FastifyInstance, type FastifyPluginCallback, type FastifyReply, type FastifyRequest } from "fastify";
import formbody from "@fastify/formbody";
import { applySettings, settings, type Settings } from "./core/config.js";
import { createAccessToken, hashPassword, verifyPassword, decodeAccessToken } from "./core/security.js";
import { Database } from "./database/database.js";
import { AuthRepository } from "./database/repository.js";
import {
  createSchemas,
  toUserResponse,
  type LoginChallengeResponse,
  type TokenResponse,
  type UserResponse,
  type VerifyEmailResponse,
} from "./schemas/index.js";
import { EmailDeliveryError, sendLoginOtp, sendVerificationOtp } from "./services/email-service.js";
import * as otpService from "./services/otp-service.js";
import * as loginOtpService from "./services/login-otp-service.js";
import { getClientIp } from "./utils/ip.js";
import type { User } from "./database/models.js";

type AuthRequest = FastifyRequest<{ Body: unknown }>;

export interface AppDependencies {
  sendVerificationOtp: (email: string, otp: string) => Promise<void>;
  sendLoginOtp: (email: string, otp: string) => Promise<void>;
}

export type AuthPluginOptions = {
  database: Database;
  prefix?: string;
  config?: Partial<Settings>;
  dependencies?: Partial<AppDependencies>;
  tokenClaims?: (user: User) => Record<string, string | number>;
};

const defaultDependencies: AppDependencies = { sendVerificationOtp, sendLoginOtp };

const error = (reply: FastifyReply, statusCode: number, detail: string): FastifyReply =>
  reply.code(statusCode).send({ detail });

const validationError = (reply: FastifyReply, message = "Invalid request body"): FastifyReply => error(reply, 422, message);

const parseBody = <T>(schema: { safeParse: (value: unknown) => { success: boolean; data?: T } }, body: unknown): T | null => {
  const result = schema.safeParse(body);
  return result.success ? result.data ?? null : null;
};

const publicUser = (user: User): UserResponse => toUserResponse(user);

const currentUser = async (request: FastifyRequest, repo: AuthRepository): Promise<User | null> => {
  const authorization = request.headers.authorization;
  if (!authorization?.startsWith("Bearer ")) return null;
  const payload = decodeAccessToken(authorization.slice("Bearer ".length));
  const userId = typeof payload?.sub === "string" || typeof payload?.sub === "number" ? Number(payload.sub) : NaN;
  if (!Number.isInteger(userId)) return null;
  return repo.findUserById(userId);
};

interface RegisterAuthOptions {
  dependencies?: Partial<AppDependencies>;
  tokenClaims?: (user: User) => Record<string, string | number>;
}

const buildRegisterOptions = (
  dependencies: Partial<AppDependencies> | undefined,
  tokenClaims: ((user: User) => Record<string, string | number>) | undefined,
): RegisterAuthOptions => {
  const options: RegisterAuthOptions = {};
  if (dependencies !== undefined) options.dependencies = dependencies;
  if (tokenClaims !== undefined) options.tokenClaims = tokenClaims;
  return options;
};

const registerAuth = async (app: FastifyInstance, database: Database, options: RegisterAuthOptions = {}): Promise<void> => {
  await database.initialize();
  await app.register(formbody);
  const schemas = createSchemas(settings.OTP_LENGTH);
  const repo = new AuthRepository(database);
  const mail = { ...defaultDependencies, ...options.dependencies };

  app.post("/register", async (request: AuthRequest, reply) => {
    const body = parseBody(schemas.userCreateSchema, request.body);
    if (!body) return validationError(reply);
    const existingEmail = await repo.findUserByEmail(body.email);
    if (existingEmail) return error(reply, 400, "Email already exists");
    const existingUsername = await repo.findUserByUsername(body.username);
    if (existingUsername) return error(reply, 400, "Username already exists");
    const user = await repo.createUser({
      username: body.username,
      email: body.email,
      hashed_password: hashPassword(body.password),
      ip_address: getClientIp(request, settings.TRUST_PROXY_HEADERS),
    });
    try {
      const [, otp] = await otpService.createVerification(repo, user);
      await mail.sendVerificationOtp(user.email, otp);
    } catch (mailError) {
      if (!(mailError instanceof EmailDeliveryError)) throw mailError;
      request.log.warn({ email: user.email }, "Verification email could not be sent to newly registered user");
    }
    return reply.send(publicUser(user));
  });

  app.post("/verify-email", async (request: AuthRequest, reply) => {
    const body = parseBody(schemas.verifyEmailSchema, request.body);
    if (!body) return validationError(reply);
    const user = await repo.findUserByEmail(body.email);
    if (!user) return error(reply, 404, "User not found");
    if (user.email_verified) return error(reply, 400, "Email already verified");
    try {
      await otpService.verifyOtp(repo, user, body.otp);
    } catch (serviceError) {
      if (serviceError instanceof otpService.OTPNotFoundError) return error(reply, 400, "No active verification code. Please request a new one.");
      if (serviceError instanceof otpService.OTPExpiredError) return error(reply, 400, "Verification code has expired. Please request a new one.");
      if (serviceError instanceof otpService.OTPAttemptsExceededError) return error(reply, 400, "Maximum verification attempts exceeded. Please request a new code.");
      if (serviceError instanceof otpService.OTPInvalidError) return error(reply, 400, "Invalid verification code");
      throw serviceError;
    }
    const response: VerifyEmailResponse = { message: "Email verified successfully", email: user.email };
    return reply.send(response);
  });

  app.post("/resend-verification", async (request: AuthRequest, reply) => {
    const body = parseBody(schemas.resendVerificationSchema, request.body);
    if (!body) return validationError(reply);
    const user = await repo.findUserByEmail(body.email);
    if (!user) return error(reply, 404, "User not found");
    if (user.email_verified) return error(reply, 400, "Email already verified");
    if (!(await otpService.canResend(repo, user))) return error(reply, 429, "Please wait before requesting a new code");
    const [, otp] = await otpService.createVerification(repo, user);
    try {
      await mail.sendVerificationOtp(user.email, otp);
    } catch (mailError) {
      if (!(mailError instanceof EmailDeliveryError)) throw mailError;
      return error(reply, 502, "Unable to send the verification email. Please try again.");
    }
    const response: VerifyEmailResponse = { message: "Verification code sent", email: user.email };
    return reply.send(response);
  });

  app.post("/login", async (request: AuthRequest, reply) => {
    const body = parseBody(loginFormSchema, request.body);
    if (!body) return validationError(reply);
    const user = await repo.findUserByEmail(body.username);
    if (!user || !verifyPassword(body.password, user.hashed_password)) return error(reply, 401, "Invalid email or password");
    if (!user.email_verified) return error(reply, 403, "Email verification required");
    const [record, otp] = await loginOtpService.createChallenge(repo, user);
    try {
      await mail.sendLoginOtp(user.email, otp);
    } catch (mailError) {
      if (!(mailError instanceof EmailDeliveryError)) throw mailError;
      request.log.warn({ email: user.email }, "Login verification email could not be sent");
    }
    const response: LoginChallengeResponse = { otp_required: true, challenge_id: record.challenge_id, message: "Verification code sent to your email" };
    return reply.send(response);
  });

  app.post("/verify-login", async (request: AuthRequest, reply) => {
    const body = parseBody(schemas.verifyLoginSchema, request.body);
    if (!body) return validationError(reply);
    const challenge = await loginOtpService.getChallenge(repo, body.challenge_id);
    if (!challenge) return error(reply, 404, "Login challenge not found");
    try {
      await loginOtpService.verifyLoginOtp(repo, challenge, body.otp);
    } catch (serviceError) {
      if (serviceError instanceof loginOtpService.OTPAlreadyUsedError) return error(reply, 400, "Login code already used. Please log in again.");
      if (serviceError instanceof otpService.OTPExpiredError) return error(reply, 400, "Login code has expired. Please log in again.");
      if (serviceError instanceof otpService.OTPAttemptsExceededError) return error(reply, 400, "Too many failed attempts. Please log in again.");
      if (serviceError instanceof otpService.OTPInvalidError) return error(reply, 400, "Invalid login code");
      throw serviceError;
    }
    challenge.user.ip_address = getClientIp(request, settings.TRUST_PROXY_HEADERS);
    await repo.updateUser(challenge.user);
    const extraClaims = options.tokenClaims ? options.tokenClaims(challenge.user) : {};
    const response: TokenResponse = { access_token: createAccessToken({ sub: String(challenge.user.id), ...extraClaims }), token_type: "bearer" };
    return reply.send(response);
  });

  app.post("/resend-login-otp", async (request: AuthRequest, reply) => {
    const body = parseBody(schemas.resendLoginOtpSchema, request.body);
    if (!body) return validationError(reply);
    const challenge = await loginOtpService.getChallenge(repo, body.challenge_id);
    if (!challenge) return error(reply, 404, "Login challenge not found");
    if (challenge.used_at !== null) return error(reply, 400, "Login challenge already used");
    if (loginOtpService.isExpired(challenge)) return error(reply, 400, "Login challenge has expired. Please log in again.");
    if (!loginOtpService.canResend(challenge)) return error(reply, 429, "Please wait before requesting a new code");
    const [, otp] = await loginOtpService.resendOtp(repo, challenge);
    try {
      await mail.sendLoginOtp(challenge.user.email, otp);
    } catch (mailError) {
      if (!(mailError instanceof EmailDeliveryError)) throw mailError;
      return error(reply, 502, "Unable to send the login code. Please try again.");
    }
    const response: LoginChallengeResponse = { otp_required: true, challenge_id: challenge.challenge_id, message: "Verification code sent to your email" };
    return reply.send(response);
  });

  app.get("/me", async (request, reply) => {
    const user = await currentUser(request, repo);
    if (!user) return reply.code(401).header("WWW-Authenticate", "Bearer").send({ detail: "Could not validate credentials" });
    return reply.send(publicUser(user));
  });
};

export const createApp = async (
  database: Database,
  dependencies: Partial<AppDependencies> = {},
  config: Partial<Settings> = {},
  tokenClaims?: (user: User) => Record<string, string | number>,
): Promise<FastifyInstance> => {
  applySettings(config);
  const app = Fastify({ logger: settings.DEBUG });
  await registerAuth(app, database, buildRegisterOptions(dependencies, tokenClaims));
  return app;
};

export const authPlugin: FastifyPluginCallback<AuthPluginOptions> = async (fastify, options) => {
  applySettings(options.config ?? {});
  await registerAuth(fastify, options.database, buildRegisterOptions(options.dependencies, options.tokenClaims));
};

const loginFormSchema = { safeParse(value: unknown): { success: boolean; data?: { username: string; password: string } } {
  if (!value || typeof value !== "object") return { success: false };
  const body = value as Record<string, unknown>;
  if (typeof body.username !== "string" || typeof body.password !== "string") return { success: false };
  return { success: true, data: { username: body.username, password: body.password } };
} };
