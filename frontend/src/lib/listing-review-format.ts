// Display helpers shared by the admin and district-agent listing review screens.
import type { PendingListingItem } from "../types/districtAgent";
import type { CropCategory } from "./marketplace-types";

const CATEGORIES: readonly CropCategory[] = ["vegetable", "fruit", "grain", "pulse", "spice", "other"];

/** The text in the reader's language, falling back to the other one; null when both are blank. */
export function pickName(language: string, en?: string | null, bn?: string | null): string | null {
  const first = language === "bn" ? bn || en : en || bn;
  return first && first.trim() ? first : null;
}

export function reviewCropName(item: PendingListingItem, language: string): string | null {
  return pickName(language, item.crop_name_en || item.crop?.en, item.crop_name_bn || item.crop?.bn);
}

/** "Union, Upazila, District" (the parts that are known, from the flat name fields). */
export function reviewPlace(item: PendingListingItem, language: string): string {
  return [
    pickName(language, item.union_name_en, item.union_name_bn),
    pickName(language, item.upazila_name_en, item.upazila_name_bn),
    pickName(language, item.district_name_en, item.district_name_bn),
  ]
    .filter(Boolean)
    .join(", ");
}

export function reviewCategory(item: PendingListingItem): CropCategory | null {
  const value = item.crop_category as CropCategory | null | undefined;
  return value && CATEGORIES.includes(value) ? value : null;
}

/** One attached photo or video, as every listing API returns it (media_type may be absent). */
export interface MediaLike {
  url: string;
  media_type?: string | null;
}

/** How many photos and videos are attached to the post (from the listing's own media). */
export function mediaCounts(item: { photos?: readonly MediaLike[] | null }): { photos: number; videos: number } {
  const media = item.photos ?? [];
  const videos = media.filter((m) => m.media_type === "video").length;
  return { photos: media.length - videos, videos };
}

/** The cover image: the server's cover photo, else the first photo that is not a video. */
export function reviewCover(item: { photo_url?: string | null; photos?: readonly MediaLike[] | null }): string | null {
  return item.photo_url ?? item.photos?.find((m) => m.media_type !== "video")?.url ?? null;
}

/** Crop, farmer, phone, union or upazila contains the text (case-insensitive; Bangla too). */
export function matchesPostSearch(item: PendingListingItem, text: string): boolean {
  const q = text.trim().toLowerCase();
  if (!q) return true;
  return [
    item.crop_name_en,
    item.crop_name_bn,
    item.farmer_name,
    item.farmer_phone,
    item.union_name_en,
    item.union_name_bn,
    item.upazila_name_en,
    item.upazila_name_bn,
  ].some((value) => value?.toLowerCase().includes(q));
}
