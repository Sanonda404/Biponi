import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { ArrowLeft, ArrowRight, ImagePlus, Loader2, RotateCcw, Star, Trash2, Upload, X } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { cn } from "../../lib/utils";
import { ApiError } from "../../lib/api";
import {
  PHOTO_MESSAGES,
  freeSlots,
  moveItem,
  photoApi,
  planSelection,
  precheckFile,
  preparePhoto,
  uploadName,
  type PhotoApi,
} from "../../lib/listing-photos";
import type { ListingPhoto } from "../../lib/marketplace-types";
import type { FarmerPhoto, UploadPolicy } from "../../lib/trade-types";
import { TRADE_LIMITS } from "../../lib/trade-types";

// selected: chosen and previewed, waiting for "Upload" (it can still be removed);
// queued -> preparing -> uploading: on its way; error: refused or failed (retry or remove).
type ItemState = "selected" | "queued" | "preparing" | "uploading" | "error";

interface QueueItem {
  key: string;
  file: File;
  preview: string | null;
  state: ItemState;
  progress: number;
  error: string | null;
  controller: AbortController | null;
}

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : "Something went wrong. Please try again.");
const isAbort = (err: unknown) => err instanceof DOMException && err.name === "AbortError";

/** FarmerListing.photos (ListingPhoto) or a photo list (FarmerPhoto), in display order. */
function asFarmerPhotos(photos: (FarmerPhoto | ListingPhoto)[] | undefined): FarmerPhoto[] | null {
  if (!photos) return null;
  return photos.map((photo, index) =>
    "position" in photo
      ? photo
      : { media_id: photo.media_id, url: photo.url, position: index, content_type: null, byte_size: null, created_at: null },
  );
}

function objectUrl(file: File): string | null {
  try {
    return typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null;
  } catch {
    return null;
  }
}

/**
 * Photos of one listing, for its farmer: choose several at once (or drag them in on a
 * desktop), check the previews and remove any before uploading, then upload them (each with
 * a progress bar), retry or cancel a failed / running upload, remove a saved photo, and
 * change the order (the first photo is the cover buyers see on cards).
 *
 * Uploads run one at a time through the backend, which checks ownership, type and size,
 * removes location and camera metadata, and never stores the same picture twice. A photo
 * appears in the saved list only after the server confirms it, so a failed, cancelled or
 * abandoned upload leaves nothing behind. Editing other listing fields never touches photos.
 *
 * Needs an existing listing: create the listing first, then show this with its id.
 */
export function ListingImageUploader({
  listingId,
  initialPhotos,
  initialPolicy,
  onChange,
  onActivityChange,
  api = photoApi,
  prepare = preparePhoto,
}: {
  listingId: string;
  /** Photos already loaded with the listing (FarmerListing.photos); fetched when omitted. */
  initialPhotos?: (FarmerPhoto | ListingPhoto)[];
  /** An upload policy already fetched; it is refreshed after every change anyway. */
  initialPolicy?: UploadPolicy;
  /** Called with the saved photos, in display order, after every change. */
  onChange?: (photos: FarmerPhoto[]) => void;
  /** Called when uploads start or finish, and when chosen photos wait for "Upload". */
  onActivityChange?: (activity: { uploading: boolean; waiting: number }) => void;
  api?: Pick<PhotoApi, "list" | "policy" | "upload" | "remove" | "reorder">;
  prepare?: (file: File) => Promise<Blob>;
}) {
  const { t } = useLanguage();
  const id = useId();
  const [photos, setPhotos] = useState<FarmerPhoto[] | null>(() => asFarmerPhotos(initialPhotos));
  const [policy, setPolicy] = useState<UploadPolicy | null>(initialPolicy ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyPhoto, setBusyPhoto] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const publish = useCallback((next: FarmerPhoto[]) => {
    setPhotos(next);
    onChangeRef.current?.(next);
  }, []);

  const refreshPolicy = useCallback(
    (signal?: AbortSignal) =>
      api.policy(listingId, signal).then(setPolicy, (err) => {
        if (!isAbort(err)) setLoadError(messageOf(err));
      }),
    [api, listingId],
  );

  // initial load: the upload authorization check and (if not given) the saved photos
  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    void refreshPolicy(controller.signal);
    if (!initialPhotos) {
      api.list(listingId, controller.signal).then(
        (list) => setPhotos(list.items),
        (err) => !isAbort(err) && setLoadError(messageOf(err)),
      );
    }
    return () => controller.abort();
    // initialPhotos is only a starting value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, listingId, refreshPolicy]);

  // leaving the page cancels running uploads and frees the previews
  useEffect(
    () => () => {
      for (const item of itemsRef.current) {
        item.controller?.abort();
        if (item.preview) URL.revokeObjectURL(item.preview);
      }
    },
    [],
  );

  const patch = (key: string, change: Partial<QueueItem>) =>
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)));

  const drop = useCallback((key: string) => {
    setItems((current) => {
      const item = current.find((i) => i.key === key);
      item?.controller?.abort();
      if (item?.preview) URL.revokeObjectURL(item.preview);
      return current.filter((i) => i.key !== key);
    });
  }, []);

  // one upload at a time, in the order chosen
  useEffect(() => {
    if (items.some((item) => item.state === "preparing" || item.state === "uploading")) return;
    const next = items.find((item) => item.state === "queued");
    if (!next) return;
    const controller = new AbortController();
    patch(next.key, { state: "preparing", controller, error: null, progress: 0 });
    (async () => {
      try {
        const blob = await prepare(next.file);
        if (controller.signal.aborted) return;
        if (blob.size > TRADE_LIMITS.maxPhotoBytes) throw new Error(PHOTO_MESSAGES.size);
        patch(next.key, { state: "uploading" });
        const result = await api.upload(listingId, blob, uploadName(blob.type || next.file.type), {
          signal: controller.signal,
          onProgress: (fraction) => patch(next.key, { progress: fraction }),
        });
        publish(result.photos.items);
        const more = itemsRef.current.some((item) => item.key !== next.key && item.state === "queued");
        if (!result.created) setNotice("This photo is already on the listing.");
        else if (!more) setNotice("Photos uploaded. They are saved on your listing.");
        drop(next.key);
        void refreshPolicy();
      } catch (err) {
        if (isAbort(err) || controller.signal.aborted) return;
        patch(next.key, { state: "error", error: messageOf(err), controller: null });
        if (err instanceof ApiError && (err.status === 409 || err.status === 503)) void refreshPolicy();
      }
    })();
  }, [items, api, listingId, prepare, publish, drop, refreshPolicy]);

  const saved = photos ?? [];
  const pending = items.filter((item) => item.state !== "error").length;
  const selected = items.filter((item) => item.state === "selected");
  const busy = items.some((item) => item.state === "queued" || item.state === "preparing" || item.state === "uploading");
  const activityRef = useRef(onActivityChange);
  activityRef.current = onActivityChange;
  useEffect(() => {
    activityRef.current?.({ uploading: busy, waiting: selected.length });
  }, [busy, selected.length]);
  const maxPhotos = policy?.max_photos ?? TRADE_LIMITS.maxPhotos;
  const slots = freeSlots(maxPhotos, saved.length, pending);
  const canUpload = Boolean(policy?.can_upload) && slots > 0;
  const frozen = policy?.reason === "This listing can no longer be changed.";

  /** Chosen or dropped files become previews; nothing is sent until "Upload". */
  function addFiles(files: File[]) {
    setNotice(null);
    setActionError(null);
    const plan = planSelection(files, slots);
    if (plan.full) setActionError(PHOTO_MESSAGES.full);
    const accepted: QueueItem[] = plan.items.map(({ file, problem }) => ({
      key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      file,
      preview: problem ? null : objectUrl(file),
      state: problem ? "error" : "selected",
      progress: 0,
      error: problem,
      controller: null,
    }));
    if (accepted.length) setItems((current) => [...current, ...accepted]);
  }

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = ""; // the same file can be chosen again after removing it
    addFiles(files);
  }

  function uploadSelected() {
    setNotice(null);
    setActionError(null);
    setItems((current) => current.map((item) => (item.state === "selected" ? { ...item, state: "queued" } : item)));
  }

  // drag and drop (desktop): the same checks as choosing
  const acceptsDrop = Boolean(policy?.can_upload) && !frozen;
  function onDragOver(event: DragEvent<HTMLElement>) {
    if (!acceptsDrop || !Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  }
  function onDragLeave(event: DragEvent<HTMLElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
  }
  function onDrop(event: DragEvent<HTMLElement>) {
    if (!acceptsDrop) return;
    event.preventDefault();
    setDragging(false);
    addFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  async function remove(photo: FarmerPhoto) {
    setBusyPhoto(photo.media_id);
    setActionError(null);
    setNotice(null);
    try {
      publish((await api.remove(listingId, photo.media_id)).items);
      void refreshPolicy();
    } catch (err) {
      setActionError(messageOf(err));
    } finally {
      setBusyPhoto(null);
    }
  }

  async function move(from: number, to: number) {
    const order = moveItem(saved, from, to);
    setBusyPhoto(saved[from].media_id);
    setActionError(null);
    const previous = saved;
    setPhotos(order); // optimistic; restored if the server refuses
    try {
      publish((await api.reorder(listingId, order.map((p) => p.media_id))).items);
    } catch (err) {
      setPhotos(previous);
      setActionError(messageOf(err));
    } finally {
      setBusyPhoto(null);
    }
  }

  if (photos === null || policy === null) {
    if (loadError)
      return (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {t(loadError)}
        </p>
      );
    return (
      <div role="status" aria-busy="true" aria-label={t("Loading photos…")} className="grid grid-cols-3 gap-2">
        <Skeleton className="aspect-square" />
        <Skeleton className="aspect-square" />
        <Skeleton className="aspect-square" />
      </div>
    );
  }

  return (
    <section
      className={cn("space-y-3 rounded-lg transition-colors", dragging && "bg-primary/5 ring-2 ring-primary ring-offset-2")}
      aria-labelledby={`${id}-title`}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      data-testid="photo-uploader"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`${id}-title`} className="text-sm font-medium">
          {t("Photos")}{" "}
          <span className="font-normal text-muted-foreground">
            ({t(`${saved.length} / ${maxPhotos}`)})
          </span>
        </h3>
        <p className="text-xs text-muted-foreground">{t("JPEG, PNG or WebP, up to 5 MB each. The first photo is the cover.")}</p>
      </div>

      {!policy.can_upload && policy.reason && !frozen && (
        <p role="status" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
          {t(policy.reason)}
        </p>
      )}
      {frozen && <p className="text-sm text-muted-foreground">{t("Photos of a cancelled listing are kept as they are.")}</p>}

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label={t("Saved photos")}>
        {saved.map((photo, index) => (
          <li key={photo.media_id} className="overflow-hidden rounded-lg border bg-card" data-testid="saved-photo">
            <div className="relative">
              <img src={photo.url} alt={t(`Photo ${index + 1}`)} className="aspect-square w-full object-cover" loading="lazy" />
              {index === 0 && (
                <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
                  <Star className="size-3" />
                  {t("Cover")}
                </span>
              )}
            </div>
            {!frozen && (
              <div className="flex items-center justify-between gap-1 p-1.5">
                <div className="flex gap-1">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    disabled={busyPhoto !== null || index === 0}
                    onClick={() => move(index, index - 1)}
                    aria-label={t(index === 1 ? "Make cover photo" : "Move earlier")}
                  >
                    <ArrowLeft />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    disabled={busyPhoto !== null || index === saved.length - 1}
                    onClick={() => move(index, index + 1)}
                    aria-label={t("Move later")}
                  >
                    <ArrowRight />
                  </Button>
                </div>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 text-destructive"
                  disabled={busyPhoto !== null}
                  onClick={() => remove(photo)}
                  aria-label={t("Remove photo")}
                >
                  {busyPhoto === photo.media_id ? <Loader2 className="animate-spin" /> : <Trash2 />}
                </Button>
              </div>
            )}
          </li>
        ))}

        {items.map((item) => (
          <li
            key={item.key}
            className={cn("overflow-hidden rounded-lg border bg-card", item.state === "error" && "border-destructive/60")}
            data-testid="upload-item"
            data-state={item.state}
          >
            <div className="relative">
              {item.preview ? (
                <img src={item.preview} alt="" className="aspect-square w-full object-cover opacity-70" />
              ) : (
                <div className="flex aspect-square w-full items-center justify-center bg-muted text-muted-foreground">
                  <ImagePlus className="size-8" />
                </div>
              )}
              {item.state === "selected" && (
                <span className="absolute inset-x-2 bottom-2 rounded bg-card/90 p-1.5 text-xs">{t("Ready to upload")}</span>
              )}
              {item.state !== "error" && item.state !== "selected" && (
                <div className="absolute inset-x-2 bottom-2 space-y-1 rounded bg-card/90 p-1.5 text-xs">
                  <p>{t(item.state === "uploading" ? "Uploading…" : item.state === "preparing" ? "Preparing…" : "Waiting…")}</p>
                  <div
                    role="progressbar"
                    aria-label={t("Upload progress")}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(item.progress * 100)}
                    className="h-1.5 overflow-hidden rounded bg-muted"
                  >
                    <div className="h-full bg-primary transition-[width]" style={{ width: `${Math.round(item.progress * 100)}%` }} />
                  </div>
                </div>
              )}
            </div>
            <div className="space-y-1 p-1.5">
              {item.error && (
                <p role="alert" className="text-xs text-destructive">
                  {t(item.error)}
                </p>
              )}
              <div className="flex justify-end gap-1">
                {item.state === "error" && precheckFile(item.file) === null && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => patch(item.key, { state: "queued", error: null })}
                    disabled={!policy.can_upload}
                  >
                    <RotateCcw />
                    {t("Retry")}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => drop(item.key)}
                  aria-label={t(item.state === "error" || item.state === "selected" ? "Remove this photo" : "Cancel this upload")}
                >
                  <X />
                  {t(item.state === "error" || item.state === "selected" ? "Remove" : "Cancel")}
                </Button>
              </div>
            </div>
          </li>
        ))}

        {canUpload && (
          <li>
            <label
              htmlFor={`${id}-input`}
              className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed bg-card p-3 text-center text-sm text-muted-foreground transition-colors hover:border-primary hover:text-primary focus-within:border-primary"
            >
              <ImagePlus className="size-7" />
              <span className="font-medium">{t("Add photos")}</span>
              <span className="hidden text-xs md:block">{t("or drag them here")}</span>
              <span className="text-xs">
                {t("Photos left")}: {t(String(slots))}
              </span>
            </label>
            <input
              id={`${id}-input`}
              type="file"
              accept="image/*"
              multiple
              onChange={choose}
              className="sr-only"
            />
          </li>
        )}
      </ul>

      {selected.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 p-2">
          <p className="text-xs text-muted-foreground">
            {t("Check the photos, remove any you do not want, then upload.")}
          </p>
          <Button type="button" size="sm" onClick={uploadSelected} disabled={!policy.can_upload || busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Upload />}
            {t(selected.length === 1 ? "Upload 1 photo" : `Upload ${selected.length} photos`)}
          </Button>
        </div>
      )}
      {busy && (
        <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          {t("Uploading photos… Keep this window open.")}
        </p>
      )}

      {saved.length === 0 && items.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("No photos yet. Listings with photos get more offers.")}</p>
      )}
      {notice && (
        <p role="status" className="text-sm text-primary">
          {t(notice)}
        </p>
      )}
      {actionError && (
        <p role="alert" className="text-sm text-destructive">
          {t(actionError)}
        </p>
      )}
    </section>
  );
}
