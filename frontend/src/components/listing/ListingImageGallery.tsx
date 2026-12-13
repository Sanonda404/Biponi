import { useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import type { CropCategory, MediaType } from "../../lib/marketplace-types";
import { ListingPhoto } from "../buyer/ListingPhoto";

export interface GalleryItem {
  media_id: string;
  url: string;
  media_type?: MediaType | null;
}

/**
 * Photo gallery for a listing: the large current photo, previous / next buttons (and the
 * arrow keys), and thumbnails. The first photo is the cover. With no photos it shows the
 * crop category placeholder, so a listing never looks broken.
 */
export function ListingImageGallery({
  photos,
  alt,
  category,
  className,
}: {
  photos: GalleryItem[];
  alt: string;
  category: CropCategory | null | undefined;
  className?: string;
}) {
  const { t } = useLanguage();
  const [index, setIndex] = useState(0);
  const count = photos.length;
  const safeIndex = count ? Math.min(index, count - 1) : 0;
  const current = photos[safeIndex] ?? null;
  const go = (next: number) => count && setIndex((next + count) % count);

  function onKeyDown(event: KeyboardEvent) {
    if (count < 2) return;
    if (event.key === "ArrowRight") go(safeIndex + 1);
    else if (event.key === "ArrowLeft") go(safeIndex - 1);
    else return;
    event.preventDefault();
  }

  return (
    <div className={cn("space-y-3", className)} aria-roledescription={t("gallery")}>
      <div className="relative overflow-hidden rounded-lg border bg-card" tabIndex={count > 1 ? 0 : -1} onKeyDown={onKeyDown}>
        {current?.media_type === "video" ? (
          <video src={current.url} controls preload="metadata" className="aspect-4/3 w-full bg-black object-contain">
            <track kind="captions" />
          </video>
        ) : (
          <ListingPhoto url={current?.url ?? null} alt={alt} category={category} className="aspect-4/3 w-full" />
        )}
        {count > 1 && (
          <>
            <button
              type="button"
              onClick={() => go(safeIndex - 1)}
              aria-label={t("Previous photo")}
              className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-card/90 p-1.5 shadow hover:bg-card"
            >
              <ChevronLeft className="size-5" />
            </button>
            <button
              type="button"
              onClick={() => go(safeIndex + 1)}
              aria-label={t("Next photo")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-card/90 p-1.5 shadow hover:bg-card"
            >
              <ChevronRight className="size-5" />
            </button>
            <span className="absolute bottom-2 right-2 rounded bg-card/90 px-2 py-0.5 text-xs font-medium" aria-live="polite">
              {t(`${safeIndex + 1} / ${count}`)}
            </span>
          </>
        )}
      </div>
      {count > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label={t("Listing photos")}>
          {photos.map((photo, i) => (
            <button
              key={photo.media_id}
              type="button"
              onClick={() => setIndex(i)}
              aria-label={t(`Show photo ${i + 1}`)}
              aria-pressed={i === safeIndex}
              className={cn(
                "size-16 shrink-0 overflow-hidden rounded-md border-2",
                i === safeIndex ? "border-primary" : "border-transparent",
              )}
            >
              {photo.media_type === "video" ? (
                <span className="flex size-full items-center justify-center bg-muted text-xs">{t("Video")}</span>
              ) : (
                <ListingPhoto url={photo.url} alt="" category={category} className="size-full [&_svg]:size-6" />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
