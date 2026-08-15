export interface User {
  id: number;
  username: string;
  email: string;
  hashed_password: string;
  email_verified: boolean;
  ip_address: string | null;
}

export interface EmailVerification {
  id: number;
  user_id: number;
  otp_hash: string;
  expires_at: Date;
  attempts: number;
  used_at: Date | null;
  created_at: Date;
}

export interface LoginVerification {
  id: number;
  user_id: number;
  challenge_id: string;
  otp_hash: string;
  expires_at: Date;
  attempts: number;
  used_at: Date | null;
  created_at: Date;
}

export interface LoginChallengeWithUser extends LoginVerification {
  user: User;
}
