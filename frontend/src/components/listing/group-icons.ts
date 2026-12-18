// One icon per product group (Crops / Fish / Meat / Eggs), shared by the group picker and the
// marketplace filters. Kept out of ProductDetails.tsx so that file exports only components
// (React fast refresh).
import { Drumstick, Egg, Fish, Sprout, type LucideIcon } from "lucide-react";
import type { ProductGroup } from "../../lib/product-groups";

export const GROUP_ICONS: Record<ProductGroup, LucideIcon> = {
  crops: Sprout,
  fish: Fish,
  meat: Drumstick,
  eggs: Egg,
};
