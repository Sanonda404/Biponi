import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Pause, Play, Video as VideoIcon } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { cn } from "../../lib/utils";
import { mediaSrc, type MediaItem } from "../../lib/media-api";
import { formatDuration } from "../../lib/media-rules";

/** A photo in a larger view (with previous / next and download) or a video playing. */
export function MediaViewer({
  items,
  index,
  onIndex,
  onClose,
}: {
  items: MediaItem[];
  index: number | null;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const item = index === null ? null : items[index] ?? null;
  const many = items.length > 1;

  useEffect(() => {
    if (index === null || !many) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") onIndex((index + 1) % items.length);
      if (event.key === "ArrowLeft") onIndex((index - 1 + items.length) % items.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, items.length, many, onIndex]);

  return (
    <Dialog open={item !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-4xl gap-3 p-3 sm:p-4">
        <DialogTitle className="sr-only">{item?.kind === "video" ? t("Video") : t("Photo")}</DialogTitle>
        <DialogDescription className="sr-only">
          {many && index !== null ? `${index + 1} / ${items.length}` : t("Photo")}
        </DialogDescription>
        {item && (
          <div className="relative flex min-h-[40vh] items-center justify-center rounded-md bg-black/90">
            {item.kind === "video" ? (
              // preload="metadata": only the first bytes are fetched until the person presses play.
              <video
                key={item.asset_id}
                src={mediaSrc(item.url)}
                poster={mediaSrc(item.poster_url)}
                controls
                autoPlay
                playsInline
                preload="metadata"
                className="max-h-[75vh] w-full rounded-md"
              />
            ) : (
              <img
                key={item.asset_id}
                src={mediaSrc(item.url)}
                alt={t("Photo")}
                className="max-h-[75vh] w-auto max-w-full rounded-md object-contain"
              />
            )}
            {many && index !== null && (
              <>
                <Button
                  type="button"
                  size="icon"
                  variant="secondary"
                  className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full"
                  onClick={() => onIndex((index - 1 + items.length) % items.length)}
                  aria-label={t("Previous")}
                >
                  <ChevronLeft />
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="secondary"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full"
                  onClick={() => onIndex((index + 1) % items.length)}
                  aria-label={t("Next")}
                >
                  <ChevronRight />
                </Button>
              </>
            )}
          </div>
        )}
        {item && (
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{many && index !== null ? `${t(String(index + 1))} / ${t(String(items.length))}` : null}</span>
            <Button asChild size="sm" variant="outline">
              <a href={mediaSrc(item.download_url)} download>
                <Download />
                {t("Download")}
              </a>
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A grid of photos and videos; a photo opens larger, a video opens and plays. */
export function MediaGallery({
  items,
  onDelete,
  busyId,
  className,
}: {
  items: MediaItem[];
  onDelete?: (item: MediaItem) => void;
  busyId?: string | null;
  className?: string;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState<number | null>(null);
  if (items.length === 0) return null;
  return (
    <>
      <ul className={cn("grid grid-cols-3 gap-2 sm:grid-cols-4", className)}>
        {items.map((item, i) => (
          <li key={item.asset_id} className="group relative aspect-square overflow-hidden rounded-md border bg-muted">
            <button
              type="button"
              className="block size-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setOpen(i)}
              aria-label={item.kind === "video" ? t("Play video") : t("Open photo")}
            >
              {item.kind === "video" ? (
                item.poster_url ? (
                  <img src={mediaSrc(item.poster_url)} alt="" loading="lazy" className="size-full object-cover" />
                ) : (
                  <span className="flex size-full items-center justify-center text-muted-foreground">
                    <VideoIcon className="size-8" aria-hidden />
                  </span>
                )
              ) : (
                <img src={mediaSrc(item.url)} alt={t("Photo")} loading="lazy" className="size-full object-cover" />
              )}
              {item.kind === "video" && (
                <span className="absolute inset-0 flex items-center justify-center">
                  <span className="flex items-center gap-1 rounded-full bg-black/60 px-2 py-1 text-xs font-medium text-white">
                    <Play className="size-3.5 fill-current" aria-hidden />
                    {item.duration_seconds ? formatDuration(item.duration_seconds) : t("Video")}
                  </span>
                </span>
              )}
            </button>
            {onDelete && item.can_delete && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="absolute right-1 top-1 h-7 px-2 text-xs opacity-90"
                disabled={busyId === item.asset_id}
                onClick={() => onDelete(item)}
              >
                {t("Remove")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <MediaViewer items={items} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
    </>
  );
}

/** Play / pause, progress and length for a voice message. */
export function VoicePlayer({ src, duration, tone = "muted" }: { src: string; duration: number | null; tone?: "muted" | "primary" }) {
  const { t } = useLanguage();
  const [audio] = useState(() => (typeof Audio === "undefined" ? null : new Audio()));
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!audio) return;
    audio.preload = "none"; // nothing is downloaded until play is pressed
    audio.src = src;
    const onTime = () => setPosition(audio.currentTime);
    const onEnd = () => {
      setPlaying(false);
      setPosition(0);
    };
    const onError = () => {
      setPlaying(false);
      setFailed(true);
    };
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("ended", onEnd);
    audio.addEventListener("error", onError);
    return () => {
      audio.pause();
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("ended", onEnd);
      audio.removeEventListener("error", onError);
    };
  }, [audio, src]);

  const total = duration ?? 0;
  const pct = total > 0 ? Math.min(100, (position / total) * 100) : 0;

  async function toggle() {
    if (!audio) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
      return;
    }
    try {
      setFailed(false);
      await audio.play();
      setPlaying(true);
    } catch {
      setFailed(true);
    }
  }

  const primary = tone === "primary";
  return (
    <div className="flex min-w-[12rem] items-center gap-2">
      <Button
        type="button"
        size="icon"
        variant={primary ? "secondary" : "default"}
        className="size-9 shrink-0 rounded-full"
        onClick={toggle}
        aria-label={playing ? t("Pause") : t("Play voice message")}
      >
        {playing ? <Pause /> : <Play className="fill-current" />}
      </Button>
      <div className="flex-1 space-y-1">
        <div
          className={cn("h-1.5 overflow-hidden rounded-full", primary ? "bg-primary-foreground/30" : "bg-muted")}
          role="progressbar"
          aria-label={t("Voice message")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
        >
          <div className={cn("h-full rounded-full", primary ? "bg-primary-foreground" : "bg-primary")} style={{ width: `${pct}%` }} />
        </div>
        <p className={cn("text-[11px] tabular-nums", primary ? "text-primary-foreground/80" : "text-muted-foreground")}>
          {failed ? t("This voice message could not be played.") : `${formatDuration(position)} / ${formatDuration(total)}`}
        </p>
      </div>
    </div>
  );
}
