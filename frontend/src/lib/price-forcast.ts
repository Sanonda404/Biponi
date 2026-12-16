import { z } from 'zod';

export const forecastSchema = z.object({
  crop: z.string(), market: z.string(), source: z.enum(['rtfp', 'agripricebd']),
  method: z.enum(['band', 'ensemble']), horizon: z.enum(['3m', '14d']),
  ref_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), current: z.number().positive(),
  change_pct: z.number(), low_pct: z.number(), high_pct: z.number(),
  price: z.number(), low: z.number(), high: z.number(),
  signal: z.enum(['wait', 'sell_now', 'stable']), volatility: z.enum(['low', 'medium', 'high']),
});
export type PriceForecast = z.infer<typeof forecastSchema>;
export const cropNames: Record<string, [string, string]> = {
  paddy: ['Paddy', 'ধান'], wheat: ['Wheat', 'গম'], lentils: ['Lentils', 'মসুর ডাল'],
  chickpea: ['Chickpea', 'ছোলা'], garlic: ['Garlic', 'রসুন'], cucumber: ['Cucumber', 'শসা'],
  green_chilli: ['Green chilli', 'কাঁচা মরিচ'], sweet_pumpkin: ['Sweet pumpkin', 'মিষ্টি কুমড়া'],
};
export function forecastRange(row: PriceForecast, input: string) {
  const normalized = input.trim().replace(/[০-৯]/g, c => String('০১২৩৪৫৬৭৮৯'.indexOf(c)));
  const base = normalized === '' ? row.current : Number(normalized);
  if (!Number.isFinite(base) || base <= 0) return null;
  return { base, low: base * (1 + row.low_pct / 100), high: base * (1 + row.high_pct / 100),
    expected: base * (1 + (row.method === 'ensemble' ? row.change_pct : 0) / 100) };
}
export function isForecastStale(refDate: string, today: Date) {
  return today.getTime() - Date.parse(`${refDate}T00:00:00Z`) > 30 * 86_400_000;
}
export function selectForecast(rows: PriceForecast[], crop?: string, market?: string) {
  const chosenCrop = rows.some(r => r.crop === crop) ? crop : rows[0]?.crop;
  const cropRows = rows.filter(r => r.crop === chosenCrop);
  return cropRows.find(r => r.market === market) ?? cropRows.find(r => r.market === 'Market Average') ?? cropRows[0];
}