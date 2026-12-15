import type { PriceForecast } from "./price-forcast";
export type CropInfo = { planting_months: number[]; crop_min_temp_c: number; crop_max_temp_c: number; yield_kg_per_decimal: { low: number; mid: number; high: number } };
export const monthGap = (a: number, b: number) => { const d = Math.abs(a - b) % 12; return Math.min(d, 12 - d); };
export function rankCrops(crops: Record<string, CropInfo>, month: number) {
  return Object.entries(crops).map(([name, c]) => ({ name, ...c, gap: Math.min(...c.planting_months.map(m => monthGap(m, month))) }))
    .map(c => ({ ...c, offMonth: c.gap > 2 }))
    .sort((a, b) => Number(a.offMonth) - Number(b.offMonth) || a.gap - b.gap || b.yield_kg_per_decimal.mid - a.yield_kg_per_decimal.mid);
}
// District crop name -> price model crop key (prices are Tk per kg in price_forecasts.json).
export const priceKey: Record<string, string> = { Wheat: 'wheat', Lentil: 'lentils', Gram: 'chickpea', Garlic: 'garlic', Cucumber: 'cucumber', Chili: 'green_chilli', Pumpkin: 'sweet_pumpkin', Aman: 'paddy', Aus: 'paddy', Boro: 'paddy' };
export function predictedPrice(crop: string, today: number, rows: PriceForecast[]) {
  const key = priceKey[crop]; const cropRows = rows.filter(r => r.crop === key);
  const row = cropRows.find(r => r.market === 'Market Average' || r.market === 'national') ?? cropRows[0];
  if (!row) return { price: today, modelled: false };
  return { price: today * (1 + (row.method === 'ensemble' ? row.change_pct : 0) / 100), modelled: true };
}
export function profits(y: CropInfo['yield_kg_per_decimal'], bigha: number, spend: number, price: number) {
  const dec = bigha * 33;
  return (['low', 'mid', 'high'] as const).map(k => ({ k, kg: y[k] * dec, profit: y[k] * dec * price - spend }));
}