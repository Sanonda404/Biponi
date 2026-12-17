/**
 * Upload chosen photos and videos to a post, one at a time, with progress and cancel.
 * Photos are prepared on the device first (rotation applied, at most 1600 px, metadata gone);
 * videos get a poster image and their length from the device. A failed file is reported and
 * the others continue; nothing half-uploaded is ever attached (the server records a file only
 * once it is fully stored).
 */
import { ApiError } from "./api";
import { mediaApi, type MediaRules, type PostKind, type PostMedia } from "./media-api";
import { videoPoster } from "./media-capture";
import { fill, limitText } from "./media-rules";
import { preparePhoto } from "./listing-photos";
import type { PendingMedia } from "../components/media/MediaPicker";

export interface UploadReport {
  latest: PostMedia | null;
  failed: { id: string; error: string }[];
  cancelled: boolean;
}

export async function uploadPending(
  kind: PostKind,
  postId: string,
  items: PendingMedia[],
  rules: Pick<MediaRules, "video_max_seconds">,
  hooks: {
    onItem: (id: string, patch: Partial<PendingMedia>) => void;
    signal?: AbortSignal;
  },
): Promise<UploadReport> {
  let latest: PostMedia | null = null;
  const failed: { id: string; error: string }[] = [];
  for (const item of items) {
    if (hooks.signal?.aborted) return { latest, failed, cancelled: true };
    if (item.status === "done") continue;
    hooks.onItem(item.id, { status: "uploading", progress: 0, error: null });
    try {
      if (item.kind === "image") {
        const blob = await preparePhoto(item.file);
        latest = await mediaApi.add(kind, postId, "image", { file: blob, fileName: "photo.jpg" }, {
          signal: hooks.signal,
          onProgress: (p) => hooks.onItem(item.id, { progress: p }),
        });
      } else {
        const { poster, duration } = await videoPoster(item.file);
        if (duration !== null && duration > rules.video_max_seconds) {
          throw new Error(fill("Each video can be at most {limit}.", { limit: limitText(rules.video_max_seconds) }));
        }
        latest = await mediaApi.add(kind, postId, "video",
          { file: item.file, fileName: item.file.name || "video.mp4", poster, duration }, {
            signal: hooks.signal,
            onProgress: (p) => hooks.onItem(item.id, { progress: p }),
          });
      }
      hooks.onItem(item.id, { status: "done", progress: 1 });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        hooks.onItem(item.id, { status: "waiting", progress: 0 });
        return { latest, failed, cancelled: true };
      }
      const message = error instanceof ApiError || error instanceof Error ? error.message : "Upload failed";
      failed.push({ id: item.id, error: message });
      hooks.onItem(item.id, { status: "failed", error: message });
    }
  }
  return { latest, failed, cancelled: false };
}
