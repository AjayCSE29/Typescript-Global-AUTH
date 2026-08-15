import { randomBytes } from "node:crypto";
import { settings } from "../core/config.js";
import { generateOtp, hashOtp, verifyOtpHash } from "../core/security.js";
import type { AuthRepository } from "../database/repository.js";
import type { LoginChallengeWithUser, LoginVerification, User } from "../database/models.js";
import {
  OTPAttemptsExceededError,
  OTPExpiredError,
  OTPInvalidError,
  ensureAware,
} from "./otp-service.js";

export class OTPAlreadyUsedError extends Error {}

export const createChallenge = async (repo: AuthRepository, user: User): Promise<[LoginVerification, string]> => {
  const now = new Date();
  await repo.invalidateLoginChallenges(user.id, now);
  const otp = generateOtp();
  const challengeId = randomBytes(32).toString("base64url");
  const record = await repo.createLoginVerification(
    user.id,
    challengeId,
    hashOtp(otp),
    new Date(now.getTime() + settings.OTP_EXPIRATION_MINUTES * 60_000),
    now,
  );
  return [record, otp];
};

export const getChallenge = (repo: AuthRepository, challengeId: string): Promise<LoginChallengeWithUser | null> =>
  repo.getLoginChallenge(challengeId);

export const isExpired = (record: LoginVerification): boolean => ensureAware(record.expires_at) < new Date();

export const canResend = (record: LoginVerification): boolean =>
  (new Date().getTime() - ensureAware(record.created_at).getTime()) / 1000 >= settings.OTP_RESEND_COOLDOWN_SECONDS;

export const resendOtp = async (repo: AuthRepository, record: LoginVerification): Promise<[LoginVerification, string]> => {
  const otp = generateOtp();
  const now = new Date();
  record.otp_hash = hashOtp(otp);
  record.expires_at = new Date(now.getTime() + settings.OTP_EXPIRATION_MINUTES * 60_000);
  record.attempts = 0;
  record.created_at = now;
  await repo.updateLoginVerification(record);
  return [record, otp];
};

export const verifyLoginOtp = async (repo: AuthRepository, record: LoginVerification, submittedOtp: string): Promise<LoginVerification> => {
  const now = new Date();
  if (record.used_at !== null) throw new OTPAlreadyUsedError();
  if (ensureAware(record.expires_at) < now) {
    record.used_at = now;
    await repo.updateLoginVerification(record);
    throw new OTPExpiredError();
  }
  if (record.attempts >= settings.OTP_MAX_ATTEMPTS) {
    record.used_at = now;
    await repo.updateLoginVerification(record);
    throw new OTPAttemptsExceededError();
  }
  if (!verifyOtpHash(submittedOtp, record.otp_hash)) {
    record.attempts += 1;
    if (record.attempts >= settings.OTP_MAX_ATTEMPTS) record.used_at = now;
    await repo.updateLoginVerification(record);
    throw new OTPInvalidError();
  }
  record.used_at = now;
  await repo.updateLoginVerification(record);
  return record;
};
