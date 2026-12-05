import { createDemoListings } from "../lib/demo-data";
import type { Listing, Offer } from "../lib/market";
export type { Listing, Role } from "../lib/market";
const u = (id: string) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=800&q=70`;
export const IMAGES = {
  Tomato: u("photo-1592924357228-91a4daadcfea"),
  Potato: u("photo-1518977676601-b53f82aba655"),
  Rice: u("photo-1586201375761-83865001e31c"),
  Mango: u("photo-1553279768-865429fa0078"),
  Cauliflower: u("photo-1568584711075-3d021a7c3ca3"),
  Wheat: u("photo-1574323347407-f5e1ad6d020b"),
};
function crop(id: string, name: string, category: string, farmerId: string, location: string, qty: number, unit: string, price: number, harvest: string, image: string, description: string, extra: Partial<Listing> = {}): Listing {
  return { id, crop: name, category, farmerId, location, qty, unit, price, harvest, image, description, members: [], messages: [], offers: [], samples: [], ...extra };
}
const accepted = (id: string, buyerId: string, qty: number, price: number): Offer => ({ id, buyerId, qty, price, members: [], status: "accepted", delivery: { transport: "open", fares: [], progress: 0 } });
export const showcaseListings: Listing[] = [
  crop("1", "Red Tomatoes", "Vegetable", "F001", "Bogura", 1200, "kg", 38, "2026-12-12", IMAGES.Tomato, "Fresh-picked, pesticide-free tomatoes. Packed in reusable crates.", { messages: [{ from: "Dhaka Fresh Mart", role: "buyer", text: "Can you do 34 Tk/kg for the full lot?", price: 34 }, { from: "Rahim Uddin", role: "farmer", text: "36 is my best for the full lot.", price: 36 }] }),
  crop("2", "Diamond Potatoes", "Vegetable", "F001", "Bogura", 100, "kg", 22, "2026-12-20", IMAGES.Potato, "Large, clean potatoes. Small quantities welcome; collected fresh from our farm."),
  crop("3", "Miniket Rice", "Grain", "F003", "Dinajpur", 80, "maund", 2600, "2027-01-05", IMAGES.Rice, "Fine grain rice, moisture tested at 13%. Mill-ready sacks."),
  crop("4", "Himsagar Mango", "Fruit", "F004", "Rajshahi", 900, "kg", 95, "2027-05-28", IMAGES.Mango, "Orchard-direct, carbide-free mangoes. Pre-book next season’s harvest."),
  crop("5", "Winter Cauliflower", "Vegetable", "F005", "Jashore", 3000, "piece", 25, "2026-12-08", IMAGES.Cauliflower, "Medium-large heads with crisp florets, carefully hand-cut.", { offers: [accepted("seed-cauliflower", "B001", 500, 23)] }),
  crop("6", "BARI Gom-33 Wheat", "Grain", "F006", "Thakurgaon", 120, "maund", 1500, "2027-03-15", IMAGES.Wheat, "Golden, sun-dried wheat for flour mills.", { offers: [{ ...accepted("seed-wheat", "B004", 60, 1480), delivery: { transport: "own", fares: [], progress: 55 } }] }),
  crop("7", "Bogura Potato Collective", "Vegetable", "F001", "Bogura", 6000, "kg", 21, "2026-12-22", IMAGES.Potato, "Three farms, one bulk lot. Sorted and packed together for wholesale orders.", { members: [{ id: "F001", qty: 2000 }, { id: "F002", qty: 2500 }, { id: "F003", qty: 1500 }] }),
  crop("8", "Sweet Ripe Tomatoes", "Vegetable", "F002", "Munshiganj", 650, "kg", 35, "2026-12-15", IMAGES.Tomato, "Vine-ripened tomatoes, perfect for restaurants and sauce makers.", { offers: [{ id: "seed-pending", buyerId: "B001", qty: 100, price: 32, members: [{ id: "B001", qty: 60 }, { id: "B002", qty: 40 }], status: "pending" }] }),
  crop("9", "Aromatic Rice Collective", "Grain", "F003", "Dinajpur", 200, "maund", 2800, "2027-01-10", IMAGES.Rice, "Two neighboring farms pooling a premium aromatic harvest.", { members: [{ id: "F003", qty: 120 }, { id: "F006", qty: 80 }] }),
  crop("10", "Langra Mango", "Fruit", "F004", "Rajshahi", 1500, "kg", 85, "2027-06-08", IMAGES.Mango, "Naturally sweet Langra mangoes. Factory and group orders welcome."),
  crop("11", "Market Fresh Cauliflower", "Vegetable", "F005", "Jashore", 800, "piece", 28, "2026-12-18", IMAGES.Cauliflower, "Tender winter cauliflower, individually wrapped for local markets.", { samples: [{ id: "seed-sample", buyerId: "B002", qty: 2, note: "Please share two heads to check the size and freshness.", status: "pending" }] }),
  crop("12", "Golden Milling Wheat", "Grain", "F006", "Thakurgaon", 350, "maund", 1450, "2027-03-25", IMAGES.Wheat, "Clean, uniform grain. Bulk transport can be arranged after approval."),
];
export const initialListings: Listing[] = [...showcaseListings, ...createDemoListings(IMAGES)];
