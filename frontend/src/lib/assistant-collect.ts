import type { CropRecommendations } from "../hooks/use-crop-recommendations";
import type { BuyRequestItem } from "../types/buyRequests";
import type { Crop } from "../types/farmer";
import { cropNames } from "./price-forcast";
import type { Thread } from "./trade-types";

export type Operation =
  | "best_crop"
  | "price_forecast"
  | "create_listing"
  | "negotiation_reply"
  | "bid_on_request";
export type Lang = "en" | "bn";
export type Choice = { value: string; names: string[] };
export type Collected = Record<string, string>;

export type FieldDef = {
  key: string;
  kind: "choice" | "text" | "number" | "date";
  required: boolean;
  label: Record<Lang, string>;
  description: string;
  question: Record<Lang, string>;
  choices?: Choice[];
  allowZero?: boolean;
  /** Fields sharing an anyOf tag are required as a group: at least one must be filled. */
  anyOf?: string;
};

export type Issue = {
  reason: "none" | "close" | "ambiguous";
  raw?: string;
  options: string[];
};

export type Check =
  | { ok: true; value: string }
  | { ok: false; reason: "none" | "close"; options: string[] };

/** Data the registry needs. Everything comes from the existing app data. */
export type CollectContext = {
  recs: CropRecommendations | null;
  priceCrops: string[];
  listingCrops: Crop[];
  /** The farmer's open discussions with buyers. */
  threads: Thread[];
  /** Open buyer posts for the chosen crop that are in the farmer's area. */
  requests: BuyRequestItem[];
};

const monthEn = [
  "January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December",
];
const monthBn = [
  "জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই",
  "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর",
];

const toEnglishDigits = (s: string) =>
  s.replace(/[০-৯]/g, (c) => String("০১২৩৪৫৬৭৮৯".indexOf(c)));

const norm = (s: string) =>
  toEnglishDigits(s.normalize("NFKC").toLowerCase()).replace(
    /[\s\-_.,'’"।()]/g,
    "",
  );

function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]!;
      row[j] = Math.min(
        row[j]! + 1,
        row[j - 1]! + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = tmp;
    }
  }
  return row[b.length]!;
}

const displayName = (c: Choice) => c.names[0] ?? c.value;

export function matchChoice(raw: string, choices: Choice[]): Check {
  const n = norm(raw);
  if (!n) return { ok: false, reason: "none", options: [] };

  const exacts = choices.filter(
    (c) => norm(c.value) === n || c.names.some((name) => norm(name) === n),
  );
  if (exacts.length === 1) return { ok: true, value: exacts[0]!.value };
  if (exacts.length > 1) {
    return { ok: false, reason: "close", options: exacts.slice(0, 4).map(displayName) };
  }

  const scored = choices
    .map((c) => {
      const forms = [c.value, ...c.names].map(norm).filter(Boolean);
      const contains = forms.some(
        (f) => f.length >= 3 && n.length >= 3 && (f.includes(n) || n.includes(f)),
      );
      const best = Math.min(...forms.map((f) => distance(f, n)));
      const limit = n.length <= 5 ? 1 : 2;
      return { c, close: contains || best <= limit, best: contains ? 0 : best };
    })
    .filter((x) => x.close)
    .sort((a, b) => a.best - b.best);

  if (scored.length === 1) return { ok: true, value: scored[0]!.c.value };
  if (scored.length > 1) {
    return {
      ok: false,
      reason: "close",
      options: scored.slice(0, 4).map((x) => displayName(x.c)),
    };
  }
  return { ok: false, reason: "none", options: [] };
}

export function check(def: FieldDef, raw: string): Check {
  const text = raw.trim();
  if (!text) return { ok: false, reason: "none", options: [] };

  if (def.kind === "number") {
    const n = Number(toEnglishDigits(text).replace(/[,\s]/g, ""));
    const valid = Number.isFinite(n) && (def.allowZero ? n >= 0 : n > 0);
    return valid
      ? { ok: true, value: String(n) }
      : { ok: false, reason: "none", options: [] };
  }

  if (def.kind === "date") {
    const t = toEnglishDigits(text);
    const valid =
      /^\d{4}-\d{2}-\d{2}$/.test(t) &&
      !Number.isNaN(Date.parse(`${t}T00:00:00Z`));
    return valid
      ? { ok: true, value: t }
      : { ok: false, reason: "none", options: [] };
  }

  if (def.choices) return matchChoice(text, def.choices);
  return { ok: true, value: text };
}

/** The fields for an operation. Rebuilt after every answer because some
 *  choices depend on earlier answers (upazilas depend on the district). */
export function buildFields(
  op: Operation,
  ctx: CollectContext,
  collected: Collected,
): FieldDef[] {
  if (op === "best_crop") {
    const districts = Object.keys(ctx.recs?.districts ?? {}).sort();
    const upazilas = (ctx.recs?.upazilas ?? []).filter(
      (u) => u.district === collected.district,
    );
    return [
      {
        key: "district",
        kind: "choice",
        required: true,
        label: { en: "District", bn: "জেলা" },
        description: "The district where the farmer's land is.",
        question: {
          en: "Which district is your land in?",
          bn: "আপনার জমি কোন জেলায়?",
        },
        choices: districts.map((d) => ({ value: d, names: [d] })),
      },
      {
        key: "upazila",
        kind: upazilas.length ? "choice" : "text",
        required: true,
        label: { en: "Upazila", bn: "উপজেলা" },
        description: "The upazila (sub-district) where the farmer's land is.",
        question: {
          en: "Which upazila is it in?",
          bn: "কোন উপজেলায়?",
        },
        choices: upazilas.length
          ? upazilas.map((u) => ({
              value: u.name_en,
              names: [u.name_en, u.name_bn],
            }))
          : undefined,
      },
      {
        key: "month",
        kind: "choice",
        required: false,
        label: { en: "Month", bn: "মাস" },
        description:
          "Optional. The month the farmer wants to plant in. Only fill it if the farmer names a month.",
        question: { en: "", bn: "" },
        choices: monthEn.map((m, i) => ({
          value: String(i + 1),
          names: [m, monthBn[i]!],
        })),
      },
      {
        key: "bigha",
        kind: "number",
        required: false,
        label: { en: "Land (bigha)", bn: "জমি (বিঘা)" },
        description: "Optional. Total land in bigha.",
        question: { en: "", bn: "" },
      },
      {
        key: "spend",
        kind: "number",
        required: false,
        allowZero: true,
        label: { en: "Spending (Tk)", bn: "খরচ (টাকা)" },
        description:
          "Optional. Total spending on fertilizer, workers and irrigation in Taka.",
        question: { en: "", bn: "" },
      },
      {
        key: "price",
        kind: "number",
        required: false,
        label: { en: "Market price (Tk/kg)", bn: "বাজারদর (টাকা/কেজি)" },
        description: "Optional. Today's market price in Taka per kg.",
        question: { en: "", bn: "" },
      },
      {
        key: "date",
        kind: "date",
        required: false,
        label: { en: "Harvest date", bn: "ফসল তোলার তারিখ" },
        description: "Optional. Expected harvest date.",
        question: { en: "", bn: "" },
      },
    ];
  }

  if (op === "price_forecast") {
    return [
      {
        key: "crop",
        kind: "choice",
        required: true,
        label: { en: "Crop", bn: "ফসল" },
        description: "The crop the farmer wants a price forecast for.",
        question: {
          en: "Which crop do you want the price forecast for?",
          bn: "কোন ফসলের দামের পূর্বাভাস চান?",
        },
        choices: ctx.priceCrops.map((id) => ({
          value: id,
          names: [...(cropNames[id] ?? [id]), id],
        })),
      },
      {
        key: "price",
        kind: "number",
        required: false,
        label: { en: "Today's price (Tk/kg)", bn: "আজকের দাম (টাকা/কেজি)" },
        description:
          "Optional. Today's local price in Taka per kg, only if the farmer says it.",
        question: { en: "", bn: "" },
      },
    ];
  }

  if (op === "negotiation_reply") {
    const open = ctx.threads.filter((t) => t.my_role === "farmer");
    return [
      {
        key: "thread",
        kind: "choice",
        required: true,
        label: { en: "Discussion with", bn: "আলোচনা" },
        description:
          "Which buyer discussion the farmer means. Match the buyer or company name, or the crop of the discussion. If two discussions fit, mark it ambiguous.",
        question: {
          en: "Which buyer's discussion do you want to open?",
          bn: "কোন ক্রেতার সাথে আলোচনা খুলব?",
        },
        choices: open.map((t) => {
          const label = `${t.counterparty.full_name} (${t.listing.crop.name_en})`;
          return {
            value: t.thread_id,
            names: [
              label,
              t.counterparty.full_name,
              t.listing.crop.name_en,
              t.listing.crop.name_bn,
            ],
          };
        }),
      },
      {
        key: "price",
        kind: "number",
        required: false,
        anyOf: "action",
        label: { en: "New price (Tk/kg)", bn: "নতুন দাম (টাকা/কেজি)" },
        description:
          "The exact price per kg in Taka the farmer wants from the buyer. If the farmer contradicts ('25 not 15') use the price he wants. If he only says 'more than X' or 'at least X' without an exact price, mark it ambiguous.",
        question: {
          en: "What do you want to tell them? Give a new price, or a message.",
          bn: "তাদের কী বলতে চান? নতুন দাম, নাকি কোনো বার্তা?",
        },
      },
      {
        key: "raise_by",
        kind: "number",
        required: false,
        anyOf: "action",
        label: { en: "Raise by (Tk/kg)", bn: "বাড়াতে চান (টাকা/কেজি)" },
        description:
          "How many Taka per kg MORE than the buyer's current offer the farmer asks for, for example 'give plus 10' or '10 more'. Use this only for an increase, never for an exact price.",
        question: { en: "", bn: "" },
      },
      {
        key: "message",
        kind: "text",
        required: false,
        anyOf: "action",
        label: { en: "Message", bn: "বার্তা" },
        description:
          "Text the farmer wants to send to the buyer in the chat, only if he asks to tell or say something. Write it as a short polite message in the farmer's language. Do not repeat a price that is already in the price field.",
        question: { en: "", bn: "" },
      },
      {
        key: "quantity",
        kind: "number",
        required: false,
        label: { en: "Quantity (kg)", bn: "পরিমাণ (কেজি)" },
        description:
          "Optional. Quantity in kg for the new offer, only if the farmer states it. Otherwise the buyer's quantity is kept.",
        question: { en: "", bn: "" },
      },
    ];
  }

  if (op === "bid_on_request") {
    const cands = candidateRequests(ctx.requests, collected);
    return [
      {
        key: "crop",
        kind: "choice",
        required: true,
        label: { en: "Crop", bn: "ফসল" },
        description: "The crop the farmer wants to find buyers for.",
        question: {
          en: "Which crop should I look for buyers of?",
          bn: "কোন ফসলের ক্রেতা খুঁজব?",
        },
        choices: ctx.listingCrops.map((c) => ({
          value: String(c.crop_id),
          names: [c.name_en, c.name_bn],
        })),
      },
      {
        key: "supply_kg",
        kind: "number",
        required: false,
        label: { en: "Can supply (kg)", bn: "সরবরাহ করতে পারবেন (কেজি)" },
        description:
          "Optional. The most kg the farmer can supply. Only buyer posts asking this much or less are considered.",
        question: { en: "", bn: "" },
      },
      {
        key: "price",
        kind: "number",
        required: true,
        label: { en: "Your price (Tk/kg)", bn: "আপনার দাম (টাকা/কেজি)" },
        description: "The price per kg in Taka the farmer offers to the buyer.",
        question: {
          en: "What price per kg will you offer, in Taka?",
          bn: "প্রতি কেজি কত টাকা দাম দেবেন?",
        },
      },
      {
        key: "request",
        kind: "choice",
        required: true,
        label: { en: "Buyer", bn: "ক্রেতা" },
        description:
          "Which buyer post the farmer wants to offer to. Match the buyer or company name.",
        question: {
          en: "Which buyer do you want to offer to?",
          bn: "কোন ক্রেতাকে অফার দেবেন?",
        },
        choices: cands.map((r) => {
          const label = requestLabel(r);
          return {
            value: r.request_id,
            names: [`${label} · ${Number(r.remaining_qty_kg)} kg`, label],
          };
        }),
      },
      {
        key: "ready_by",
        kind: "date",
        required: true,
        label: { en: "Ready by", bn: "প্রস্তুত থাকবে" },
        description:
          "The date the crop will be ready for pickup. Convert words like tomorrow or Friday using today's date.",
        question: {
          en: "By which date will the crop be ready?",
          bn: "কোন তারিখের মধ্যে ফসল প্রস্তুত থাকবে?",
        },
      },
    ];
  }

  return [
    {
      key: "crop",
      kind: "choice",
      required: true,
      label: { en: "Crop", bn: "ফসল" },
      description: "The crop the farmer wants to sell.",
      question: {
        en: "Which crop do you want to sell?",
        bn: "কোন ফসল বিক্রি করতে চান?",
      },
      choices: ctx.listingCrops.map((c) => ({
        value: String(c.crop_id),
        names: [c.name_en, c.name_bn],
      })),
    },
    {
      key: "quantity",
      kind: "number",
      required: true,
      label: { en: "Quantity", bn: "পরিমাণ" },
      description: "How much the farmer will sell, in the selling unit.",
      question: { en: "How much do you want to sell?", bn: "কতটুকু বিক্রি করবেন?" },
    },
    {
      key: "unit",
      kind: "choice",
      required: true,
      label: { en: "Unit", bn: "একক" },
      description:
        "Selling unit: kg or piece only. If the farmer uses another unit such as maund, do not convert it.",
      question: {
        en: "Do you sell by kilogram or by piece?",
        bn: "কেজি হিসাবে বিক্রি করবেন, নাকি পিস হিসাবে?",
      },
      choices: [
        { value: "kg", names: ["kg", "kilogram", "কেজি"] },
        { value: "piece", names: ["piece", "pcs", "পিস", "টি"] },
      ],
    },
    {
      key: "price",
      kind: "number",
      required: true,
      label: { en: "Price per unit (Tk)", bn: "প্রতি এককের দাম (টাকা)" },
      description:
        "Asking price in Taka per selling unit. Do not confuse it with a total price.",
      question: {
        en: "What is your price per unit, in Taka?",
        bn: "প্রতি এককের দাম কত টাকা?",
      },
    },
    {
      key: "harvest_date",
      kind: "date",
      required: false,
      label: { en: "Harvest date", bn: "ফসল তোলার তারিখ" },
      description: "Optional. Harvest date, only if clearly stated.",
      question: { en: "", bn: "" },
    },
  ];
}

export function nextQuestion(def: FieldDef, lang: Lang, issue?: Issue) {
  const base = def.question[lang];
  if (!issue) return base;
  if (issue.reason === "none") {
    const said = issue.raw ? `"${issue.raw}"` : "";
    return lang === "bn"
      ? `${said} খুঁজে পাইনি। ${base}`
      : `I couldn't find ${said || "that"}. ${base}`;
  }
  if (issue.options.length === 0) {
    return lang === "bn"
      ? "দয়া করে সঠিক সংখ্যাটি বলুন।"
      : "Please tell me the exact number.";
  }
  const list = issue.options.join(lang === "bn" ? " নাকি " : " or ");
  return lang === "bn"
    ? `আপনি কি ${list} বলতে চেয়েছেন?`
    : `Did you mean ${list}?`;
}

export function displayValue(def: FieldDef, value: string) {
  if (def.kind !== "choice" || !def.choices) return value;
  const c = def.choices.find((x) => x.value === value);
  return c ? displayName(c) : value;
}

export const requestLabel = (r: BuyRequestItem) =>
  r.buyer_company || r.buyer_name || "Buyer";

/** Open buyer posts the farmer could bid on, given what he has said so far. */
export function candidateRequests(
  requests: BuyRequestItem[],
  collected: Collected,
): BuyRequestItem[] {
  const supply = Number(collected.supply_kg);
  const price = Number(collected.price);
  return requests.filter((r) => {
    if (r.status !== "open") return false;
    if (collected.crop && String(r.crop_id) !== collected.crop) return false;
    const remaining = Number(r.remaining_qty_kg);
    if (!(remaining > 0)) return false;
    if (collected.supply_kg && remaining > supply) return false;
    if (collected.price) {
      const low = Number(r.price_low ?? 0) || 0;
      if (price < low || price > Number(r.price_high)) return false;
    }
    return true;
  });
}

/** When exactly one buyer post fits, pick it, so the farmer is not asked. */
export function autoFill(
  op: Operation,
  ctx: CollectContext,
  collected: Collected,
): Collected {
  if (op !== "bid_on_request" || collected.request) return collected;
  if (!collected.crop || !collected.price) return collected;
  const cands = candidateRequests(ctx.requests, collected);
  return cands.length === 1
    ? { ...collected, request: cands[0]!.request_id }
    : collected;
}

/** The first missing required field. A group (anyOf) counts as filled when any member is. */
export function findMissing(defs: FieldDef[], collected: Collected) {
  for (const d of defs) {
    if (d.anyOf) {
      const group = defs.filter((x) => x.anyOf === d.anyOf);
      if (group.some((x) => x.key in collected)) continue;
      return group[0]!;
    }
    if (d.required && !(d.key in collected)) return d;
  }
  return undefined;
}

/** The issue to show for a field, looking at every member of its group. */
export function issueFor(
  def: FieldDef,
  defs: FieldDef[],
  issues: Record<string, Issue>,
) {
  if (!def.anyOf) return issues[def.key];
  const member = defs.find((x) => x.anyOf === def.anyOf && issues[x.key]);
  return member ? issues[member.key] : undefined;
}

/** Why no buyer post fits, in the farmer's words. */
export function explainNoMatch(
  requests: BuyRequestItem[],
  collected: Collected,
  lang: Lang,
): string {
  const open = requests.filter((r) => r.status === "open");
  if (open.length === 0) {
    return lang === "bn"
      ? "এই ফসলের জন্য আপনার এলাকায় এখন কোনো ক্রেতার পোস্ট খোলা নেই।"
      : "No buyer is asking for this crop in your area right now.";
  }
  const supply = Number(collected.supply_kg);
  const fitsQty = collected.supply_kg
    ? open.filter((r) => Number(r.remaining_qty_kg) <= supply)
    : open;
  if (fitsQty.length === 0) {
    const smallest = Math.min(...open.map((r) => Number(r.remaining_qty_kg)));
    return lang === "bn"
      ? `ক্রেতারা কমপক্ষে ${smallest} কেজি চান, যা আপনার ${supply} কেজির বেশি। বেশি পরিমাণ বলুন।`
      : `Buyers want at least ${smallest} kg, which is more than your ${supply} kg. Tell me a bigger amount.`;
  }
  const low = Math.min(...fitsQty.map((r) => Number(r.price_low ?? 0) || 0));
  const high = Math.max(...fitsQty.map((r) => Number(r.price_high)));
  return lang === "bn"
    ? `ক্রেতারা প্রতি কেজি ${low} থেকে ${high} টাকার মধ্যে দাম চান। আপনার ${collected.price} টাকা এর বাইরে। অন্য দাম বলুন।`
    : `Buyers pay between ${low} and ${high} Tk/kg. Your ${collected.price} Tk is outside that. Tell me another price.`;
}
