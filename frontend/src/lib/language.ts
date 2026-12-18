import geography from '../data/bangladesh-map.json';
export type Language = 'en' | 'bn';
import basePairsJson from "./translations.json";
import tradePairsJson from "./translations-trade.json";
import farmerPairsJson from "./translations-farmer.json";
import transportPairsJson from "./translations-transport.json";
import intelligencePairsJson from "./translations-intelligence.json";
import reviewPairsJson from "./translations-reviews.json";
import uiPairsJson from "./translations-ui.json";
import paymentPairsJson from "./translations-payments.json";
import buyRequestPairsJson from "./tarnslations-buy-requests.json";
import agentPairsJson from "./translations-agent.json"
import publicPairsJson from "./translations-public.json"
// Migration 012: admin workspace, payment terms (advance / baki), disputes, tracking.
import adminPairsJson from "./translations-admin.json";

const basePairs = basePairsJson as [string, string][];
const tradePairs = tradePairsJson as [string, string][];
const farmerPairs = farmerPairsJson as [string, string][];
const transportPairs = transportPairsJson as [string, string][];
const intelligencePairs = intelligencePairsJson as [string, string][];
const reviewPairs = reviewPairsJson as [string, string][];
const uiPairs = uiPairsJson as [string, string][];
const paymentPairs = paymentPairsJson as [string, string][];
const buyRequestPairs = buyRequestPairsJson as [string, string][];
const agentPairs = agentPairsJson as [string, string][];
const publicPairs = publicPairsJson as [string, string][];
const adminPairs = adminPairsJson as [string, string][];

const pairs: [string, string][] = [
  ...basePairs,
  ...tradePairs,
  ...farmerPairs,
  ...transportPairs,
  ...intelligencePairs,
  ...reviewPairs,
  ...uiPairs,
  ...paymentPairs,
  ...buyRequestPairs,
  ...agentPairs,
  ...adminPairs,
  ...publicPairs
];
const entries: [string, string][] = pairs.map(p => [p[0] ?? '', p[1] ?? '']);
for (const place of [...geography.districts, ...geography.upazilas]) entries.push([place.name, place.bn]);
// Union names in the supplied gazetteer have no English spelling; use a readable transliteration.
const transliteration: Record<string, string> = { 'অ':'o','আ':'a','ই':'i','ঈ':'i','উ':'u','ঊ':'u','এ':'e','ঐ':'oi','ও':'o','ঔ':'ou','ক':'k','খ':'kh','গ':'g','ঘ':'gh','ঙ':'ng','চ':'ch','ছ':'chh','জ':'j','ঝ':'jh','ঞ':'n','ট':'t','ঠ':'th','ড':'d','ঢ':'dh','ণ':'n','ত':'t','থ':'th','দ':'d','ধ':'dh','ন':'n','প':'p','ফ':'f','ব':'b','ভ':'bh','ম':'m','য':'j','র':'r','ল':'l','শ':'sh','ষ':'sh','স':'s','হ':'h','ড়':'r','ঢ়':'rh','য়':'y','য়':'y','া':'a','ি':'i','ী':'i','ু':'u','ূ':'u','ে':'e','ৈ':'oi','ো':'o','ৌ':'ou','ৃ':'ri','্':'','ং':'ng','ঁ':'','ঃ':'h' };
export function romanize(text: string) { return [...text].map(c => transliteration[c] ?? c).join(''); }
for (const union of geography.unions) entries.push([romanize(union.bn), union.bn]);
const escape = (s: unknown): string =>
  String(s ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function dictionary(language: Language) {
  const map = new Map<string,string>();
  for (const [en,bn] of entries) { const key = language === 'bn' ? en : bn; if (key && !map.has(key)) map.set(key, language === 'bn' ? bn : en); }
  const keys = [...map.keys()].sort((a,b) => b.length-a.length);
  return { map, pattern: new RegExp(keys.map(escape).join('|'), 'g') };
}
const dictionaries = { en: dictionary('en'), bn: dictionary('bn') };
export function translate(value: string | number | undefined | null, language: Language): string {
  if (value == null) return '';
  const text = String(value);
  const { map, pattern } = dictionaries[language];
  const translated = map.get(text) ?? text.replace(pattern, (key, offset: number) => {
    // Do not translate a short English token in the middle of a word or an account ID.
    if (language === 'bn' && /^[a-z]+$/i.test(key) && (/[a-z]/i.test(text[offset-1] ?? '') || /[a-z]/i.test(text[offset+key.length] ?? ''))) return key;
    return map.get(key) ?? key;
  });
  return translated.replace(/\b[A-Z]+[\d-]+\b|[০-৯0-9]+/g, token => /^[A-Z]/.test(token) ? token : [...token].map(c => {
    const digit = '০১২৩৪৫৬৭৮৯'.indexOf(c);
    return language === 'en' ? (digit >= 0 ? String(digit) : c) : ('0123456789'.includes(c) ? '০১২৩৪৫৬৭৮৯'[Number(c)] ?? c : c);
  }).join(''));
}
