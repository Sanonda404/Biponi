export type Role = "farmer" | "buyer" | "driver";
export type Person = { id: string; name: string; role: Role; location: string; phone?: string };
export type Member = { id: string; qty: number };
export type Message = { from: string; role: Role; text: string; price?: number };
export type Fare = { id: string; driverId: string; price: number; status: "pending" | "accepted" | "rejected" };
export type Delivery = { transport: "open" | "own" | "taken"; fares: Fare[]; driverId?: string; fare?: number; progress: number };
export type Offer = { id: string; buyerId: string; qty: number; price: number; members: Member[]; status: "pending" | "accepted" | "rejected"; delivery?: Delivery };
export type Sample = { id: string; buyerId: string; qty: number; note: string; status: "pending" | "approved" | "declined" };
export type Listing = { id: string; crop: string; category: string; farmerId: string; location: string; upazila?: string; union?: string; village?: string; qty: number; unit: string; price: number; harvest: string; description: string; image: string; members: Member[]; messages: Message[]; offers: Offer[]; samples: Sample[] };

export const people: Person[] = [
  { id: "F001", name: "Rahim Uddin", role: "farmer", location: "Bogura" },
  { id: "F002", name: "Karim Mia", role: "farmer", location: "Munshiganj" },
  { id: "F003", name: "Salma Begum", role: "farmer", location: "Dinajpur" },
  { id: "F004", name: "Abdul Latif", role: "farmer", location: "Rajshahi" },
  { id: "F005", name: "Nasima Akter", role: "farmer", location: "Jashore" },
  { id: "F006", name: "Jamal Hossain", role: "farmer", location: "Thakurgaon" },
  { id: "B001", name: "Dhaka Fresh Mart", role: "buyer", location: "Dhaka" },
  { id: "B002", name: "Karwan Bazar Seller", role: "buyer", location: "Dhaka" },
  { id: "B003", name: "Juice Co. Ltd", role: "buyer", location: "Gazipur" },
  { id: "B004", name: "Bashundhara Flour Mill", role: "buyer", location: "Dhaka" },
  { id: "D001", name: "Sumon · DM-11-2045", role: "driver", location: "Bogura" },
  { id: "D002", name: "Rafiq · DM-14-3072", role: "driver", location: "Dhaka" },
];
/**
 * Add or refresh a participant in the in-memory directory (used for the signed-in
 * account). The marketplace listings are still client-side demo data: the checks in
 * this file only keep that demo consistent and are NOT security. Real authorisation
 * happens in the backend (require_roles / ownership checks).
 */
export function rememberPerson(person: Person) {
  const index = people.findIndex((p) => p.id === person.id);
  if (index === -1) people.push(person);
  else people[index] = person;
}
export const personName = (id: string) => people.find((p) => p.id === id)?.name ?? id;
/** Short label for account IDs: mock IDs (F001) as-is, UUIDs as #3F2A1C. */
export const displayId = (id: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id) ? `#${id.slice(0, 6).toUpperCase()}` : id;
export const ownsListing = (listing: Listing, id: string) => listing.farmerId === id || listing.members.some((m) => m.id === id);
export const ownsOffer = (offer: Offer, id: string) => offer.buyerId === id || offer.members.some((m) => m.id === id);
export const availableQty = (listing: Listing) => listing.qty - listing.offers.filter((o) => o.status === "accepted").reduce((sum, o) => sum + o.qty, 0);
const positive = (n: number) => Number.isFinite(n) && n > 0;
export const validMembers = (members: Member[], role: Role, leadId: string, qty: number) => members.length === 0 || (
  members.length >= 2 && members.length <= 3 && new Set(members.map((m) => m.id)).size === members.length &&
  members.some((m) => m.id === leadId) && members.every((m) => positive(m.qty) && people.some((p) => p.id === m.id && p.role === role)) &&
  Math.abs(members.reduce((sum, m) => sum + m.qty, 0) - qty) < 0.0001
);
export function requestPurchase(listing: Listing, buyerId: string, qty: number, price: number, members: Member[] = []): Listing {
  if (!people.some((p) => p.id === buyerId && p.role === "buyer") || !positive(qty) || qty > availableQty(listing) || !positive(price) || !validMembers(members, "buyer", buyerId, qty)) return listing;
  return { ...listing, offers: [...listing.offers, { id: crypto.randomUUID(), buyerId, qty, price, members, status: "pending" }] };
}
export function respondPurchase(listing: Listing, offerId: string, farmerId: string, accept: boolean): Listing {
  if (!ownsListing(listing, farmerId)) return listing;
  return { ...listing, offers: listing.offers.map((o) => {
    if (o.id !== offerId || o.status !== "pending" || (accept && o.qty > availableQty(listing))) return o;
    return accept ? { ...o, status: "accepted", delivery: { transport: "open", fares: [], progress: 0 } } : { ...o, status: "rejected" };
  }) };
}
export function proposeFare(listing: Listing, offerId: string, driverId: string, price: number): Listing {
  if (!positive(price) || !people.some((p) => p.id === driverId && p.role === "driver")) return listing;
  return { ...listing, offers: listing.offers.map((o) => {
    const d = o.delivery;
    if (o.id !== offerId || o.status !== "accepted" || !d || d.transport !== "open" || d.fares.some((f) => f.driverId === driverId && f.status === "pending")) return o;
    return { ...o, delivery: { ...d, fares: [...d.fares, { id: crypto.randomUUID(), driverId, price, status: "pending" }] } };
  }) };
}
export function respondFare(listing: Listing, offerId: string, fareId: string, buyerId: string, accept: boolean): Listing {
  return { ...listing, offers: listing.offers.map((o) => {
    const d = o.delivery;
    const fare = d?.fares.find((f) => f.id === fareId);
    if (o.id !== offerId || !ownsOffer(o, buyerId) || !d || d.transport !== "open" || !fare || fare.status !== "pending") return o;
    if (!accept) return { ...o, delivery: { ...d, fares: d.fares.map((f) => f.id === fareId ? { ...f, status: "rejected" } : f) } };
    return { ...o, delivery: { ...d, transport: "taken", driverId: fare.driverId, fare: fare.price, progress: 0, fares: d.fares.map((f) => ({ ...f, status: f.id === fareId ? "accepted" : "rejected" })) } };
  }) };
}
export function useOwnDriver(listing: Listing, offerId: string, buyerId: string): Listing {
  return { ...listing, offers: listing.offers.map((o) => o.id === offerId && ownsOffer(o, buyerId) && o.delivery?.transport === "open" ? { ...o, delivery: { ...o.delivery, transport: "own", progress: 0, fares: o.delivery.fares.map((f) => ({ ...f, status: "rejected" })) } } : o) };
}
export function requestSample(listing: Listing, buyerId: string, qty: number, note: string): Listing {
  if (!positive(qty) || qty > availableQty(listing) || !people.some((p) => p.id === buyerId && p.role === "buyer")) return listing;
  return { ...listing, samples: [...listing.samples, { id: crypto.randomUUID(), buyerId, qty, note, status: "pending" }] };
}
export function respondSample(listing: Listing, sampleId: string, farmerId: string, accept: boolean): Listing {
  if (!ownsListing(listing, farmerId)) return listing;
  return { ...listing, samples: listing.samples.map((s) => s.id === sampleId && s.status === "pending" ? { ...s, status: accept ? "approved" : "declined" } : s) };
}