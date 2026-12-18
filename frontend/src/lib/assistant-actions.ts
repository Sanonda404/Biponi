import type { BidCreatePayload, BuyRequestItem } from "../types/buyRequests";
import { ApiError } from "./api";
import { requestLabel, type Collected, type Lang } from "./assistant-collect";
import type { MyLocation, Thread } from "./trade-types";

/** What the assistant is about to do. Shown to the farmer and run only after a yes. */
export type NegotiationPlan = {
  kind: "negotiation";
  threadId: string;
  parentOfferId: string | null;
  price: number | null;
  quantity: number | null;
  deliveryDate: string | null;
  deliveryTerms: string | null;
  message: string | null;
  lines: string[];
};

export type BidPlan = {
  kind: "bid";
  requestId: string;
  buyer: string;
  body: BidCreatePayload;
  lines: string[];
};

export type Plan = NegotiationPlan | BidPlan;
export type PlanResult = { ok: true; plan: Plan } | { ok: false; reason: string };

const round2 = (n: number) => Math.round(n * 100) / 100;

const txt = (lang: Lang, en: string, bn: string) => (lang === "bn" ? bn : en);

/** A counter-offer and/or a chat message in an open discussion. */
export function planNegotiation(
  thread: Thread | undefined,
  collected: Collected,
  lang: Lang,
): PlanResult {
  if (!thread) {
    return { ok: false, reason: txt(lang, "I could not find that discussion.", "আলোচনাটি খুঁজে পাইনি।") };
  }

  const latest = thread.latest_offer;
  const buyerOffer =
    latest && latest.status === "pending" && latest.proposed_by !== thread.my_role
      ? Number(latest.price_per_kg)
      : null;

  let price: number | null = null;
  if (collected.price) {
    price = Number(collected.price);
  } else if (collected.raise_by) {
    if (buyerOffer === null) {
      return {
        ok: false,
        reason: txt(
          lang,
          "There is no current buyer offer to add to. Tell me the exact price you want.",
          "যোগ করার মতো ক্রেতার কোনো চলতি দাম নেই। আপনি কত দাম চান, সঠিক সংখ্যাটি বলুন।",
        ),
      };
    }
    price = round2(buyerOffer + Number(collected.raise_by));
  }

  const message = collected.message?.trim() || null;
  let quantity: number | null = null;

  if (price !== null) {
    if (!thread.permissions.can_make_offer) {
      return {
        ok: false,
        reason: txt(
          lang,
          "You can't send a new price in this discussion right now. It may be closed, or waiting for the buyer.",
          "এই আলোচনায় এখন নতুন দাম পাঠানো যাচ্ছে না। এটি বন্ধ হতে পারে, বা ক্রেতার উত্তরের অপেক্ষায় আছে।",
        ),
      };
    }
    quantity = collected.quantity
      ? Number(collected.quantity)
      : latest
        ? Number(latest.quantity_kg)
        : null;
    if (quantity === null) {
      return {
        ok: false,
        reason: txt(lang, "How many kg is this offer for?", "এই অফার কত কেজির জন্য?"),
      };
    }
  }

  if (message && !thread.permissions.can_message) {
    return {
      ok: false,
      reason: txt(
        lang,
        "You can't send messages in this discussion right now.",
        "এই আলোচনায় এখন বার্তা পাঠানো যাচ্ছে না।",
      ),
    };
  }

  const who = `${thread.counterparty.full_name} (${thread.listing.crop.name_en})`;
  const lines = [txt(lang, `Buyer: ${who}`, `ক্রেতা: ${who}`)];
  if (price !== null) {
    if (buyerOffer !== null) {
      lines.push(txt(lang, `Their offer: ${buyerOffer} Tk/kg`, `তাদের দাম: ${buyerOffer} টাকা/কেজি`));
    }
    lines.push(
      txt(
        lang,
        `Your counter-offer: ${price} Tk/kg for ${quantity} kg`,
        `আপনার অফার: ${price} টাকা/কেজি, ${quantity} কেজি`,
      ),
    );
  }
  if (message) lines.push(txt(lang, `Message: ${message}`, `বার্তা: ${message}`));

  return {
    ok: true,
    plan: {
      kind: "negotiation",
      threadId: thread.thread_id,
      parentOfferId: latest?.offer_id ?? null,
      price,
      quantity,
      deliveryDate: latest?.delivery_date ?? null,
      deliveryTerms: latest?.delivery_terms ?? null,
      message,
      lines,
    },
  };
}

const placeName = (p: { name_en: string; name_bn: string } | null | undefined, lang: Lang) =>
  p ? (lang === "bn" ? p.name_bn : p.name_en) : null;

/** A bid on one buyer post, using the farmer's saved location as the pickup place. */
export function planBid(
  request: BuyRequestItem | undefined,
  collected: Collected,
  location: MyLocation | null,
  today: string,
  lang: Lang,
): PlanResult {
  if (!request) {
    return { ok: false, reason: txt(lang, "I could not find that buyer post.", "ক্রেতার পোস্টটি খুঁজে পাইনি।") };
  }

  const loc = location?.location;
  const parts = [loc?.union, loc?.upazila, loc?.district]
    .map((p) => placeName(p, "en"))
    .filter(Boolean);
  if (!loc?.union || parts.length === 0) {
    return {
      ok: false,
      reason: txt(
        lang,
        "Your location is not set. Please set your district, upazila and union in your profile, then try again.",
        "আপনার অবস্থান দেওয়া নেই। প্রোফাইলে জেলা, উপজেলা ও ইউনিয়ন দিয়ে আবার চেষ্টা করুন।",
      ),
    };
  }

  const readyBy = collected.ready_by!;
  if (readyBy < today) {
    return {
      ok: false,
      reason: txt(lang, "That date has already passed. Tell me a date from today on.", "তারিখটি পেরিয়ে গেছে। আজ বা তার পরের তারিখ বলুন।"),
    };
  }

  const quantity = Number(request.remaining_qty_kg);
  const price = Number(collected.price);
  const address = parts.join(", ");
  const buyer = requestLabel(request);
  const crop = request.crop_name_en ?? "crop";

  return {
    ok: true,
    plan: {
      kind: "bid",
      requestId: request.request_id,
      buyer,
      body: {
        offered_qty_kg: quantity,
        price_per_kg: price,
        ready_by: readyBy,
        pickup_union_id: loc.union.id,
        pickup_address: address,
        note: `Offer sent by voice: ${quantity} kg of ${crop} at ${price} Tk/kg from ${address}, ready by ${readyBy}.`,
      },
      lines: [
        txt(lang, `Buyer: ${buyer}`, `ক্রেতা: ${buyer}`),
        txt(lang, `Crop: ${crop}, ${quantity} kg`, `ফসল: ${crop}, ${quantity} কেজি`),
        txt(lang, `Your price: ${price} Tk/kg`, `আপনার দাম: ${price} টাকা/কেজি`),
        txt(lang, `Ready by: ${readyBy}`, `প্রস্তুত: ${readyBy}`),
        txt(lang, `Pickup: ${address}`, `পিকআপ: ${address}`),
      ],
    },
  };
}

const YES = new Set([
  "yes", "yeah", "yep", "yup", "ok", "okay", "sure", "confirm", "confirmed", "send", "correct", "right",
  "হ্যাঁ", "হ্যা", "হাঁ", "হা", "জি", "ঠিক", "আছে", "ঠিকআছে", "পাঠান", "পাঠাও", "কনফার্ম", "অবশ্যই", "ওকে",
]);
const NO = new Set([
  "no", "nope", "cancel", "stop", "dont", "don't", "not", "never", "mind",
  "না", "নাহ", "বাতিল", "থামুন", "থামো", "দরকার", "নেই",
]);

const FILLER = new Set(["it", "do", "please", "this", "that", "thanks", "thank", "you", "জি", "দয়া", "করে"]);

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

/** A short, plain yes or no. Anything longer or with other content is not one. */
export function parseYesNo(text: string): "yes" | "no" | null {
  const w = words(text);
  if (w.length === 0 || w.length > 4) return null;
  const only = (set: Set<string>) =>
    w.every((x) => set.has(x) || FILLER.has(x)) && w.some((x) => set.has(x));
  if (only(NO)) return "no";
  if (only(YES)) return "yes";
  return null;
}

export function errorText(error: unknown, lang: Lang): string {
  if (error instanceof ApiError && error.message) return error.message;
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  if (typeof detail === "string" && detail) return detail;
  return txt(lang, "Something went wrong. Please try again.", "কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।");
}
