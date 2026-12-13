// Types mirroring backend/src/schemas/intelligence.py (Milestone 6, read-only aggregations).
// Decimals arrive as strings ("1250.00"). Quantities are always per selling unit: kg and
// pieces are separate rows and are never added together.

import type { CropSummary, SellingUnit } from "./marketplace-types";

export type Level = "division" | "district" | "upazila" | "union";
export type RankingMetric = "availability" | "trade_quantity" | "trade_count" | "historical";
export type TradeWindow = "30" | "90" | "365" | "all";

export interface UnitQuantity {
  unit: SellingUnit;
  quantity: string;
}

/** Listings that can be bought now, for one selling unit. */
export interface AvailabilityStat {
  unit: SellingUnit;
  quantity: string;
  listings: number;
  farmers: number;
}

/** Orders that were not cancelled (sample orders excluded). */
export interface TradeStat {
  orders: number;
  active: number;
  completed: number;
  disputed: number;
  quantities: UnitQuantity[];
}

export interface AreaStat {
  level: Level;
  area_id: number;
  name_en: string;
  name_bn: string;
  parent_id: number | null;
  availability: AvailabilityStat[];
  trades: TradeStat;
}

export interface AreaStats {
  crop: CropSummary | null;
  level: Level;
  parent_id: number | null;
  window: TradeWindow;
  areas: AreaStat[];
  generated_at: string;
}

export interface Overview {
  crop: CropSummary | null;
  window: TradeWindow;
  availability: AvailabilityStat[];
  trades: TradeStat;
  cancelled_orders: number;
  /** Available listings with no union: in the totals, never placed on the map. */
  unlocated_listings: number;
  districts_with_stock: number;
  historical_available: boolean;
  generated_at: string;
}

export type RankingUnit = "kg" | "piece" | "orders" | "tonnes";

export interface RankingRow {
  rank: number;
  district_id: number;
  name_en: string;
  name_bn: string;
  value: string;
  unit: RankingUnit;
}

export interface Ranking {
  crop: CropSummary | null;
  metric: RankingMetric;
  unit: RankingUnit;
  window: TradeWindow;
  period: string | null;
  rows: RankingRow[];
  /** False when there is no data for this metric (e.g. no historical dataset imported). */
  available: boolean;
  generated_at: string;
}

export interface DataSource {
  source_key: string;
  title: string;
  publisher: string;
  publication_year: number;
  reference_period: string;
  geographic_level: string;
  url: string | null;
  methodology: string | null;
  license: string | null;
  imported_at: string;
}

export interface HistoricalRow {
  district_id: number;
  name_en: string;
  name_bn: string;
  production_tonnes: string;
  area_hectares: string | null;
  source_key: string;
}

export interface Historical {
  crop: CropSummary | null;
  available: boolean;
  periods: string[];
  period: string | null;
  season: string | null;
  rows: HistoricalRow[];
  sources: DataSource[];
}

export interface PlaceHit {
  level: Level;
  id: number;
  name_en: string;
  name_bn: string;
  division_id: number | null;
  district_id: number | null;
  upazila_id: number | null;
  district_name_en: string | null;
  district_name_bn: string | null;
  upazila_name_en: string | null;
  upazila_name_bn: string | null;
}

export interface HierarchyPlace {
  id: number;
  name_en: string;
  name_bn: string;
  parent_id: number | null;
}

export interface Hierarchy {
  divisions: HierarchyPlace[];
  districts: HierarchyPlace[];
}

/** What is selected on the map, from the top down. Lower levels are cleared when a higher one changes. */
export interface GeoSelection {
  division_id: number | null;
  district_id: number | null;
  upazila_id: number | null;
  union_id: number | null;
}

export type MapMode = "admin" | "satellite";
/** Administrative map: availability, trades or both. Satellite map: imagery only, or one overlay. */
export type AdminView = "availability" | "trades" | "combined";
export type SatelliteView = "explore" | "availability" | "trades";
