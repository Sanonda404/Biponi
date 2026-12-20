import { useEffect, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { dailyUpdateApi } from "../../api/dailyUpdateApi";
import type { DailyUpdate } from "../../types/dailyUpdate";
import { useLanguage } from "../language-context";

type Props = {
  /** Show a line in the popup and speak it. */
  onMessage: (text: string) => void;
  /** Tell the popup to use its wide layout. */
  onWide: (wide: boolean) => void;
};

export function DailyUpdateView({ onMessage, onWide }: Props) {
  const { language } = useLanguage();
  const lang = language === "bn" ? "bn" : "en";
  const bn = lang === "bn";

  const [data, setData] = useState<DailyUpdate | null>(null);
  const [failed, setFailed] = useState(false);

  // onMessage is a new function on every parent render, so keep it in a ref.
  const messageRef = useRef(onMessage);
  messageRef.current = onMessage;

  useEffect(() => {
    onWide(true);
    return () => onWide(false);
  }, [onWide]);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setFailed(false);
    dailyUpdateApi
      .get(lang, controller.signal)
      .then((d) => {
        if (controller.signal.aborted) return;
        setData(d);
        messageRef.current(d.summary);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setFailed(true);
        messageRef.current(
          bn
            ? "দুঃখিত, আজকের আপডেট আনতে পারিনি। আবার চেষ্টা করুন।"
            : "Sorry, I could not load your update. Please try again.",
        );
      });
    return () => controller.abort();
  }, [lang, bn]);

  const crop = (en: string, bnName: string) => (bn ? bnName : en);
  const time = (iso: string) =>
    new Date(iso).toLocaleString(bn ? "bn-BD" : "en-GB", {
      timeZone: "Asia/Dhaka",
      dateStyle: "medium",
      timeStyle: "short",
    });

  if (failed) {
    return (
      <p className="rounded-lg border p-3 text-sm" role="alert">
        {bn ? "আপডেট আনা যায়নি।" : "The update could not be loaded."}
      </p>
    );
  }

  if (!data) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {bn ? "আপনার আপডেট আনছি…" : "Getting your update…"}
      </p>
    );
  }

  const chart = data.posts_by_crop.map((c) => ({
    name: crop(c.name_en, c.name_bn),
    count: c.count,
    mine: c.mine,
  }));

  const nothing =
    data.offers.length +
      data.messages.length +
      data.notifications.length +
      data.bid_results.length +
      data.posts_total ===
    0;

  const sectionTitle = "text-sm font-semibold";
  const card = "space-y-1.5 rounded-lg border bg-secondary/30 p-3";

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">{data.summary}</p>
        <p className="text-xs text-muted-foreground">
          {bn ? "সময়: " : "From: "}
          {time(data.since)} → {time(data.until)}
        </p>
      </div>

      {nothing && (
        <p className="rounded-lg border p-3 text-sm">
          {bn ? "এই সময়ে নতুন কিছু আসেনি।" : "Nothing new in this period."}
        </p>
      )}

      {data.offers.length > 0 && (
        <section className={card} aria-label={bn ? "অফার" : "Offers"}>
          <h3 className={sectionTitle}>{bn ? "ক্রেতাদের অফার" : "Offers from buyers"}</h3>
          <ol className="space-y-1 text-sm">
            {data.offers.map((o, i) => (
              <li key={`${o.buyer_code}-${o.sent_at}`}>
                {i + 1}. <b>{o.buyer_code}</b> – {o.buyer_name}:{" "}
                {bn
                  ? `${crop(o.crop_en, o.crop_bn)} এর জন্য ${o.offered_price ?? "?"} টাকা দিতে চায়, আপনি চেয়েছেন ${o.asked_price ?? "?"} টাকা।`
                  : `offered ${o.offered_price ?? "?"} Tk for ${crop(o.crop_en, o.crop_bn)} instead of your ${o.asked_price ?? "?"} Tk.`}
              </li>
            ))}
          </ol>
        </section>
      )}

      {data.messages.length > 0 && (
        <section className={card} aria-label={bn ? "বার্তা" : "Messages"}>
          <h3 className={sectionTitle}>{bn ? "নতুন বার্তা" : "New messages"}</h3>
          <ol className="space-y-1 text-sm">
            {data.messages.map((m, i) => (
              <li key={`${m.buyer_code}-${m.last_at}`}>
                {i + 1}. <b>{m.buyer_code}</b> – {m.buyer_name}:{" "}
                {bn
                  ? `${crop(m.crop_en, m.crop_bn)} নিয়ে ${m.count} টি বার্তা`
                  : `${m.count} message${m.count > 1 ? "s" : ""} about ${crop(m.crop_en, m.crop_bn)}`}
              </li>
            ))}
          </ol>
        </section>
      )}

      {data.bid_results.length > 0 && (
        <section className={card} aria-label={bn ? "প্রস্তাবের উত্তর" : "Bid answers"}>
          <h3 className={sectionTitle}>{bn ? "আপনার প্রস্তাবের উত্তর" : "Answers to your bids"}</h3>
          <ol className="space-y-1 text-sm">
            {data.bid_results.map((b, i) => (
              <li key={`${b.buyer_name}-${b.crop_en}-${i}`}>
                {i + 1}. {b.buyer_name}:{" "}
                {bn
                  ? `${crop(b.crop_en, b.crop_bn)} ${b.price_per_kg} টাকা – ${b.status === "accepted" ? "গ্রহণ করেছে" : "বাতিল করেছে"}`
                  : `${crop(b.crop_en, b.crop_bn)} at ${b.price_per_kg} Tk – ${b.status}`}
              </li>
            ))}
          </ol>
        </section>
      )}

      {data.notifications.length > 0 && (
        <section className={card} aria-label={bn ? "নোটিফিকেশন" : "Notifications"}>
          <h3 className={sectionTitle}>{bn ? "নোটিফিকেশন" : "Notifications"}</h3>
          <ol className="space-y-1 text-sm">
            {data.notifications.map((n, i) => (
              <li key={`${n.title}-${n.sent_at}-${i}`}>
                {i + 1}. {n.title}
                {n.body ? ` – ${n.body}` : ""}
              </li>
            ))}
          </ol>
        </section>
      )}

      {data.posts_total > 0 && (
        <section className={card} aria-label={bn ? "নতুন পোস্ট" : "New posts"}>
          <h3 className={sectionTitle}>
            {bn
              ? `ক্রেতাদের নতুন পোস্ট (${data.posts_total})`
              : `New buyer posts (${data.posts_total})`}
          </h3>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} width={28} />
                <Tooltip />
                <Bar dataKey="count" fill="var(--color-primary, #16a34a)" radius={[4, 4, 0, 0]}>
                  <LabelList dataKey="count" position="top" />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {data.matching_posts.length > 0 && (
            <div className="space-y-1 pt-1">
              <h4 className="text-xs font-semibold text-muted-foreground">
                {bn ? "আপনার ফসলের সাথে মেলে" : "Matching your crops"}
              </h4>
              <ul className="space-y-1 text-sm">
                {data.matching_posts.map((p) => (
                  <li key={p.request_id}>
                    {p.buyer_name}:{" "}
                    {bn
                      ? `${crop(p.crop_en, p.crop_bn)} ${p.quantity_kg} কেজি, ${p.price_low ?? p.price_high}–${p.price_high} টাকা, ${p.needed_by} এর মধ্যে`
                      : `${crop(p.crop_en, p.crop_bn)} ${p.quantity_kg} kg, ${p.price_low ?? p.price_high}–${p.price_high} Tk, needed by ${p.needed_by}`}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
