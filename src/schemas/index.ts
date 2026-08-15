import { z } from "zod";
import { settings } from "../core/config.js";

export const userCreateSchema = z.object({
  username: z.string(),
  email: z.email(),
  password: z.string(),
});

export const createSchemas = (otpLength: number) => {
  const otp = z.string().length(otpLength).regex(new RegExp(`^\\d{${otpLength}}$`));
  return {
    userCreateSchema,
    verifyEmailSchema: z.object({ email: z.email(), otp }),
    resendVerificationSchema: z.object({ email: z.email() }),
    verifyLoginSchema: z.object({ challenge_id: z.string(), otp }),
    resendLoginOtpSchema: z.object({ challenge_id: z.string() }),
  };
};

const defaultSchemas = createSchemas(settings.OTP_LENGTH);

export const verifyEmailSchema = defaultSchemas.verifyEmailSchema;
export const resendVerificationSchema = defaultSchemas.resendVerificationSchema;
export const verifyLoginSchema = defaultSchemas.verifyLoginSchema;
export const resendLoginOtpSchema = defaultSchemas.resendLoginOtpSchema;

export interface UserResponse {
  id: number;
  username: string;
  email: string;
  email_verified: boolean;
}

export interface VerifyEmailResponse {
  message: string;
  email: string;
}

export interface LoginChallengeResponse {
  otp_required: true;
  challenge_id: string;
  message: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: "bearer";
}

export const toUserResponse = (user: { id: number; username: string; email: string; email_verified: boolean }): UserResponse => ({
  id: user.id,
  username: user.username,
  email: user.email,
  email_verified: user.email_verified,
});
