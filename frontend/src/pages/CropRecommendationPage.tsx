import { Sprout } from "lucide-react";
import { useEffect, useState } from "react";
import { useLanguage } from "../components/language-context";
import { Button } from "../components/ui/button";
import { useCropRecommendations } from "../hooks/use-crop-recommendations";
import { usePriceForecastData } from "../hooks/use-price-forecast";
import { predictedPrice, profits, rankCrops } from "../lib/best-crops";
import { cn } from "../lib/utils";

const months = Array.from({ length: 12 }, (_, i) => i + 1);

const sel =
  "h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base text-foreground transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50";

export type CropRecommendationInitial = {
  district?: string;
  upazila?: string;
  month?: number;
  bigha?: string;
  spend?: string;
  price?: string;
  date?: string;
};

type CropRecommendationPageProps = {
  /** Values the voice assistant collected. Seeds the same inputs a farmer would fill in. */
  initial?: CropRecommendationInitial;
  /** Inside the assistant popup: drop the page header and outer padding. */
  embedded?: boolean;
};

export default function CropRecommendationPage({
  initial,
  embedded = false,
}: CropRecommendationPageProps = {}) {
  const { language } = useLanguage();
  const T = (en: string, bn: string) => (language === "bn" ? bn : en);
  const loc = language === "bn" ? "bn-BD" : "en";
  const mName = (m: number) =>
    new Intl.DateTimeFormat(loc, { month: "long", timeZone: "UTC" }).format(
      new Date(Date.UTC(2026, m - 1, 1)),
    );

  const {
    data,
    loading: recommendationsLoading,
    error: recommendationsError,
    refetch: refetchRecommendations,
  } = useCropRecommendations();
  const {
    data: priceData,
    loading: pricesLoading,
    error: pricesError,
    refetch: refetchPrices,
  } = usePriceForecastData();

    const [district, setDistrict] = useState(initial?.district ?? "");
  const [upa, setUpa] = useState(initial?.upazila ?? "");
  const [pick, setPick] = useState(initial?.month ?? 0);
  const [page, setPage] = useState(0);
  const [crop, setCrop] = useState("");
  const [f, setF] = useState({
    bigha: initial?.bigha ?? "",
    spend: initial?.spend ?? "",
    price: initial?.price ?? "",
    date: initial?.date ?? "",
  });
  
  const month = pick || new Date().getMonth() + 1;
  const upas = (data?.upazilas ?? []).filter((u) => u.district === district);
  const u = upas.find((x) => x.name_en === upa);
  const ranked = district
    ? rankCrops(data?.districts[district]?.crops ?? {}, month)
    : [];
  const info = ranked.find((c) => c.name === crop);

  const [weatherData, setWeatherData] = useState<{
    time: string[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_sum: number[];
  } | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState(false);

  useEffect(() => {
    if (!u || !crop) {
      setWeatherData(null);
      setWeatherLoading(false);
      setWeatherError(false);
      return;
    }

    const controller = new AbortController();
    const loadWeather = async () => {
      setWeatherLoading(true);
      setWeatherError(false);
      setWeatherData(null);
      try {
        const response = await fetch(
          `https://api.open-meteo.com/v1/forecast?latitude=${u.lat}&longitude=${u.lon}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&forecast_days=14&timezone=auto`,
          { signal: controller.signal },
        );
        if (!response.ok) throw new Error("Weather request failed");
        const result = await response.json();
        setWeatherData(result.daily);
      } catch {
        if (!controller.signal.aborted) setWeatherError(true);
      } finally {
        if (!controller.signal.aborted) setWeatherLoading(false);
      }
    };

    void loadWeather();
    return () => controller.abort();
  }, [u?.lat, u?.lon, crop]);

  const w = weatherData;
  const minT = w ? Math.min(...w.temperature_2m_min) : 0;
  const maxT = w ? Math.max(...w.temperature_2m_max) : 0;
  const risky =
    info && w && (minT < info.crop_min_temp_c || maxT > info.crop_max_temp_c);
  const n = (s: string) =>
    Number(s.replace(/[০-৯]/g, (c) => String("০১২৩৪৫৬৭৮৯".indexOf(c))));
  const ready =
    info && n(f.bigha) > 0 && f.spend !== "" && n(f.price) > 0 && f.date;
  const pp = ready ? predictedPrice(crop, n(f.price), priceData ?? []) : null;
  const num = (x: number) =>
    x.toLocaleString(loc, { maximumFractionDigits: 1 });

  if (recommendationsLoading) {
    return (
      <div className="mx-auto max-w-4xl p-8 text-center text-muted-foreground">
        {T("Loading crop information…", "ফসলের তথ্য লোড হচ্ছে…")}
      </div>
    );
  }

  if (recommendationsError || !data) {
    return (
      <div className="mx-auto max-w-4xl space-y-4 p-8 text-center">
        <h1 className="text-lg font-semibold text-foreground">
          {T(
            "Crop information is unavailable right now.",
            "এই মুহূর্তে ফসলের তথ্য পাওয়া যাচ্ছে না।",
          )}
        </h1>
        <Button onClick={() => void refetchRecommendations()}>
          {T("Try again", "আবার চেষ্টা করুন")}
        </Button>
      </div>
    );
  }

  return (
      <div
      className={
        embedded
          ? "space-y-5"
          : "mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 lg:py-8"
      }
    >
      <header className={cn("space-y-1", embedded && "hidden")}>
        <h1 className="flex items-center gap-2.5 font-display text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Sprout className="size-6" aria-hidden />
          </span>
          {T("Best Crops to Grow", "কোন ফসল লাগাবেন")}
        </h1>
        <p className="text-sm text-muted-foreground sm:text-base">
          {T(
            "Pick your area and season to see suitable crops, 14-day weather, and expected profit.",
            "আপনার এলাকা ও মাস বেছে নিয়ে উপযোগী ফসল, ১৪ দিনের আবহাওয়া এবং সম্ভাব্য লাভ দেখুন।",
          )}
        </p>
      </header>

      <div className="grid gap-4 sm:grid-cols-2">
        <section className="space-y-3 rounded-2xl border bg-card p-5 shadow-xs">
          <h2 className="text-lg font-bold text-foreground">
            1. {T("Your location", "আপনার এলাকা")}
          </h2>
          <div className="space-y-3">
            <select
              aria-label={T("District", "জেলা")}
              className={sel}
              value={district}
              onChange={(e) => {
                setDistrict(e.target.value);
                setUpa("");
                setCrop("");
                setPage(0);
              }}
            >
              <option value="">{T("Choose district", "জেলা বাছুন")}</option>
              {Object.keys(data.districts)
                .sort()
                .map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
            </select>
            <select
              aria-label={T("Upazila", "উপজেলা")}
              className={sel}
              disabled={!district}
              value={upa}
              onChange={(e) => setUpa(e.target.value)}
            >
              <option value="">{T("Choose upazila", "উপজেলা বাছুন")}</option>
              {upas.map((x) => (
                <option key={x.name_en} value={x.name_en}>
                  {x.name_en} — {x.name_bn}
                </option>
              ))}
            </select>
          </div>
        </section>

        <section className="space-y-3 rounded-2xl border bg-card p-5 shadow-xs">
          <h2 className="text-lg font-bold text-foreground">
            2. {T("Month (optional)", "মাস (ঐচ্ছিক)")}
          </h2>
          <select
            aria-label={T("Month", "মাস")}
            className={sel}
            value={pick}
            onChange={(e) => {
              setPick(Number(e.target.value));
              setPage(0);
              setCrop("");
            }}
          >
            <option value={0}>
              {T("Today (auto)", "আজ (স্বয়ংক্রিয়)")} —{" "}
              {mName(new Date().getMonth() + 1)}
            </option>
            {months.map((m) => (
              <option key={m} value={m}>
                {mName(m)}
              </option>
            ))}
          </select>
        </section>
      </div>

      {district && upa && (
        <section className="space-y-4 rounded-2xl border bg-card p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-foreground">
                3. {T("Best crops", "সেরা ফসল")} — {mName(month)}
              </h2>
              <p className="text-sm text-muted-foreground">
                {T(
                  "Tap a crop card to check weather safety and estimate your profit.",
                  "আবহাওয়া ও সম্ভাব্য লাভ দেখতে যেকোনো ফসলের ওপর চাপুন।",
                )}
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            {ranked.slice(page * 3, page * 3 + 3).map((c) => {
              const selected = crop === c.name;
              return (
                <button
                  key={c.name}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setCrop(c.name)}
                  className={cn(
                    "flex flex-col justify-between rounded-2xl border-2 p-5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected
                      ? "border-primary bg-primary text-primary-foreground shadow-sm"
                      : "border-border bg-background text-foreground hover:border-primary/50 hover:bg-muted/40",
                  )}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xl font-bold">{c.name}</p>
                      {c.offMonth && (
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold",
                            selected
                              ? "bg-primary-foreground/20 text-primary-foreground"
                              : "bg-amber-500/15 text-amber-800 dark:text-amber-200",
                          )}
                        >
                          {T("Off-month", "মৌসুম নয়")}
                        </span>
                      )}
                    </div>
                    <p
                      className={cn(
                        "mt-2 text-base font-semibold",
                        selected ? "text-primary-foreground" : "text-primary",
                      )}
                    >
                      {num(c.yield_kg_per_decimal.mid)}{" "}
                      {T("kg / decimal", "কেজি / শতক")}
                    </p>
                  </div>
                  <p
                    className={cn(
                      "mt-3 text-xs leading-relaxed",
                      selected
                        ? "text-primary-foreground/85"
                        : "text-muted-foreground",
                    )}
                  >
                    {T("Plant", "রোপণ")}:{" "}
                    {c.planting_months.map(mName).join(", ")}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="flex gap-3 pt-1">
            <Button
              type="button"
              size="lg"
              variant="outline"
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
              className="min-h-11 rounded-xl"
            >
              {T("Back", "পেছনে")}
            </Button>
            <Button
              type="button"
              size="lg"
              disabled={(page + 1) * 3 >= ranked.length}
              onClick={() => setPage(page + 1)}
              className="min-h-11 rounded-xl"
            >
              {T("Next 3", "পরের ৩টি")}
            </Button>
          </div>
        </section>
      )}

      {info && (
        <section className="space-y-4 rounded-2xl border bg-card p-5 shadow-xs">
          <h2 className="text-lg font-bold text-foreground">
            4. {T("14-day weather", "১৪ দিনের আবহাওয়া")} — {crop}
          </h2>
          {weatherLoading ? (
            <p className="text-sm text-muted-foreground">
              {T("Loading weather…", "আবহাওয়া আসছে…")}
            </p>
          ) : weatherError || !w ? (
            <p className="rounded-xl border border-destructive/30 bg-destructive/10 p-3.5 text-sm font-medium text-destructive">
              {T(
                "Weather is unavailable right now.",
                "এখন আবহাওয়া পাওয়া যাচ্ছে না।",
              )}
            </p>
          ) : (
            <>
              <p
                className={cn(
                  "rounded-xl border p-4 text-base font-semibold",
                  risky
                    ? "border-destructive/40 bg-destructive/10 text-destructive"
                    : "border-emerald-600/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200",
                )}
              >
                {risky
                  ? T(
                      `Warning: temperature ${num(minT)}–${num(maxT)} °C is outside this crop's safe ${info.crop_min_temp_c}–${info.crop_max_temp_c} °C`,
                      `সতর্কতা: তাপমাত্রা ${num(minT)}–${num(maxT)} °C, এই ফসলের নিরাপদ সীমা ${num(info.crop_min_temp_c)}–${num(info.crop_max_temp_c)} °C`,
                    )
                  : T(
                      "Safe: weather fits this crop",
                      "নিরাপদ: আবহাওয়া এই ফসলের উপযোগী",
                    )}
              </p>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-7">
                {w.time.map((d, i) => (
                  <div
                    key={d}
                    className="space-y-1 rounded-xl border bg-muted/30 p-3 text-sm"
                  >
                    <p className="font-semibold text-foreground">
                      {new Date(d).toLocaleDateString(loc, {
                        day: "numeric",
                        month: "short",
                      })}
                    </p>
                    <p className="font-medium text-destructive">
                      ↑ {num(w.temperature_2m_max[i] ?? 0)}°
                    </p>
                    <p className="font-medium text-primary">
                      ↓ {num(w.temperature_2m_min[i] ?? 0)}°
                    </p>
                    <p className="text-xs text-muted-foreground">
                      💧 {num(w.precipitation_sum[i] ?? 0)} {T("mm", "মিমি")}
                    </p>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      {info && (
        <section className="space-y-4 rounded-2xl border bg-card p-5 shadow-xs">
          <h2 className="text-lg font-bold text-foreground">
            5. {T("Profit", "লাভ")}
          </h2>
          <div className="space-y-4">
            {(
              [
                [
                  "bigha",
                  T("a) Total land (bigha)", "ক) মোট জমি (বিঘা)"),
                  "number",
                ],
                [
                  "spend",
                  T(
                    "b) Total spending: fertilizer + workers + irrigation (Taka)",
                    "খ) মোট খরচ: সার + শ্রমিক + সেচ (টাকা)",
                  ),
                  "number",
                ],
                [
                  "price",
                  T(
                    "c) Today's market price (Taka per kg)",
                    "গ) আজকের বাজারদর (টাকা প্রতি কেজি)",
                  ),
                  "number",
                ],
                [
                  "date",
                  T("d) Expected harvest date", "ঘ) সম্ভাব্য ফসল তোলার তারিখ"),
                  "date",
                ],
              ] as const
            ).map(
              ([k, label, type], i, all) =>
                (i === 0 || f[all[i - 1]![0]]) && (
                  <label
                    key={k}
                    className="block space-y-1.5 text-base font-medium text-foreground"
                  >
                    <span>{label}</span>
                    <input
                      type={type}
                      inputMode={type === "number" ? "decimal" : undefined}
                      className={sel}
                      value={f[k]}
                      onChange={(e) => setF({ ...f, [k]: e.target.value })}
                    />
                  </label>
                ),
            )}
          </div>

          {pricesLoading && (
            <p className="text-sm text-muted-foreground">
              {T("Loading price forecasts…", "দামের পূর্বাভাস লোড হচ্ছে…")}
            </p>
          )}
          {pricesError && (
            <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              <p>
                {T(
                  "Price forecasts are unavailable.",
                  "দামের পূর্বাভাস পাওয়া যাচ্ছে না।",
                )}
              </p>
              <button
                type="button"
                className="mt-1 font-semibold underline"
                onClick={() => void refetchPrices()}
              >
                {T("Retry", "আবার চেষ্টা করুন")}
              </button>
            </div>
          )}

          {pp && (
            <div className="space-y-4 border-t pt-4">
              <p className="text-base text-foreground">
                {T("Predicted price used", "ব্যবহৃত সম্ভাব্য দাম")}:{" "}
                <strong className="text-primary">
                  {num(pp.price)} {T("Tk/kg", "টাকা/কেজি")}
                </strong>
              </p>
              {!pp.modelled && (
                <p className="text-sm text-muted-foreground">
                  {T(
                    "No price model for this crop, using today's price",
                    "এই ফসলের দামের মডেল নেই, আজকের দাম ব্যবহার করা হয়েছে",
                  )}
                </p>
              )}
              <div className="grid gap-3 sm:grid-cols-3">
                {profits(
                  info.yield_kg_per_decimal,
                  n(f.bigha),
                  n(f.spend),
                  pp.price,
                ).map((r) => {
                  const isLoss = r.profit < 0;
                  return (
                    <div
                      key={r.k}
                      className={cn(
                        "rounded-2xl border p-5",
                        isLoss
                          ? "border-destructive/40 bg-destructive/10 text-destructive"
                          : r.k === "mid"
                            ? "border-primary/40 bg-primary/10 text-foreground"
                            : "border-border bg-muted/40 text-foreground",
                      )}
                    >
                      <p className="text-sm font-semibold text-muted-foreground">
                        {r.k === "low"
                          ? T("Low", "কম")
                          : r.k === "mid"
                            ? T("Mid", "মাঝারি")
                            : T("High", "বেশি")}
                      </p>
                      <p
                        className={cn(
                          "mt-1 text-2xl font-bold",
                          isLoss
                            ? "text-destructive"
                            : r.k === "mid"
                              ? "text-primary"
                              : "text-foreground",
                        )}
                      >
                        {num(r.profit)} {T("Tk", "টাকা")}
                      </p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {num(r.kg)} {T("kg harvest", "কেজি ফলন")}
                      </p>
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                {T(
                  "District-level yields; the same for every upazila. 1 bigha = 33 decimals. Estimates, not guarantees.",
                  "জেলা পর্যায়ের ফলন, সব উপজেলায় একই। ১ বিঘা = ৩৩ শতক। এটি অনুমান, নিশ্চয়তা নয়।",
                )}
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
