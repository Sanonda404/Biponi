/**
 * Photos, videos and voice messages (backend migration 013): types, API calls and uploads.
 *
 * Files are never sent as JSON: an upload is one multipart POST with progress (XMLHttpRequest)
 * that can be cancelled. Every link the API returns (url, poster_url, download_url) is a
 * signed API path that expires after about two hours; mediaSrc() turns it into a full URL.
 */
import { ApiError, apiBaseUrl, apiErrorFrom, apiRequest, currentIdToken } from "./api";
import type { XhrLike } from "./listing-photos";
import type { Message } from "./trade-types";

export type MediaKind = "image" | "video" | "audio";
export type PostKind = "listing" | "buy_request";

export interface MediaItem {
  asset_id: string;
  kind: MediaKind;
  mime_type: string;
  size_bytes: number;
  duration_seconds: number | null;
  url: string;
  poster_url: string | null;
  download_url: string;
  position: number | null;
  created_at: string;
  can_delete: boolean;
}

export interface MediaRules {
  storage_available: boolean;
  accepts_images: boolean;
  accepts_videos: boolean;
  photos_left: number;
  videos_left: number;
  max_photos: number;
  max_videos: number;
  image_max_mb: number;
  video_max_mb: number;
  audio_max_mb: number;
  video_max_seconds: number;
  voice_max_seconds: number;
  can_edit: boolean;
  reason: string | null;
}

export interface PostMedia {
  items: MediaItem[];
  rules: MediaRules;
}

export const MEDIA_MESSAGES = {
  network: "The upload stopped. Check your connection and try again.",
  aborted: "Upload cancelled.",
  notConfigured: "The Biponi server address is not configured.",
};

/** A signed API path as a full URL for <img>, <video>, <audio> and downloads. */
export function mediaSrc(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  if (/^https?:\/\//.test(path)) return path;
  const origin = apiBaseUrl();
  return origin ? `${origin}${path}` : undefined;
}

function postBase(kind: PostKind, postId: string) {
  const root = kind === "listing" ? "/api/listings" : "/api/buy-requests";
  return `${root}/${encodeURIComponent(postId)}/media`;
}

function parse(text: string): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export interface UploadInput {
  file: Blob;
  fileName: string;
  poster?: Blob | null;
  duration?: number | null;
  fields?: Record<string, string>;
}

export interface UploadOptions {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export interface UploadDeps {
  origin?: string | null;
  token?: () => Promise<string>;
  makeXhr?: () => XhrLike;
}

/** One multipart upload with progress. Rejects with ApiError, or an AbortError DOMException. */
export async function uploadMedia<T>(path: string, input: UploadInput, options: UploadOptions = {},
  deps: UploadDeps = {}): Promise<T> {
  const origin = deps.origin === undefined ? apiBaseUrl() : deps.origin;
  if (!origin) throw new ApiError(MEDIA_MESSAGES.notConfigured, 0, "not_configured");
  if (options.signal?.aborted) throw new DOMException(MEDIA_MESSAGES.aborted, "AbortError");
  const token = await (deps.token ?? currentIdToken)();
  const makeXhr = deps.makeXhr ?? (() => new XMLHttpRequest() as unknown as XhrLike);
  const form = new FormData();
  form.append("file", input.file, input.fileName);
  if (input.poster) form.append("poster", input.poster, "poster.jpg");
  if (input.duration != null && Number.isFinite(input.duration)) form.append("duration", input.duration.toFixed(2));
  for (const [name, value] of Object.entries(input.fields ?? {})) form.append(name, value);

  return new Promise<T>((resolve, reject) => {
    const xhr = makeXhr();
    const onAbort = () => xhr.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const done = () => options.signal?.removeEventListener("abort", onAbort);
    xhr.open("POST", `${origin}${path}`);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Accept", "application/json");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) options.onProgress?.(Math.min(1, event.loaded / event.total));
    };
    xhr.onload = () => {
      done();
      const payload = parse(xhr.responseText);
      if (xhr.status === 200 || xhr.status === 201) {
        options.onProgress?.(1);
        resolve(payload as T);
      } else reject(apiErrorFrom(xhr.status, payload));
    };
    xhr.onerror = () => {
      done();
      reject(new ApiError(MEDIA_MESSAGES.network, 0, "network"));
    };
    xhr.onabort = () => {
      done();
      reject(new DOMException(MEDIA_MESSAGES.aborted, "AbortError"));
    };
    xhr.send(form);
  });
}

export const mediaApi = {
  list: (kind: PostKind, postId: string, signal?: AbortSignal) => apiRequest<PostMedia>(postBase(kind, postId), { signal }),
  add: (kind: PostKind, postId: string, mediaKind: MediaKind, input: UploadInput, options?: UploadOptions) =>
    uploadMedia<PostMedia>(`${postBase(kind, postId)}?kind=${mediaKind}`, input, options),
  remove: (kind: PostKind, postId: string, assetId: string) =>
    apiRequest<PostMedia>(`${postBase(kind, postId)}/${encodeURIComponent(assetId)}`, { method: "DELETE" }),
  reorder: (kind: PostKind, postId: string, assetIds: string[]) =>
    apiRequest<PostMedia>(`${postBase(kind, postId)}/order`, { method: "PUT", body: { asset_ids: assetIds } }),
  /** A photo, video or voice message; clientId makes a retried send return the first message. */
  sendChat: (threadId: string, mediaKind: MediaKind, clientId: string, input: UploadInput, options?: UploadOptions) =>
    uploadMedia<Message>(
      `/api/negotiations/${encodeURIComponent(threadId)}/messages/media?kind=${mediaKind}&client_message_id=${encodeURIComponent(clientId)}`,
      { ...input, fields: { ...(input.fields ?? {}), client_message_id: clientId } },
      options,
    ),
  deleteChat: (threadId: string, messageId: string) =>
    apiRequest<Message>(`/api/negotiations/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}`, {
      method: "DELETE",
    }),
};
