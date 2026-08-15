export interface Settings {
  APP_NAME: string;
  API_VERSION: string;
  HOST: string;
  PORT: number;
  DATABASE_URL: string;
  JWT_SECRET: string;
  JWT_ALGORITHM: string;
  ACCESS_TOKEN_EXPIRE_MINUTES: number;
  SECRET_KEY: string;
  DEBUG: boolean;
  BREVO_API_KEY: string;
  BREVO_SENDER_EMAIL: string;
  BREVO_SENDER_NAME: string;
  OTP_LENGTH: number;
  OTP_EXPIRATION_MINUTES: number;
  OTP_MAX_ATTEMPTS: number;
  OTP_RESEND_COOLDOWN_SECONDS: number;
  TRUST_PROXY_HEADERS: boolean;
  TABLE_PREFIX: string;
}

const numberEnv = (env: Record<string, string | undefined>, name: string, fallback: number): number => {
  const value = env[name];
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${name} must be a number`);
  return parsed;
};

const boolEnv = (env: Record<string, string | undefined>, name: string, fallback: boolean): boolean => {
  const value = env[name];
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
};

export const createSettings = (env: Record<string, string | undefined> = process.env): Settings => ({
  APP_NAME: env.APP_NAME ?? "Global AUTH",
  API_VERSION: env.API_VERSION ?? "v1",
  HOST: env.HOST ?? "0.0.0.0",
  PORT: numberEnv(env, "PORT", 8000),
  DATABASE_URL: env.DATABASE_URL ?? "sqlite://./global-auth.sqlite",
  JWT_SECRET: env.JWT_SECRET ?? "change-me-in-development",
  JWT_ALGORITHM: env.JWT_ALGORITHM ?? "HS256",
  ACCESS_TOKEN_EXPIRE_MINUTES: numberEnv(env, "ACCESS_TOKEN_EXPIRE_MINUTES", 60),
  SECRET_KEY: env.SECRET_KEY ?? "change-me-in-development",
  DEBUG: boolEnv(env, "DEBUG", false),
  BREVO_API_KEY: env.BREVO_API_KEY ?? "",
  BREVO_SENDER_EMAIL: env.BREVO_SENDER_EMAIL ?? "",
  BREVO_SENDER_NAME: env.BREVO_SENDER_NAME ?? "Global AUTH",
  OTP_LENGTH: numberEnv(env, "OTP_LENGTH", 6),
  OTP_EXPIRATION_MINUTES: numberEnv(env, "OTP_EXPIRATION_MINUTES", 5),
  OTP_MAX_ATTEMPTS: numberEnv(env, "OTP_MAX_ATTEMPTS", 5),
  OTP_RESEND_COOLDOWN_SECONDS: numberEnv(env, "OTP_RESEND_COOLDOWN_SECONDS", 60),
  TRUST_PROXY_HEADERS: boolEnv(env, "TRUST_PROXY_HEADERS", false),
  TABLE_PREFIX: env.TABLE_PREFIX ?? "",
});

export const settings: Settings = createSettings();

export const applySettings = (partial: Partial<Settings>): Settings => {
  Object.assign(settings, partial);
  return settings;
};
