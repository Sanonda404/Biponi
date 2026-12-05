import { availableQty, type Listing } from "./market";
export const crops = [
  { id: "rice", bn: "ধান", terms: ["rice", "paddy", "ধান", "চাল"], yield: 4.8 },
  { id: "potato", bn: "আলু", terms: ["potato", "potatoes", "আলু"], yield: 24 },
  { id: "jute", bn: "পাট", terms: ["jute", "পাট"], yield: 2.5 },
  { id: "wheat", bn: "গম", terms: ["wheat", "গম"], yield: 3.5 },
  { id: "tomato", bn: "টমেটো", terms: ["tomato", "টমেটো"], yield: 30 },
  { id: "cauliflower", bn: "ফুলকপি", terms: ["cauliflower", "ফুলকপি"], yield: 21 },
  { id: "mango", bn: "আম", terms: ["mango", "আম"], yield: 12 },
  { id: "onion", bn: "পেঁয়াজ", terms: ["onion", "পেঁয়াজ", "পেঁয়াজ"], yield: 10 },
  { id: "maize", bn: "ভুট্টা", terms: ["maize", "corn", "ভুট্টা"], yield: 9 },
  { id: "mustard", bn: "সরিষা", terms: ["mustard", "সরিষা"], yield: 1.5 },
  { id: "eggplant", bn: "বেগুন", terms: ["eggplant", "brinjal", "বেগুন"], yield: 26 },
] as const;
export type CropId = typeof crops[number]["id"];
export type AnalysisMode = "history" | "available" | "sales";
export const bnNumber = (n: number) => n.toLocaleString("bn-BD", { maximumFractionDigits: 2 });
export function normalizedDistrict(s: string) {
  return s.trim().toLowerCase().replace("bogra", "bogura").replace("jessore", "jashore").replace("comilla", "cumilla").replace("chittagong", "chattogram").replace("barisal", "barishal");
}
export function matchesCrop(listing: Listing, crop: CropId) {
  return crops.find(c => c.id === crop)?.terms.some(term => listing.crop.toLowerCase().includes(term)) ?? false;
}
export function areaListings(listings: Listing[], crop: CropId, name: string, bn: string, upazila = "", union = "", village = "") {
  return listings.filter(l => matchesCrop(l, crop) && (normalizedDistrict(l.location) === normalizedDistrict(name) || l.location === bn) && (!upazila || l.upazila === upazila) && (!union || l.union === union) && (!village || l.village?.toLowerCase().includes(village.toLowerCase())));
}
export function quantityTotals(listings: Listing[], sales = false) {
  return listings.reduce<Record<string, number>>((totals, l) => {
    const qty = sales ? l.offers.filter(o => o.status === "accepted").reduce((sum, o) => sum + o.qty, 0) : Math.max(0, availableQty(l));
    const factor = l.unit === "kg" ? .001 : l.unit === "maund" ? .0373242 : l.unit === "ton" ? 1 : null;
    const unit = factor === null ? l.unit : "ton";
    totals[unit] = (totals[unit] ?? 0) + qty * (factor ?? 1);
    return totals;
  }, {});
}
export function demoYield(crop: CropId, district: string, local = "") {
  const base = crops.find(c => c.id === crop)?.yield ?? 0;
  const key = crop + district + local;
  const seed = [...key].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  if (!local && district === "Naogaon" && (crop === "rice" || crop === "potato")) return base * 1.35;
  return seed % 13 === 0 ? 0 : Number((base * (.25 + (seed % 85) / 100)).toFixed(2));
}
export function heatLevel(value: number, max: number) {
  if (value <= 0 || max <= 0) return 0;
  return Math.min(5, Math.max(1, Math.ceil(value / max * 5)));
}