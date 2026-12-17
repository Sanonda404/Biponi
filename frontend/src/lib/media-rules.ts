/**
 * Pure rules for photos, videos and voice messages (tested without a browser). The server
 * checks everything again (type from the file's bytes, size, length); these only give a fast,
 * clear answer before an upload starts, so nothing is ever rejected silently.
 */
import type { MediaKind, MediaRules } from "./media-api";

/** What the server accepts (backend/src/services/media_files.py). */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
/** Phones send HEIC or very large JPEGs: they are converted to JPEG on the device first. */
export const CONVERTIBLE_IMAGE = /^image\//;
export const RAW_PHOTO_LIMIT = 25 * 1024 * 1024; // before conversion on the device

/** Defaults shown before the server's rules arrive (same values as backend MediaLimits). */
export const DEFAULT_RULES: MediaRules = {
  storage_available: true,
  accepts_images: true,
  accepts_videos: true,
  photos_left: 6,
  videos_left: 2,
  max_photos: 6,
  max_videos: 2,
  image_max_mb: 5,
  video_max_mb: 50,
  audio_max_mb: 10,
  video_max_seconds: 180,
  voice_max_seconds: 300,
  can_edit: true,
  reason: null,
};

export const MEDIA_TEXT = {
  notMedia: "Choose a photo (JPEG, PNG or WebP) or a video (MP4, MOV or WebM).",
  noPhotos: "Photos are added in the listing's photo step. Add a video here.",
  photoTooBig: "This photo is too large (over 25 MB).",
  videoTooBig: "Each video can be at most {mb} MB.",
  videoTooLong: "Each video can be at most {limit}.",
  tooManyPhotos: "You can add at most {n} photos.",
  tooManyVideos: "You can add at most {n} videos.",
};

export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ""));
}

/** image / video for a chosen file (by its declared type; the server checks the bytes). */
export function classifyFile(file: { type: string; name?: string }): "image" | "video" | null {
  const type = (file.type || "").toLowerCase();
  if (VIDEO_TYPES.includes(type)) return "video";
  if (type.startsWith("video/")) return null;
  if (CONVERTIBLE_IMAGE.test(type)) return "image";
  // Some Android galleries send no type: fall back to the extension.
  const ext = (file.name ?? "").toLowerCase().split(".").pop() ?? "";
  if (["jpg", "jpeg", "png", "webp", "heic", "heif"].includes(ext)) return "image";
  if (["mp4", "mov", "webm", "m4v"].includes(ext)) return "video";
  return null;
}

export interface PickCheck {
  kind: "image" | "video" | null;
  error: string | null;
}

/** One file against the rules and what is already chosen. */
export function checkPick(
  file: { type: string; size: number; name?: string },
  rules: Pick<MediaRules, "accepts_images" | "video_max_mb" | "photos_left" | "videos_left">,
  chosen: { photos: number; videos: number },
): PickCheck {
  const kind = classifyFile(file);
  if (!kind) return { kind, error: MEDIA_TEXT.notMedia };
  if (kind === "image") {
    if (!rules.accepts_images) return { kind, error: MEDIA_TEXT.noPhotos };
    if (file.size > RAW_PHOTO_LIMIT) return { kind, error: MEDIA_TEXT.photoTooBig };
    if (chosen.photos >= rules.photos_left) return { kind, error: fill(MEDIA_TEXT.tooManyPhotos, { n: rules.photos_left }) };
    return { kind, error: null };
  }
  if (file.size > rules.video_max_mb * 1024 * 1024) return { kind, error: fill(MEDIA_TEXT.videoTooBig, { mb: rules.video_max_mb }) };
  if (chosen.videos >= rules.videos_left) return { kind, error: fill(MEDIA_TEXT.tooManyVideos, { n: rules.videos_left }) };
  return { kind, error: null };
}

/** "1 minute", "3 minutes", "45 seconds". */
export function limitText(seconds: number): string {
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  }
  return `${seconds} seconds`;
}

/** 0:07, 1:05, 12:00 (never negative or NaN). */
export function formatDuration(seconds: number | null | undefined): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds ?? NaN) ? (seconds as number) : 0));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

/** 1.2 MB, 640 KB. */
export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// ---------------------------------------------------------------------------
// voice recording
// ---------------------------------------------------------------------------
/** Formats MediaRecorder may produce, best first; all are accepted by the server. */
export const RECORDER_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4", "audio/aac"];

export function pickRecorderType(isTypeSupported: ((type: string) => boolean) | undefined): string | null {
  if (!isTypeSupported) return null;
  return RECORDER_TYPES.find((type) => {
    try {
      return isTypeSupported(type);
    } catch {
      return false;
    }
  }) ?? null;
}

export function audioFileName(type: string): string {
  if (type.includes("ogg")) return "voice.ogg";
  if (type.includes("mp4") || type.includes("aac")) return "voice.m4a";
  return "voice.webm";
}

export const VOICE_TEXT = {
  unsupported: "Voice messages cannot be recorded in this browser. You can still type a message.",
  insecure: "Voice recording needs a secure (https) connection.",
  denied: "Microphone permission was not given. Allow it in your browser settings to record, or type a message.",
  noMic: "No microphone was found on this device.",
  busy: "The microphone is being used by another app. Close it and try again.",
  failed: "The recording could not start. Please try again.",
  tooShort: "The recording is too short. Hold on a little longer.",
};

/** A user-facing message for a getUserMedia / MediaRecorder failure. */
export function microphoneError(error: unknown): string {
  const name = typeof error === "object" && error !== null && "name" in error ? String((error as { name: unknown }).name) : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return VOICE_TEXT.denied;
    case "NotFoundError":
    case "DevicesNotFoundError":
      return VOICE_TEXT.noMic;
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return VOICE_TEXT.busy;
    case "SecurityError":
      return VOICE_TEXT.insecure;
    case "NotSupportedError":
      return VOICE_TEXT.unsupported;
    default:
      return VOICE_TEXT.failed;
  }
}

/** Can this browser record at all? (No permission is asked by this check.) */
export function recordingSupport(env: {
  isSecureContext?: boolean;
  hasGetUserMedia: boolean;
  hasMediaRecorder: boolean;
}): string | null {
  if (env.isSecureContext === false) return VOICE_TEXT.insecure;
  if (!env.hasGetUserMedia || !env.hasMediaRecorder) return VOICE_TEXT.unsupported;
  return null;
}

/** The app's own id for one send (a retry reuses it, so the server never posts it twice). */
export function newClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export type { MediaKind };
