import { settings } from "../core/config.js";

export const BREVO_TRANSACTIONAL_EMAIL_URL = "https://api.brevo.com/v3/smtp/email";
export const BREVO_API_TIMEOUT_SECONDS = 10;

export class EmailDeliveryError extends Error {}

const sendEmail = async (subject: string, textContent: string, htmlContent: string, email: string): Promise<void> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), BREVO_API_TIMEOUT_SECONDS * 1000);
  try {
    const response = await fetch(BREVO_TRANSACTIONAL_EMAIL_URL, {
      method: "POST",
      headers: {
        "api-key": settings.BREVO_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sender: { name: settings.BREVO_SENDER_NAME, email: settings.BREVO_SENDER_EMAIL },
        to: [{ email }],
        subject,
        htmlContent,
        textContent,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Brevo returned ${response.status}`);
  } catch (error) {
    console.warn(`Failed to send email to ${email}:`, settings.DEBUG ? error : "delivery error");
    throw new EmailDeliveryError("Failed to send email");
  } finally {
    clearTimeout(timeout);
  }
};

export const sendVerificationOtp = (email: string, otp: string): Promise<void> => sendEmail(
  "Global AUTH - Email Verification",
  `Your Global AUTH verification code is:\n\n${otp}\n\nThis code expires in ${settings.OTP_EXPIRATION_MINUTES} minutes.\n\nIf you did not create an account, you can ignore this email.`,
  `<p>Your Global AUTH verification code is:</p><h2 style="margin: 16px 0;">${otp}</h2><p>This code expires in ${settings.OTP_EXPIRATION_MINUTES} minutes.</p><p>If you did not create an account, you can ignore this email.</p>`,
  email,
);

export const sendLoginOtp = (email: string, otp: string): Promise<void> => sendEmail(
  "Global AUTH Login Verification Code",
  `Your Global AUTH login verification code is:\n\n${otp}\n\nThis code expires in ${settings.OTP_EXPIRATION_MINUTES} minutes.\n\nIf you did not attempt to log in, you can ignore this email.`,
  `<p>Your Global AUTH login verification code is:</p><h2 style="margin: 16px 0;">${otp}</h2><p>This code expires in ${settings.OTP_EXPIRATION_MINUTES} minutes.</p><p>If you did not attempt to log in, you can ignore this email.</p>`,
  email,
);
