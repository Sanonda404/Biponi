import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { ArrowLeft, ArrowRight, Camera, ImagePlus, Loader2, Play, Video, X } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { cn } from "../../lib/utils";
import type { MediaRules } from "../../lib/media-api";
import { checkPick, fill, formatSize, limitText } from "../../lib/media-rules";

export interface PendingMedia {
  id: string;
  file: File;
  kind: "image" | "video";
  /** Object URL for the preview (revoked when the item is removed). */
  preview: string;
  progress?: number;
  status?: "waiting" | "uploading" | "done" | "failed";
  error?: string | null;
}

let counter = 0;

/**
 * Choose optional photos and videos: drag and drop, the gallery or the camera. Shows each
 * choice before anything is uploaded, with remove and (for photos) reorder. Never required.
 */
export function MediaPicker({
  rules,
  value,
  onChange,
  disabled = false,
  busy = false,
}: {
  rules: MediaRules;
  value: PendingMedia[];
  onChange: (next: PendingMedia[]) => void;
  disabled?: boolean;
  busy?: boolean;
}) {
  const { t } = useLanguage();
  const id = useId();
  const files = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const recorder = useRef<HTMLInputElement>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const latest = useRef(value);
  latest.current = value;

  // Free the previews when the picker goes away.
  useEffect(() => () => latest.current.forEach((item) => URL.revokeObjectURL(item.preview)), []);

  const accept = [rules.accepts_images ? "image/jpeg,image/png,image/webp,image/heic,image/heif" : null,
    rules.accepts_videos ? "video/mp4,video/webm,video/quicktime" : null].filter(Boolean).join(",");
  const photos = value.filter((v) => v.kind === "image").length;
  const videos = value.filter((v) => v.kind === "video").length;
  const full = (!rules.accepts_images || photos >= rules.photos_left) && (!rules.accepts_videos || videos >= rules.videos_left);
  const locked = disabled || busy || !rules.can_edit;

  function add(list: FileList | File[] | null) {
    if (!list) return;
    const next = [...value];
    const errors: string[] = [];
    let chosen = { photos, videos };
    for (const file of Array.from(list)) {
      const check = checkPick(file, rules, chosen);
      if (check.error || !check.kind) {
        errors.push(`${file.name}: ${t(check.error ?? "")}`);
        continue;
      }
      next.push({ id: `m${++counter}`, file, kind: check.kind, preview: URL.createObjectURL(file), status: "waiting" });
      chosen = { photos: chosen.photos + (check.kind === "image" ? 1 : 0), videos: chosen.videos + (check.kind === "video" ? 1 : 0) };
    }
    setProblems(errors);
    onChange(next);
  }

  function remove(item: PendingMedia) {
    URL.revokeObjectURL(item.preview);
    onChange(value.filter((v) => v.id !== item.id));
  }

  function move(index: number, by: number) {
    const target = index + by;
    if (target < 0 || target >= value.length) return;
    const next = [...value];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    if (!locked) add(event.dataTransfer.files);
  }

  const hint = [
    rules.accepts_images ? fill(t("Up to {n} photos (JPEG, PNG or WebP)"), { n: rules.max_photos }) : null,
    rules.accepts_videos
      ? fill(t("{n} videos (MP4, MOV or WebM, up to {mb} MB and {limit} each)"), {
          n: rules.max_videos,
          mb: rules.video_max_mb,
          limit: t(limitText(rules.video_max_seconds)),
        })
      : null,
  ].filter(Boolean).join(" · ");

  return (
    <div className="space-y-3">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          if (!locked) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={cn(
          "rounded-lg border-2 border-dashed p-4 text-center transition-colors",
          over ? "border-primary bg-primary/5" : "border-border",
          locked && "opacity-60",
        )}
      >
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button type="button" variant="outline" disabled={locked || full} onClick={() => files.current?.click()}>
            <ImagePlus />
            {rules.accepts_images ? t("Add photos or videos") : t("Add a video")}
          </Button>
          {rules.accepts_images && (
            <Button type="button" variant="ghost" size="sm" disabled={locked || full} onClick={() => camera.current?.click()}>
              <Camera />
              {t("Take a photo")}
            </Button>
          )}
          {rules.accepts_videos && (
            <Button type="button" variant="ghost" size="sm" disabled={locked || full} onClick={() => recorder.current?.click()}>
              <Video />
              {t("Record a video")}
            </Button>
          )}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {t("Optional.")} {hint}. <span className="hidden sm:inline">{t("You can also drag files here.")}</span>
        </p>
        <input
          ref={files}
          id={`${id}-files`}
          type="file"
          multiple
          accept={accept}
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            add(event.target.files);
            event.target.value = "";
          }}
        />
        <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1}
          onChange={(event) => {
            add(event.target.files);
            event.target.value = "";
          }}
        />
        <input ref={recorder} type="file" accept="video/*" capture="environment" className="sr-only" tabIndex={-1}
          onChange={(event) => {
            add(event.target.files);
            event.target.value = "";
          }}
        />
      </div>

      {problems.length > 0 && (
        <ul className="space-y-1 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}

      {value.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label={t("Chosen photos and videos")}>
          {value.map((item, index) => (
            <li key={item.id} className="relative aspect-square overflow-hidden rounded-md border bg-muted">
              {item.kind === "image" ? (
                <img src={item.preview} alt={item.file.name} className="size-full object-cover" />
              ) : (
                <video src={item.preview} muted playsInline preload="metadata" className="size-full object-cover" />
              )}
              {item.kind === "video" && (
                <span className="absolute left-1 top-1 flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">
                  <Play className="size-3 fill-current" aria-hidden />
                  {formatSize(item.file.size)}
                </span>
              )}
              {item.status === "uploading" && (
                <span className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-black/60 px-1.5 py-1 text-[10px] text-white">
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                  <span className="h-1 flex-1 overflow-hidden rounded bg-white/30">
                    <span className="block h-full bg-white" style={{ width: `${Math.round((item.progress ?? 0) * 100)}%` }} />
                  </span>
                  {Math.round((item.progress ?? 0) * 100)}%
                </span>
              )}
              {item.status === "failed" && (
                <span className="absolute inset-x-0 bottom-0 bg-destructive/90 px-1.5 py-1 text-[10px] text-white">
                  {t(item.error ?? "Upload failed")}
                </span>
              )}
              {!busy && (
                <div className="absolute right-1 top-1 flex gap-1">
                  <Button type="button" size="icon" variant="secondary" className="size-6 rounded-full"
                    onClick={() => remove(item)} aria-label={`${t("Remove")} ${item.file.name}`}>
                    <X className="size-3.5" />
                  </Button>
                </div>
              )}
              {!busy && value.length > 1 && (
                <div className="absolute bottom-1 left-1 flex gap-1">
                  <Button type="button" size="icon" variant="secondary" className="size-6 rounded-full" disabled={index === 0}
                    onClick={() => move(index, -1)} aria-label={t("Move earlier")}>
                    <ArrowLeft className="size-3.5" />
                  </Button>
                  <Button type="button" size="icon" variant="secondary" className="size-6 rounded-full" disabled={index === value.length - 1}
                    onClick={() => move(index, 1)} aria-label={t("Move later")}>
                    <ArrowRight className="size-3.5" />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
