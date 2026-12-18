import axios, {
  AxiosError,
  type AxiosRequestConfig,
  type InternalAxiosRequestConfig,
} from "axios";
import { auth } from "../lib/firebase";
import type { ApiErrorKind } from "../lib/api";

export class ApiError extends Error {
  readonly status: number;
  readonly kind: ApiErrorKind;

  constructor(message: string, status: number, kind: ApiErrorKind) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.kind = kind;
  }
}

function kindForStatus(status: number): ApiErrorKind {
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 409) return "conflict";
  if (status === 400 || status === 422) return "validation";
  if (status === 404) return "not_found";
  if (status === 502 || status === 503 || status === 504) return "unavailable";
  return "server";
}

const DEFAULT_MESSAGES: Record<ApiErrorKind, string> = {
  not_configured: "The Biponi server address is not configured.",
  network:
    "Cannot reach the Biponi server. Check your internet connection and try again.",
  unauthenticated: "Please sign in to continue.",
  forbidden: "You do not have permission to perform this action.",
  conflict:
    "Some of these details are already registered to another account.",
  validation: "Please check your details and try again.",
  not_found: "This item could not be found. It may have been removed or is no longer available.",
  unavailable: "The Biponi server is temporarily unavailable. Please try again in a moment.",
  server: "Something went wrong. Please try again.",
};

/** FastAPI sends {detail: string} or, for validation errors, {detail: [{loc, msg}]}. */
function messageFromPayload(payload: unknown, kind: ApiErrorKind): string {
  const detail =
    typeof payload === "object" && payload !== null
      ? (payload as { detail?: unknown }).detail
      : undefined;

  if (typeof detail === "string" && detail.trim()) return detail;

  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { loc?: unknown; msg?: unknown };
    const field = Array.isArray(first.loc)
      ? first.loc
          .filter((part) => typeof part === "string" && part !== "body")
          .at(-1)
      : undefined;
    if (typeof first.msg === "string") {
      return field
        ? `${String(field).replace(/_/g, " ")}: ${first.msg}`
        : first.msg;
    }
  }

  return DEFAULT_MESSAGES[kind];
}

// ---------------------------------------------------------------------------
// Transport (Axios + Firebase ID Token)
// ---------------------------------------------------------------------------
function resolveBaseUrl(): string | null {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  // Local development falls back to the default uvicorn address; production must configure it.
  return import.meta.env.DEV ? "http://localhost:8000" : null;
}

const API_BASE_URL = resolveBaseUrl();

interface RetriableRequestConfig extends InternalAxiosRequestConfig {
  _retried?: boolean;
}

export const api = axios.create({
  baseURL: API_BASE_URL ?? undefined,
  timeout: 15000,
  headers: {
    Accept: "application/json",
    "Content-Type": "application/json",
  },
});

api.interceptors.request.use(async (config: RetriableRequestConfig) => {
  if (!API_BASE_URL) {
    throw new ApiError(DEFAULT_MESSAGES.not_configured, 0, "not_configured");
  }

  config.baseURL = API_BASE_URL;

  const user = auth.currentUser;
  console.log(user)
  if (!user) {
    throw new ApiError(DEFAULT_MESSAGES.unauthenticated, 401, "unauthenticated");
  }

  let token: string;
  try {
    token = await user.getIdToken(Boolean(config._retried));
  } catch {
    throw new ApiError(DEFAULT_MESSAGES.network, 0, "network");
  }

  config.headers = config.headers ?? {};
  config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (error instanceof ApiError) {
      return Promise.reject(error);
    }

    if (axios.isCancel(error)) {
      return Promise.reject(error);
    }

    if (axios.isAxiosError(error)) {
      const axiosError = error as AxiosError;
      const originalConfig = axiosError.config as
        | RetriableRequestConfig
        | undefined;
      const status = axiosError.response?.status;

      // The token may have expired between getIdToken() and the server check.
      if (status === 401 && originalConfig && !originalConfig._retried) {
        originalConfig._retried = true;
        return api.request(originalConfig);
      }

      if (!axiosError.response) {
        return Promise.reject(
          new ApiError(DEFAULT_MESSAGES.network, 0, "network"),
        );
      }

      const kind = kindForStatus(status ?? 500);
      return Promise.reject(
        new ApiError(
          messageFromPayload(axiosError.response.data, kind),
          status ?? 500,
          kind,
        ),
      );
    }

    return Promise.reject(
      new ApiError(DEFAULT_MESSAGES.server, 500, "server"),
    );
  },
);

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface RequestOptions {
  method?: HttpMethod;
  body?: unknown;
  signal?: AbortSignal;
}

/**
 * Authenticated JSON request to the Biponi API via Axios. Attaches the current
 * Firebase ID token and, on a 401, forces one token refresh and retries once.
 */
export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const config: AxiosRequestConfig = {
    url: path,
    method: options.method ?? "GET",
    data: options.body,
    signal: options.signal,
  };

  const { data } = await api.request<T>(config);
  return data;
}

export function getApiErrorMessage(
  error: unknown,
  fallback = DEFAULT_MESSAGES.server,
): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (axios.isAxiosError(error)) {
    const status = error.response?.status ?? 500;
    const kind = kindForStatus(status);
    return messageFromPayload(error.response?.data, kind);
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}