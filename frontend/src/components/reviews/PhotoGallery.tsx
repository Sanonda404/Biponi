// Review photos: thumbnails that open a full-size viewer (keyboard: arrows move, Esc closes).
import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import type { ReviewPhoto } from "../../lib/review-types";

export function PhotoGallery({ photos, label }: { photos: readonly ReviewPhoto[]; label: string }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState<number | null>(null);
  if (photos.length === 0) return null;
  const sorted = [...photos].sort((a, b) => a.position - b.position);
  const current = open === null ? null : sorted[open];
  const move = (step: number) => setOpen((i) => (i === null ? i : (i + step + sorted.length) % sorted.length));

  return (
    <>
      <ul className="flex flex-wrap gap-2" aria-label={t("Review photos")}>
        {sorted.map((photo, i) => (
          <li key={photo.media_id}>
            <button
              type="button"
              onClick={() => setOpen(i)}
              className="block overflow-hidden rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={t(`Open photo ${i + 1}/${sorted.length}`)}
            >
              <img
                src={photo.url}
                alt=""
                loading="lazy"
                className="size-20 object-cover transition-transform hover:scale-105 sm:size-24"
              />
            </button>
          </li>
        ))}
      </ul>
      <Dialog open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent
          className="max-w-3xl p-3 sm:p-4"
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") move(1);
            if (event.key === "ArrowLeft") move(-1);
          }}
        >
          <DialogTitle className="pr-8 text-base">{label}</DialogTitle>
          <DialogDescription className="sr-only">{t("Full-size review photo")}</DialogDescription>
          {current && (
            <figure className="space-y-2">
              <img
                src={current.url}
                alt={t(`Photo ${(open ?? 0) + 1}/${sorted.length}`)}
                className="max-h-[70vh] w-full rounded-md bg-muted object-contain"
              />
              <figcaption className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                <span aria-live="polite">{t(`Photo ${(open ?? 0) + 1}/${sorted.length}`)}</span>
                {sorted.length > 1 && (
                  <span className="flex gap-1">
                    <Button variant="outline" size="sm" onClick={() => move(-1)}>
                      <ChevronLeft />
                      <span className="sr-only sm:not-sr-only">{t("Previous")}</span>
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => move(1)}>
                      <span className="sr-only sm:not-sr-only">{t("Next")}</span>
                      <ChevronRight />
                    </Button>
                  </span>
                )}
              </figcaption>
            </figure>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
