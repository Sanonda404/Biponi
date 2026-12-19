import { useRef, useState } from "react";
import { Images, Loader2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { ActionError } from "../trade/TradeBits";
import { useLiveResource } from "../../hooks/use-live-resource";
import { mediaApi, mediaSrc, type MediaItem, type PostKind } from "../../lib/media-api";
import { cn } from "../../lib/utils";
import { uploadPending } from "../../lib/media-upload";
import { MediaGallery } from "./MediaViewer";
import { MediaPicker, type PendingMedia } from "./MediaPicker";

/** A post's photos and videos, read-only (shown to everyone; nothing when there are none). */
export function PostMediaGallery({ kind, postId, title }: { kind: PostKind; postId: string; title?: string }) {
  const { t } = useLanguage();
  const resource = useLiveResource(`post-media-${kind}-${postId}`, (signal) => mediaApi.list(kind, postId, signal));
  if (resource.state.status !== "success" || resource.state.data.items.length === 0) return null;
  return (
    <div className="space-y-2">
      {title && (
        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <Images className="size-4" aria-hidden />
          {t(title)} ({t(String(resource.state.data.items.length))})
        </p>
      )}
      <MediaGallery items={resource.state.data.items} />
    </div>
  );
}

/** A post card's thumbnail: its first photo (or a video's poster), with the count; nothing if none. */
export function PostMediaThumb({ kind, postId, className }: { kind: PostKind; postId: string; className?: string }) {
  const { t } = useLanguage();
  const resource = useLiveResource(`post-media-${kind}-${postId}`, (signal) => mediaApi.list(kind, postId, signal));
  if (resource.state.status !== "success") return null;
  const items = resource.state.data.items;
  const first = items.find((m) => m.kind === "image") ?? items.find((m) => m.kind === "video" && m.poster_url);
  if (!first) return null;
  const src = mediaSrc(first.kind === "image" ? first.url : first.poster_url);
  if (!src) return null;
  return (
    <div className={cn("relative size-20 shrink-0 overflow-hidden rounded-xl border bg-muted sm:size-24", className)}>
      <img src={src} alt={t("Photo")} loading="lazy" className="size-full object-cover" />
      {items.length > 1 && (
        <span className="absolute bottom-1 right-1 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-semibold text-white">
          +{t(String(items.length - 1))}
        </span>
      )}
    </div>
  );
}

/**
 * A post's photos and videos (a listing's videos, a buy request's photos and videos): everyone
 * who can see the post sees them; its owner can add, remove and reorder them. Optional: an
 * empty section says so and never blocks anything.
 */
export function PostMediaSection({
  kind,
  postId,
  title,
  hideWhenEmpty = false,
}: {
  kind: PostKind;
  postId: string;
  title?: string;
  /** For people who cannot add media: show nothing when there is nothing to see. */
  hideWhenEmpty?: boolean;
}) {
  const { t } = useLanguage();
  const resource = useLiveResource(`post-media-${kind}-${postId}`, (signal) => mediaApi.list(kind, postId, signal));
  const [pending, setPending] = useState<PendingMedia[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  if (resource.state.status === "loading") return hideWhenEmpty ? null : <Skeleton className="h-24 w-full" />;
  if (resource.state.status === "error") {
    if (hideWhenEmpty) return null;
    return <ActionError message={resource.state.error.message} />;
  }
  const { items, rules } = resource.state.data;
  if (hideWhenEmpty && items.length === 0 && !rules.can_edit) return null;

  async function upload() {
    if (!pending.length) return;
    setUploading(true);
    setError(null);
    abort.current = new AbortController();
    const report = await uploadPending(kind, postId, pending, rules, {
      signal: abort.current.signal,
      onItem: (id, patch) => setPending((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item))),
    });
    if (report.latest) resource.setData(report.latest);
    setPending((list) => {
      list.filter((item) => item.status === "done").forEach((item) => URL.revokeObjectURL(item.preview));
      return list.filter((item) => item.status !== "done");
    });
    setUploading(false);
    if (report.cancelled) toast.message(t("Upload cancelled."));
    else if (report.failed.length) setError(t("Some files could not be uploaded. Remove them or try again."));
    else toast.success(t("Photos and videos added."));
    resource.refresh();
  }

  async function remove(item: MediaItem) {
    setBusyId(item.asset_id);
    setError(null);
    try {
      resource.setData(await mediaApi.remove(kind, postId, item.asset_id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove it.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="space-y-3" aria-label={title ? t(title) : t("Photos and videos")}>
      {title && (
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Images className="size-4 text-primary" aria-hidden />
          {t(title)}
        </h3>
      )}
      {items.length > 0 ? (
        <MediaGallery items={items} onDelete={rules.can_edit ? remove : undefined} busyId={busyId} />
      ) : (
        !rules.can_edit && <p className="text-sm text-muted-foreground">{t("No photos or videos.")}</p>
      )}
      {rules.can_edit && (
        <div className="space-y-2">
          <MediaPicker rules={rules} value={pending} onChange={setPending} busy={uploading} />
          {pending.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={upload} disabled={uploading}>
                {uploading ? <Loader2 className="animate-spin" /> : <Upload />}
                {uploading ? t("Uploading…") : t("Upload")}
              </Button>
              {uploading && (
                <Button type="button" variant="outline" onClick={() => abort.current?.abort()}>
                  <X />
                  {t("Cancel upload")}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {!rules.can_edit && rules.reason && items.length === 0 && rules.storage_available === false && (
        <p className="text-xs text-muted-foreground">{t(rules.reason)}</p>
      )}
      <ActionError message={error} />
    </section>
  );
}
