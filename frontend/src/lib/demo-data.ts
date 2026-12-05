import geography from '../data/bangladesh-map.json';
import { crops } from './crop-analysis';
import type { Listing, Offer } from './market';

export const demoPlaces = [
  { name: 'North village', kind: 'village', dx: -4, dy: -2 },
  { name: 'South village', kind: 'village', dx: 3, dy: 3 },
  { name: 'Market centre', kind: 'municipality', dx: 1, dy: -4 },
] as const;

/** Deliberately synthetic, deterministic posts. No server, persistence, or measured yields. */
export function createDemoListings(images: Record<string, string>): Listing[] {
  const result: Listing[] = [];
  geography.districts.forEach((district, districtIndex) => {
    const local = geography.upazilas.find(u => u.district === district.id);
    if (!local) return;
    const union = geography.unions.find(u => u.upazila === local.code);
    crops.forEach((crop, cropIndex) => {
      demoPlaces.forEach((place, placeIndex) => {
        const seed = districtIndex * 31 + cropIndex * 17 + placeIndex * 7;
        const id = `demo-${district.id}-${crop.id}-${placeIndex}`;
        const qty = 400 + (seed % 29) * 170;
        const price = 18 + (seed % 53);
        const sold = Math.floor(qty * (0.1 + (seed % 5) * 0.1));
        const offer: Offer = { id: `${id}-sale`, buyerId: 'B004', qty: sold, price,
          members: [], status: 'accepted', delivery: { transport: seed % 3 === 0 ? 'own' : 'open', fares: [], progress: seed % 4 * 25 } };
        const imageKey = crop.id[0]?.toUpperCase() + crop.id.slice(1);
        result.push({ id, crop: `${imageKey} harvest`, category: crop.id === 'mango' ? 'Fruit' : ['rice','wheat','maize','jute','mustard'].includes(crop.id) ? 'Grain' : 'Vegetable',
          farmerId: `F00${1 + districtIndex % 6}`, location: district.name, upazila: local.bn,
          ...(union ? { union: union.bn } : {}), village: place.name,
          qty, unit: crop.id === 'cauliflower' ? 'piece' : 'kg', price, harvest: `2026-12-${String(8 + seed % 20).padStart(2,'0')}`,
          description: 'Demo harvest · Sorted and packed locally. Quantities and trades are illustrative.',
          image: images[imageKey] ?? images['Rice'] ?? '',
          members: [], messages: [], offers: [offer], samples: [],
        });
      });
    });
  });
  return result;
}