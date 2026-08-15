import { settings } from "../core/config.js";
import { generateOtp, hashOtp, verifyOtpHash } from "../core/security.js";
import type { AuthRepository } from "../database/repository.js";
import type { EmailVerification, User } from "../database/models.js";

export class OTPNotFoundError extends Error {}
export class OTPExpiredError extends Error {}
export class OTPAttemptsExceededError extends Error {}
export class OTPInvalidError extends Error {}

const nowUtc = (): Date => new Date();

export const ensureAware = (value: Date): Date => new Date(value.getTime());

export const createVerification = async (repo: AuthRepository, user: User): Promise<[EmailVerification, string]> => {
  const now = nowUtc();
  await repo.invalidateEmailVerifications(user.id, now);
  const otp = generateOtp();
  const record = await repo.createEmailVerification(
    user.id,
    hashOtp(otp),
    new Date(now.getTime() + settings.OTP_EXPIRATION_MINUTES * 60_000),
    now,
  );
  return [record, otp];
};

export const getLastVerification = (repo: AuthRepository, user: User): Promise<EmailVerification | null> =>
  repo.getLastEmailVerification(user.id);

export const canResend = async (repo: AuthRepository, user: User): Promise<boolean> => {
  const last = await getLastVerification(repo, user);
  if (!last) return true;
  return (nowUtc().getTime() - ensureAware(last.created_at).getTime()) / 1000 >= settings.OTP_RESEND_COOLDOWN_SECONDS;
};

export const verifyOtp = async (repo: AuthRepository, user: User, submittedOtp: string): Promise<User> => {
  const record = await repo.getActiveEmailVerification(user.id);
  if (!record) throw new OTPNotFoundError();
  const now = nowUtc();
  if (ensureAware(record.expires_at) < now) throw new OTPExpiredError();
  if (record.attempts >= settings.OTP_MAX_ATTEMPTS) throw new OTPAttemptsExceededError();
  if (!verifyOtpHash(submittedOtp, record.otp_hash)) {
    await repo.incrementEmailAttempts(record);
    throw new OTPInvalidError();
  }
  user.email_verified = true;
  await repo.updateUser(user);
  await repo.useEmailVerifications(user.id, now);
  return user;
};
