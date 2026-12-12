import { api, authStorage } from "./api";
import type {
  AuthTokenResponse,
  LoginPayload,
  OtpChallengeResponse,
  UserCreate,
  UserProfile,
  VerifyOtpPayload,
} from "../types/types";

export const authApi = {
  async requestLoginOtp(payload: LoginPayload): Promise<OtpChallengeResponse> {
    const { data } = await api.post<OtpChallengeResponse>(
      "/auth/login/request-otp",
      payload,
    );
    return {
      ...data,
      phone: data.phone || payload.phone,
      purpose: "login",
    };
  },

  async signup(payload: UserCreate): Promise<OtpChallengeResponse> {
    const normalizedPayload: UserCreate = {
      role: payload.role,
      phone: payload.phone.trim(),
      full_name: payload.full_name.trim(),
      preferred_language: payload.preferred_language ?? "bn",
      has_smartphone: payload.has_smartphone ?? false,
      union_id: payload.union_id ?? null,
    };

    const { data } = await api.post<OtpChallengeResponse>(
      "/auth/signup",
      normalizedPayload,
    );

    return {
      ...data,
      phone: data.phone || normalizedPayload.phone,
      purpose: "signup",
    };
  },

  async verifyOtp(payload: VerifyOtpPayload): Promise<AuthTokenResponse> {
    const { data } = await api.post<AuthTokenResponse>(
      "/auth/verify-otp",
      payload,
    );
    if (data.access_token) {
      authStorage.setToken(data.access_token);
    }
    return data;
  },

  async resendOtp(
    phone: string,
    purpose: "login" | "signup",
  ): Promise<OtpChallengeResponse> {
    const { data } = await api.post<OtpChallengeResponse>(
      "/auth/resend-otp",
      { phone, purpose },
    );
    return {
      ...data,
      phone: data.phone || phone,
      purpose,
    };
  },

  async getCurrentUser(): Promise<UserProfile> {
    const { data } = await api.get<UserProfile>("/auth/me");
    return data;
  },

  logout(): void {
    authStorage.clearToken();
  },
};