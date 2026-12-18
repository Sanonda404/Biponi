import type { CropRecommendations } from "../hooks/use-crop-recommendations";
import type { Crop } from "../types/farmer";
import { cropNames } from "./price-forcast";

export type Operation = "best_crop" | "price_forecast" | "create_listing";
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

  const exact = choices.find(
    (c) => norm(c.value) === n || c.names.some((name) => norm(name) === n),
  );
  if (exact) return { ok: true, value: exact.value };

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
