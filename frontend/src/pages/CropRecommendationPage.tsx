import { Link } from "react-router-dom";
import { ArrowLeft, Sprout } from "lucide-react";
import { useEffect, useState } from "react";
import { LanguageSelect, useLanguage } from "../components/language-context";
import { Button } from "../components/ui/button";
import { useCropRecommendations } from "../hooks/use-crop-recommendations";
import { usePriceForecastData } from "../hooks/use-price-forecast";
import { predictedPrice, profits, rankCrops } from "../lib/best-crops";

const months = Array.from({ length: 12 }, (_, i) => i + 1);
const colors = [
  "bg-emerald-500",
  "bg-amber-500",
  "bg-sky-500",
  "bg-fuchsia-500",
  "bg-lime-600",
  "bg-rose-500",
];
const sel = "w-full rounded-xl border-2 bg-background p-4 text-lg";
export default function CropRecommendationPage() {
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
  const [district, setDistrict] = useState("");
  const [upa, setUpa] = useState("");
  const [pick, setPick] = useState(0);
  const [page, setPage] = useState(0);
  const [crop, setCrop] = useState("");
  const [f, setF] = useState({ bigha: "", spend: "", price: "", date: "" });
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
      <div className="p-8 text-center">
        {T("Loading crop information…", "ফসলের তথ্য লোড হচ্ছে…")}
      </div>
    );
  }

  if (recommendationsError || !data) {
    return (
      <div className="space-y-4 p-8 text-center">
        <h1>{T("Crop information is unavailable right now.", "এই মুহূর্তে ফসলের তথ্য পাওয়া যাচ্ছে না।")}</h1>
        <Button onClick={() => void refetchRecommendations()}>
          {T("Try again", "আবার চেষ্টা করুন")}
        </Button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-50 to-amber-50">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-4">
          <Button variant="ghost" asChild>
            <Link to="/">
              <ArrowLeft />
              {T("Marketplace", "বাজার")}
            </Link>
          </Button>
          <LanguageSelect />
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-8 px-4 py-8">
        <h1 className="flex items-center gap-2 font-display text-3xl font-bold text-emerald-800">
          <Sprout className="size-8" />
          {T("Best crop recommendations", "সেরা ফসলের সুপারিশ")}
        </h1>
        <section className="space-y-4 rounded-2xl border-2 border-emerald-300 bg-card p-5">
          <h2 className="text-xl font-semibold">
            1. {T("Your location", "আপনার এলাকা")}
          </h2>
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
        </section>
        <section className="space-y-4 rounded-2xl border-2 border-sky-300 bg-card p-5">
          <h2 className="text-xl font-semibold">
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
        {district && upa && (
          <section className="space-y-4">
            <h2 className="text-xl font-semibold">
              3. {T("Best crops", "সেরা ফসল")} — {mName(month)}
            </h2>
            <div className="grid gap-4 sm:grid-cols-3">
              {ranked.slice(page * 3, page * 3 + 3).map((c, i) => (
                <button
                  key={c.name}
                  onClick={() => setCrop(c.name)}
                  className={`${colors[(page * 3 + i) % colors.length]} rounded-2xl p-5 text-left text-white shadow-lg ring-offset-2 ${crop === c.name ? "ring-4 ring-emerald-900" : ""}`}
                >
                  <p className="text-2xl font-bold">{c.name}</p>
                  <p className="mt-2 text-lg">
                    {num(c.yield_kg_per_decimal.mid)}{" "}
                    {T("kg / decimal", "কেজি / শতক")}
                  </p>
                  <p>
                    {T("Plant", "রোপণ")}:{" "}
                    {c.planting_months.map(mName).join(", ")}
                  </p>
                  {c.offMonth && (
                    <span className="mt-2 inline-block rounded-full bg-orange-600 px-3 py-1 text-sm font-semibold">
                      {T("Off-month", "মৌসুম নয়")}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div className="flex gap-3">
              <Button
                size="lg"
                variant="outline"
                disabled={page === 0}
                onClick={() => setPage(page - 1)}
              >
                {T("Back", "পেছনে")}
              </Button>
              <Button
                size="lg"
                disabled={(page + 1) * 3 >= ranked.length}
                onClick={() => setPage(page + 1)}
              >
                {T("Next 3", "পরের ৩টি")}
              </Button>
            </div>
          </section>
        )}
        {info && (
          <section className="space-y-4 rounded-2xl border-2 bg-card p-5">
            <h2 className="text-xl font-semibold">
              4. {T("14-day weather", "১৪ দিনের আবহাওয়া")} — {crop}
            </h2>
            {weatherLoading ? (
              <p>{T("Loading weather…", "আবহাওয়া আসছে…")}</p>
            ) : weatherError || !w ? (
              <p className="text-red-700">
                {T(
                  "Weather is unavailable right now.",
                  "এখন আবহাওয়া পাওয়া যাচ্ছে না।",
                )}
              </p>
            ) : (
              <>
                <p
                  className={`rounded-xl p-4 text-lg font-semibold text-white ${risky ? "bg-red-600" : "bg-emerald-600"}`}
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
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {w.time.map((d, i) => (
                    <div
                      key={d}
                      className="rounded-xl bg-gradient-to-br from-sky-100 to-amber-100 p-3"
                    >
                      <p className="text-sm font-semibold">
                        {new Date(d).toLocaleDateString(loc, {
                          day: "numeric",
                          month: "short",
                        })}
                      </p>
                      <p className="text-red-600">
                        ↑ {num(w.temperature_2m_max[i] ?? 0)}°
                      </p>
                      <p className="text-sky-700">
                        ↓ {num(w.temperature_2m_min[i] ?? 0)}°
                      </p>
                      <p>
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
          <section className="space-y-4 rounded-2xl border-2 border-amber-300 bg-card p-5">
            <h2 className="text-xl font-semibold">5. {T("Profit", "লাভ")}</h2>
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
                  <label key={k} className="block space-y-2 text-lg">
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
            {pricesLoading && (
              <p className="text-sm text-muted-foreground">
                {T("Loading price forecasts…", "দামের পূর্বাভাস লোড হচ্ছে…")}
              </p>
            )}
            {pricesError && (
              <div className="text-sm text-red-700">
                <p>{T("Price forecasts are unavailable.", "দামের পূর্বাভাস পাওয়া যাচ্ছে না।")}</p>
                <button className="underline" onClick={() => void refetchPrices()}>
                  {T("Retry", "আবার চেষ্টা করুন")}
                </button>
              </div>
            )}
            {pp && (
              <>
                <p className="text-lg">
                  {T("Predicted price used", "ব্যবহৃত সম্ভাব্য দাম")}:{" "}
                  <b>
                    {num(pp.price)} {T("Tk/kg", "টাকা/কেজি")}
                  </b>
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
                  ).map((r) => (
                    <div
                      key={r.k}
                      className={`rounded-2xl p-5 text-white ${r.profit < 0 ? "bg-red-600" : r.k === "low" ? "bg-amber-500" : r.k === "mid" ? "bg-emerald-600" : "bg-sky-600"}`}
                    >
                      <p className="font-semibold">
                        {r.k === "low"
                          ? T("Low", "কম")
                          : r.k === "mid"
                            ? T("Mid", "মাঝারি")
                            : T("High", "বেশি")}
                      </p>
                      <p className="text-2xl font-bold">
                        {num(r.profit)} {T("Tk", "টাকা")}
                      </p>
                      <p className="text-sm">
                        {num(r.kg)} {T("kg harvest", "কেজি ফলন")}
                      </p>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  {T(
                    "District-level yields; the same for every upazila. 1 bigha = 33 decimals. Estimates, not guarantees.",
                    "জেলা পর্যায়ের ফলন, সব উপজেলায় একই। ১ বিঘা = ৩৩ শতক। এটি অনুমান, নিশ্চয়তা নয়।",
                  )}
                </p>
              </>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
