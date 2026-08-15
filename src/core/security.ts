import { createHash, randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { settings } from "./config.js";

export const hashPassword = (password: string): string => bcrypt.hashSync(password, 12);

export const verifyPassword = (plainPassword: string, hashedPassword: string): boolean =>
  bcrypt.compareSync(plainPassword, hashedPassword);

export const generateOtp = (): string => {
  const upperBound = 10 ** settings.OTP_LENGTH;
  return randomInt(0, upperBound).toString().padStart(settings.OTP_LENGTH, "0");
};

export const hashOtp = (otp: string): string => createHash("sha256").update(otp, "utf8").digest("hex");

export const verifyOtpHash = (submittedOtp: string, storedHash: string): boolean => {
  const actual = hashOtp(submittedOtp);
  if (actual.length !== storedHash.length) return false;
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) {
    difference |= actual.charCodeAt(index) ^ storedHash.charCodeAt(index);
  }
  return difference === 0;
};

export const createAccessToken = (data: Record<string, string | number>): string =>
  jwt.sign(data, settings.JWT_SECRET, {
    algorithm: settings.JWT_ALGORITHM as jwt.Algorithm,
    expiresIn: settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
  });

export const decodeAccessToken = (token: string): JwtPayload | null => {
  try {
    const payload = jwt.verify(token, settings.JWT_SECRET, {
      algorithms: [settings.JWT_ALGORITHM as jwt.Algorithm],
    });
    return typeof payload === "string" ? null : payload;
  } catch {
    return null;
  }
};
