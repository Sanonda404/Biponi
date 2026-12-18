import { useState } from "react";
import { Apple, Bean, Carrot, Drumstick, Egg, Fish, Flame, Sprout, Wheat, type LucideIcon } from "lucide-react";
import { cn } from "../../lib/utils";
import type { CropCategory } from "../../lib/marketplace-types";

const CATEGORY_ICONS: Record<CropCategory, LucideIcon> = {
  vegetable: Carrot,
  fruit: Apple,
  grain: Wheat,
  pulse: Bean,
  spice: Flame,
  other: Sprout,
  fish: Fish,
  meat: Drumstick,
  egg: Egg,
};

export function CategoryIcon({ category, className }: { category: CropCategory | null | undefined; className?: string }) {
  const Icon = (category && CATEGORY_ICONS[category]) || Sprout;
  return <Icon aria-hidden="true" className={className} />;
}

/** Listing photo with a calm placeholder when there is none or it fails to load. */
export function ListingPhoto({
  url,
  alt,
  category,
  className,
}: {
  url: string | null | undefined;
  alt: string;
  category: CropCategory | null | undefined;
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  if (!url || failedUrl === url) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={cn("flex items-center justify-center bg-secondary/60 text-primary/50", className)}
      >
        <CategoryIcon category={category} className="size-12" />
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailedUrl(url)}
      className={cn("object-cover", className)}
    />
  );
}
