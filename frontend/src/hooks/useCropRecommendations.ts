import { useEffect, useMemo, useState } from "react";
import type { CropCategory } from "../lib/marketplace-types";

export type CropDefaultUnit = "kg" | "maund" | "piece" | string;

export interface Crop {
  crop_id: number;
  name_en: string;
  name_bn: string;
  category?: CropCategory | null;
  default_unit?: CropDefaultUnit | null;
  season_start_month?: number | null;
  season_end_month?: number | null;
  perishability_days?: number | null;
}

export interface CropRecommendation {
  crop: Crop;
  score: number;
  matchedIn: "en" | "bn" | "season";
  isInSeason: boolean;
}

export type ListCropsFn = (params?: unknown, signal?: AbortSignal) => Promise<Crop[]>;

/** Common Banglish (romanized Bangla) aliases mapped to canonical English/Bangla keywords. */
const BANGLISH_ALIASES: Record<string, string[]> = {
  alu: ["potato", "আলু"],
  peyaj: ["onion", "পেঁয়াজ", "পেয়াজ"],
  piyaj: ["onion", "পেঁয়াজ", "পেয়াজ"],
  peaj: ["onion", "পেঁয়াজ", "পেয়াজ"],
  roshun: ["garlic", "রসুন"],
  rosun: ["garlic", "রসুন"],
  ada: ["ginger", "আদা"],
  morich: ["chili", "chilli", "pepper", "মরিচ"],
  moric: ["chili", "chilli", "pepper", "মরিচ"],
  begun: ["brinjal", "eggplant", "বেগুন"],
  dherosh: ["okra", "lady finger", "ঢেঁড়স"],
  derosh: ["okra", "lady finger", "ঢেঁড়স"],
  lau: ["bottle gourd", "লাউ"],
  kumra: ["pumpkin", "kumra", "কুমড়া"],
  mula: ["radish", "মূলা"],
  gajor: ["carrot", "গাজর"],
  shosha: ["cucumber", "শসা"],
  sosa: ["cucumber", "শসা"],
  potol: ["pointed gourd", "পটল"],
  korola: ["bitter gourd", "করলা"],
  jhinga: ["ridge gourd", "ঝিঙা"],
  chichinga: ["snake gourd", "চিচিঙ্গা"],
  borboti: ["yardlong bean", "বরবটি"],
  sim: ["bean", "শিম"],
  badhakopi: ["cabbage", "বাঁধাকপি"],
  fulkopi: ["cauliflower", "ফুলকপি"],
  palong: ["spinach", "পালং"],
  shak: ["spinach", "greens", "শাক"],
  dhan: ["paddy", "rice", "ধান"],
  chal: ["rice", "চাল"],
  gom: ["wheat", "গম"],
  vutta: ["maize", "corn", "ভুট্টা"],
  dal: ["lentil", "pulse", "ডাল"],
  mosur: ["lentil", "মসুর"],
  mug: ["mung", "মুগ"],
  sorisha: ["mustard", "সরিষা"],
  am: ["mango", "আম"],
  kola: ["banana", "কলা"],
  lebu: ["lemon", "lime", "লেবু"],
  pepe: ["papaya", "পেঁপে"],
  lichu: ["lychee", "লিচু"],
  kathal: ["jackfruit", "কাঁঠাল"],
  tormuj: ["watermelon", "তরমুজ"],
  peyara: ["guava", "পেয়ারা"],
  narikel: ["coconut", "নারকেল"],
};

function normalizeText(value: string | null | undefined): string {
  return (value ?? "").normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
}

/** Collapse common Banglish spelling variations (e.g. "aloo" -> "alu", "morich" -> "moric"). */
function foldBanglish(text: string): string {
  return normalizeText(text)
    .replace(/aa/g, "a")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/ph/g, "f")
    .replace(/bh/g, "v")
    .replace(/sh/g, "s")
    .replace(/ch/g, "c")
    .replace(/y/g, "i");
}

/** Expand a Banglish query into candidate English/Bangla search terms. */
function expandQueryTerms(rawQuery: string): string[] {
  const q = normalizeText(rawQuery);
  if (!q) return [];

  const terms = new Set<string>([q]);
  const folded = foldBanglish(q);

  for (const [alias, targets] of Object.entries(BANGLISH_ALIASES)) {
    const foldedAlias = foldBanglish(alias);
    if (alias === q || foldedAlias === folded || alias.startsWith(q) || foldedAlias.startsWith(folded)) {
      for (const target of targets) terms.add(normalizeText(target));
    }
  }

  return [...terms];
}

function isMonthInSeason(
  month: number, // 1..12
  start: number | null | undefined,
  end: number | null | undefined,
): boolean {
  if (!start || !end) return false;
  if (start <= end) return month >= start && month <= end;
  // Wraps across year-end (e.g. Nov=11 to Feb=2)
  return month >= start || month <= end;
}

function fieldLengthPenalty(en: string, bn: string, matchedIn: "en" | "bn", q: string): number {
  const target = matchedIn === "bn" ? bn : en;
  return Math.max(0, target.length - q.length) * 0.5;
}

function scoreCrop(crop: Crop, rawQuery: string, currentMonth: number): CropRecommendation | null {
  const terms = expandQueryTerms(rawQuery);
  const en = normalizeText(crop.name_en);
  const bn = normalizeText(crop.name_bn);
  const inSeason = isMonthInSeason(currentMonth, crop.season_start_month, crop.season_end_month);

  if (terms.length === 0) {
    // Empty query: recommend seasonal crops first, then alphabetical
    return {
      crop,
      score: inSeason ? 50 : 10,
      matchedIn: "season",
      isInSeason: inSeason,
    };
  }

  let bestScore = 0;
  let matchedIn: "en" | "bn" = "en";
  let matchedTerm = terms[0];

  const evaluateField = (fieldText: string, source: "en" | "bn", term: string, isAlias: boolean) => {
    if (!fieldText) return;
    let s = 0;
    if (fieldText === term) {
      s = 1000;
    } else if (fieldText.startsWith(term)) {
      s = 750;
    } else if (fieldText.split(/[\s\-/(),]+/).some((word) => word.startsWith(term))) {
      s = 550;
    } else if (fieldText.includes(term)) {
      s = 350;
    }

    if (s > 0 && isAlias) s -= 20; // slight preference for direct matches over alias matches

    if (s > bestScore) {
      bestScore = s;
      matchedIn = source;
      matchedTerm = term;
    }
  };

  terms.forEach((term, idx) => {
    const isAlias = idx > 0;
    evaluateField(en, "en", term, isAlias);
    evaluateField(bn, "bn", term, isAlias);
  });

  if (bestScore === 0) return null;

  if (inSeason) bestScore += 40;
  bestScore -= Math.min(fieldLengthPenalty(en, bn, matchedIn, matchedTerm), 30);

  return {
    crop,
    score: bestScore,
    matchedIn,
    isInSeason: inSeason,
  };
}

export function useCropRecommendations({
  listCrops,
  query,
  category = null,
  limit = 8,
  currentMonth = new Date().getMonth() + 1,
}: {
  listCrops: ListCropsFn;
  query: string;
  category?: CropCategory | null;
  limit?: number;
  currentMonth?: number;
}) {
  const [crops, setCrops] = useState<Crop[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    listCrops(undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setCrops(Array.isArray(data) ? data : []);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Failed to load crops");
        setLoading(false);
      });

    return () => controller.abort();
  }, [listCrops]);

  const recommendations = useMemo<CropRecommendation[]>(() => {
    const filtered = category ? crops.filter((c) => c.category === category) : crops;
    const scored: CropRecommendation[] = [];

    for (const crop of filtered) {
      const item = scoreCrop(crop, query, currentMonth);
      if (item) scored.push(item);
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.crop.name_en.localeCompare(b.crop.name_en);
    });

    return scored.slice(0, limit);
  }, [crops, category, query, currentMonth, limit]);

  return {
    allCrops: crops,
    recommendations,
    loading,
    error,
  };
}