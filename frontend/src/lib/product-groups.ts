// Crops / Fish / Meat / Eggs, worked out from the catalogue item's name. The database has no
// product-group column (and none is added): the crops table's category allows only
// vegetable, fruit, grain, pulse, spice or other, so fish, meat and egg products are catalogue
// items in "other" whose names say what they are. Beef is deliberately not a meat group item.

export type ProductGroup = "crops" | "fish" | "meat" | "eggs";

export const PRODUCT_GROUPS: readonly { value: ProductGroup; label: string }[] = [
  { value: "crops", label: "Crops" },
  { value: "fish", label: "Fish" },
  { value: "meat", label: "Meat" },
  { value: "eggs", label: "Eggs" },
];

const FISH = /\b(fish|rui|rohu|katla|catla|tilapia|pangas|pangasius|hilsa|ilish|shrimp|prawn|magur|shing|koi|mrigal|carp|boal|pabda|tengra)\b|মাছ|রুই|কাতলা|তেলাপিয়া|পাঙ্গাস|ইলিশ|চিংড়ি/i;
const EGGS = /\beggs?\b|ডিম/i;
const MEAT = /\b(meat|chicken|broiler|duck|goat|mutton|sheep|lamb|quail|pigeon|turkey)\b|মাংস|মুরগি|হাঁস|খাসি|ছাগল|ভেড়া/i;

/** The group of a catalogue item (crops unless its name says fish, eggs or meat). */
export function productGroupOf(item: { name_en?: string | null; name_bn?: string | null; category?: string | null }): ProductGroup {
  // Only "other" items can be fish, meat or eggs; vegetables, fruit, grain, pulses and spices are crops.
  if (item.category && item.category !== "other") return "crops";
  const name = `${item.name_en ?? ""} ${item.name_bn ?? ""}`;
  if (FISH.test(name)) return "fish";
  if (EGGS.test(name)) return "eggs"; // before meat: "Duck eggs" are eggs
  if (MEAT.test(name)) return "meat";
  return "crops";
}
