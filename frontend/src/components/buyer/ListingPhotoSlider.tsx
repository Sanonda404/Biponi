import { memo, useCallback, useEffect, useMemo, useState, type TouchEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../../lib/utils";
import type { CropCategory, ListingPhoto as ListingPhotoItem } from "../../lib/marketplace-types";
import { ListingPhoto } from "./ListingPhoto";

export const ListingPhotoSlider = memo(function ListingPhotoSlider({
  coverUrl,
  photos,
  alt,
  category,
  className,
}: {
  coverUrl: string | null | undefined;
  photos?: ListingPhotoItem[];
  alt: string;
  category: CropCategory | null | undefined;
  className?: string;
}) {
  const slides = useMemo(() => {
    const urls: string[] = [];
    const seen = new Set<string>();
    const add = (u: string | null | undefined) => {
      if (u && !seen.has(u)) {
        seen.add(u);
        urls.push(u);
      }
    };
    add(coverUrl);
    for (const p of photos ?? []) {
      if (!p.media_type || p.media_type === "photo") add(p.url);
    }
    return urls;
  }, [coverUrl, photos]);

  const [index, setIndex] = useState(0);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);

  useEffect(() => {
    setIndex(0);
  }, [slides]);

  const count = slides.length;
  const go = useCallback(
    (delta: number) => {
      if (count <= 1) return;
      setIndex((prev) => (prev + delta + count) % count);
    },
    [count],
  );

  if (count <= 1) {
    return <ListingPhoto url={slides[0] ?? coverUrl} alt={alt} category={category} className={className} />;
  }

  const onTouchStart = (e: TouchEvent) => setTouchStartX(e.touches[0]?.clientX ?? null);
  const onTouchEnd = (e: TouchEvent) => {
    if (touchStartX === null) return;
    const dx = (e.changedTouches[0]?.clientX ?? touchStartX) - touchStartX;
    setTouchStartX(null);
    if (Math.abs(dx) > 36) go(dx < 0 ? 1 : -1);
  };

  return (
    <div className="relative overflow-hidden" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div
        className="flex transition-transform duration-300 ease-out will-change-transform"
        style={{ transform: `translate3d(-${index * 100}%, 0, 0)` }}
      >
        {slides.map((src, i) => (
          <ListingPhoto
            key={src}
            url={src}
            alt={`${alt} (${i + 1}/${count})`}
            category={category}
            className={cn("w-full shrink-0", className)}
          />
        ))}
      </div>

      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          go(-1);
        }}
        aria-label="Previous photo"
        className="absolute left-2 top-1/2 z-10 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-background/90 text-foreground shadow-sm backdrop-blur-xs transition hover:bg-background"
      >
        <ChevronLeft className="size-4" />
      </button>

      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          go(1);
        }}
        aria-label="Next photo"
        className="absolute right-2 top-1/2 z-10 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-background/90 text-foreground shadow-sm backdrop-blur-xs transition hover:bg-background"
      >
        <ChevronRight className="size-4" />
      </button>

      <div className="pointer-events-none absolute bottom-2 left-1/2 z-10 flex -translate-x-1/2 gap-1.5 rounded-full bg-background/80 px-2 py-1 backdrop-blur-xs">
        {slides.map((src, i) => (
          <span
            key={src}
            className={cn(
              "h-1.5 rounded-full transition-all",
              i === index ? "w-4 bg-primary" : "w-1.5 bg-foreground/35",
            )}
          />
        ))}
      </div>
    </div>
  );
});