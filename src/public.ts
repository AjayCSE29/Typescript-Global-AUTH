export { applySettings, createSettings, settings } from "./core/config.js";
export type { Settings } from "./core/config.js";

export { createAccessToken, decodeAccessToken, generateOtp, hashOtp, hashPassword, verifyOtpHash, verifyPassword } from "./core/security.js";

export { Database, parseDate } from "./database/database.js";
export type { DatabaseKind, DatabaseOptions, QueryParam, RunResult } from "./database/database.js";

export { AuthRepository } from "./database/repository.js";
export type { EmailVerification, LoginChallengeWithUser, LoginVerification, User } from "./database/models.js";

export { createSchemas, toUserResponse } from "./schemas/index.js";
export type { LoginChallengeResponse, TokenResponse, UserResponse, VerifyEmailResponse } from "./schemas/index.js";

export { EmailDeliveryError } from "./services/email-service.js";

export { OTPAlreadyUsedError, canResend as canResendLoginOtp, createChallenge, getChallenge, isExpired, resendOtp, verifyLoginOtp } from "./services/login-otp-service.js";

export {
  OTPAttemptsExceededError,
  OTPExpiredError,
  OTPInvalidError,
  OTPNotFoundError,
  canResend as canResendVerification,
  createVerification,
  ensureAware,
  getLastVerification,
  verifyOtp,
} from "./services/otp-service.js";

export { getClientIp } from "./utils/ip.js";

export { authPlugin, createApp } from "./app.js";
export type { AppDependencies, AuthPluginOptions } from "./app.js";
