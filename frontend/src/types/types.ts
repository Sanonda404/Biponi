export type UserRole = "farmer" | "buyer" | "driver";
export type Language = "bn" | "en";

export interface UserCreate {
  role: UserRole;
  phone: string;
  full_name: string;
  preferred_language?: Language | null;
  has_smartphone?: boolean | null;
  union_id?: number | null;
}

export interface LoginPayload {
  phone: string;
}

export interface OtpChallengeResponse {
  phone: string;
  purpose: "login" | "signup";
  expires_in?: number;
  message?: string;
}

export interface VerifyOtpPayload {
  phone: string;
  otp: string;
  purpose: "login" | "signup";
}

export interface UserProfile {
  id: number | string;
  role: UserRole;
  phone: string;
  full_name: string;
  preferred_language: Language;
  has_smartphone: boolean;
  union_id: number | null;
}

export interface AuthTokenResponse {
  access_token: string;
  token_type?: string;
  user?: UserProfile;
}

export interface ApiErrorResponse {
  detail?: string | Array<{ msg?: string; loc?: Array<string | number> }>;
  message?: string;
}