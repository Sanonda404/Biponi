import type { SessionResponse, RegisterRequest, AuthUserResponse,
   ProfileInput, UserUpdateRequest
 } from "../lib/api";

import { apiRequest } from "./api";

export const authApi = {
  /** Verify the Firebase session with the backend; links an existing account by phone. */
  session: (signal?: AbortSignal) =>
    apiRequest<SessionResponse>("/api/auth/session", { method: "POST", signal }),
  register: (body: RegisterRequest) =>
    apiRequest<AuthUserResponse>("/api/auth/register", { method: "POST", body }),
  me: () => apiRequest<AuthUserResponse>("/api/auth/me"),
  updateMe: (body: UserUpdateRequest) =>
    apiRequest<AuthUserResponse>("/api/auth/me", { method: "PATCH", body }),
  updateProfile: (body: ProfileInput) =>
    apiRequest<AuthUserResponse>("/api/auth/me/profile", { method: "PUT", body }),
};