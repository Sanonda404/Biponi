// Listing photos (Milestone 4): API calls and the pure rules behind ListingImageUploader.
//
// Files go to the Biponi backend (multipart, field "file"), never straight to Supabase:
// the backend checks the farmer owns the listing, the real file type and size, removes
// location and camera metadata, stores the file, and only then records it. The browser
// never holds a Storage key. Every message returned here is an English translation key.

import { ApiError, apiBaseUrl, apiErrorFrom, apiRequest, currentIdToken } from "./api";
import type { FarmerPhotoList, UploadPolicy } from "./trade-types";
import { TRADE_LIMITS } from "./trade-types";

const id = encodeURIComponent;
const base = (listingId: string) => `/api/farmer/listings/${id(listingId)}/photos`;

export const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** Longest side after the browser shrinks a photo before upload. */
export const MAX_DIMENSION = 1600;

export const PHOTO_MESSAGES = {
  type: "Use a JPEG, PNG or WebP photo.",
  size: "Each photo can be at most 5 MB.",
  full: "A listing can have at most 6 photos. Remove one first.",
  prepare: "This photo could not be read. Try another one.",
  network: "The upload stopped. Check your connection and try again.",
  aborted: "Upload cancelled.",
} as const;

export interface UploadOptions {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export interface UploadResult {
  photos: FarmerPhotoList;
  /** False when the same picture was already on the listing (nothing new stored). */
  created: boolean;
}

/** Minimal XMLHttpRequest surface, so tests can pass a fake. */
export interface XhrLike {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: FormData): void;
  abort(): void;
  status: number;
  responseText: string;
  upload: { onprogress: ((event: { loaded: number; total: number; lengthComputable: boolean }) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
}

function parse(text: string): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** What an upload needs from its environment (replaced in tests). */
export interface UploadDeps {
  origin?: string | null;
  token?: () => Promise<string>;
  makeXhr?: () => XhrLike;
}

/** One photo upload with progress. Rejects with ApiError (or an AbortError DOMException). */
export async function uploadListingPhoto(
  listingId: string,
  file: Blob,
  fileName: string,
  options: UploadOptions = {},
  deps: UploadDeps = {},
): Promise<UploadResult> {
  const origin = deps.origin === undefined ? apiBaseUrl() : deps.origin;
  if (!origin) throw new ApiError("The Biponi server address is not configured.", 0, "not_configured");
  if (options.signal?.aborted) throw new DOMException(PHOTO_MESSAGES.aborted, "AbortError");
  const token = await (deps.token ?? currentIdToken)();
  const makeXhr = deps.makeXhr ?? (() => new XMLHttpRequest() as unknown as XhrLike);
  const form = new FormData();
  form.append("file", file, fileName);

  return new Promise<UploadResult>((resolve, reject) => {
    const xhr = makeXhr();
    const onAbort = () => xhr.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const done = () => options.signal?.removeEventListener("abort", onAbort);
    xhr.open("POST", `${origin}${base(listingId)}`);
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
        resolve({ photos: payload as FarmerPhotoList, created: xhr.status === 201 });
      } else reject(apiErrorFrom(xhr.status, payload));
    };
    xhr.onerror = () => {
      done();
      reject(new ApiError(PHOTO_MESSAGES.network, 0, "network"));
    };
    xhr.onabort = () => {
      done();
      reject(new DOMException(PHOTO_MESSAGES.aborted, "AbortError"));
    };
    xhr.send(form);
  });
}

export const photoApi = {
  list: (listingId: string, signal?: AbortSignal) => apiRequest<FarmerPhotoList>(base(listingId), { signal }),
  /** The upload authorization check: may the caller add a photo to this listing now? */
  policy: (listingId: string, signal?: AbortSignal) =>
    apiRequest<UploadPolicy>(`${base(listingId)}/upload-policy`, { signal }),
  upload: uploadListingPhoto,
  remove: (listingId: string, mediaId: string) =>
    apiRequest<FarmerPhotoList>(`${base(listingId)}/${id(mediaId)}`, { method: "DELETE" }),
  /** Every photo id once, in the new order; the first becomes the cover. */
  reorder: (listingId: string, mediaIds: string[]) =>
    apiRequest<FarmerPhotoList>(`${base(listingId)}/order`, { method: "PUT", body: { media_ids: mediaIds } }),
};

export type PhotoApi = typeof photoApi;

// ---------------------------------------------------------------------------
// pure rules (tested without a browser)
// ---------------------------------------------------------------------------
/** A first check on a chosen file, before it is prepared; null when it may be tried. */
export function precheckFile(file: { type: string; size: number }): string | null {
  // Any image the browser can open is accepted here (e.g. HEIC on iPhone): it is converted
  // to JPEG before upload. Very large originals are refused before decoding.
  if (!file.type.startsWith("image/")) return PHOTO_MESSAGES.type;
  if (file.size > 40 * 1024 * 1024) return PHOTO_MESSAGES.size;
  return null;
}

/** Does the file have to be re-encoded before upload (type, size or dimensions)? */
export function needsConversion(file: { type: string; size: number }, width: number, height: number): boolean {
  return (
    !(ACCEPTED_TYPES as readonly string[]).includes(file.type) ||
    file.size > TRADE_LIMITS.maxPhotoBytes ||
    Math.max(width, height) > MAX_DIMENSION
  );
}

/** Size that keeps the aspect ratio and fits in max x max. */
export function fitWithin(width: number, height: number, max = MAX_DIMENSION): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * Files chosen (or dropped) at once, checked in order: each gets its problem (null when it may
 * be uploaded). Files that may be uploaded use up the free slots; once they run out the rest
 * are left out and `full` is true. Refused files take no slot, so their message can be shown.
 */
export function planSelection<T extends { type: string; size: number }>(
  files: readonly T[],
  slots: number,
): { items: { file: T; problem: string | null }[]; full: boolean } {
  const items: { file: T; problem: string | null }[] = [];
  let room = slots;
  for (const file of files) {
    const problem = precheckFile(file);
    if (!problem) {
      if (room <= 0) return { items, full: true };
      room -= 1;
    }
    items.push({ file, problem });
  }
  return { items, full: false };
}

/** How many more photos may be chosen now. */
export function freeSlots(maxPhotos: number, saved: number, inProgress: number): number {
  return Math.max(0, maxPhotos - saved - inProgress);
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return [...items];
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** "1.2 MB", "350 KB". */
export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes < 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** A safe file name for the upload (the server ignores it, but keep it tidy). */
export function uploadName(type: string): string {
  return type === "image/png" ? "photo.png" : type === "image/webp" ? "photo.webp" : "photo.jpg";
}

// ---------------------------------------------------------------------------
// browser-only: shrink and re-encode
// ---------------------------------------------------------------------------
/**
 * Make a phone photo ready for upload: rotation from the camera is applied by the browser
 * when it decodes the image, the longest side becomes at most 1600 px, and the result is a
 * JPEG without the camera's metadata. Small JPEG/PNG/WebP files are sent as they are (the
 * server removes their metadata).
 */
export async function preparePhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!bitmap) throw new Error(PHOTO_MESSAGES.prepare);
  try {
    if (!needsConversion(file, bitmap.width, bitmap.height)) return file;
    const size = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error(PHOTO_MESSAGES.prepare);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) throw new Error(PHOTO_MESSAGES.prepare);
    if (blob.size > TRADE_LIMITS.maxPhotoBytes) throw new Error(PHOTO_MESSAGES.size);
    return blob;
  } finally {
    bitmap.close();
  }
}
