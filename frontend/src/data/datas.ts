import geography from "./bangladesh-map.json";
import {
  crops,
  demoYield,
  heatLevel,
  type AnalysisMode,
  type CropId,
} from "../lib/crop-analysis";

export type DistrictItem = (typeof geography.districts)[number];
export type UpazilaItem = (typeof geography.upazilas)[number];
export type UnionItem = (typeof geography.unions)[number];

export interface CropMapGeographyData {
  districts: DistrictItem[];
  upazilas: UpazilaItem[];
  unions: UnionItem[];
}

export function getCropMapGeography(): CropMapGeographyData {
  return {
    districts: geography.districts,
    upazilas: geography.upazilas,
    unions: geography.unions,
  };
}

export function getCropOptions() {
  return crops;
}

export function getMockYieldValue(
  crop: CropId,
  districtName: string,
  upazilaCode?: string,
): number {
  return demoYield(crop, districtName, upazilaCode);
}

export function getMapHeatLevel(value: number, maxValue: number): number {
  return heatLevel(value, maxValue);
}

export type { AnalysisMode, CropId };