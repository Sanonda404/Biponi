import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  Minus,
  Plus,
  RotateCcw,
  Sprout,
  Wheat,
} from "lucide-react";
import { TransformWrapper, TransformComponent } from "react-zoom-pan-pinch";
import { useLanguage, LanguageSelect } from "../components/language-context";
import { Button } from "../components/ui/button";
import { useMarket } from "../components/market-context";
import { availableQty, personName } from "../lib/market";
import {
  areaListings,
  bnNumber,
  crops,
  demoYield,
  heatLevel,
  quantityTotals,
  type AnalysisMode,
  type CropId,
} from "../lib/crop-analysis";
import geography from "../data/bangladesh-map.json";

function amountText(totals: Record<string, number>) {
  return (
    Object.entries(totals)
      .filter(([, value]) => value > 0)
      .map(
        ([unit, value]) =>
          `${bnNumber(value)} ${unit === "ton" ? "টন" : unit === "piece" ? "টি" : unit}`,
      )
      .join(" + ") || "০ টন"
  );
}

export function CropMapPage() {
  const { t } = useLanguage();
  const { listings, role } = useMarket();
  const [crop, setCrop] = useState<CropId>("rice");
  const [mode, setMode] = useState<AnalysisMode>("history");
  const [districtId, setDistrictId] = useState("");
  const [localId, setLocalId] = useState("");
  const [unionId, setUnionId] = useState("");
  const [village, setVillage] = useState("");
  const [hover, setHover] = useState("");

  const district = geography.districts.find((d) => d.id === districtId);
  const local = geography.upazilas.find((u) => u.id === localId);
  const locals = geography.upazilas.filter((u) => u.district === districtId);
  const unions = geography.unions.filter((u) => u.upazila === local?.code);
  const union = unions.find((u) => u.id === unionId);
  const cropName = crops.find((c) => c.id === crop)?.bn ?? "ধান";

  const selectedListings = district
    ? areaListings(
        listings,
        crop,
        district.name,
        district.bn,
        local?.bn,
        union?.bn,
        village,
      ).filter((l) => availableQty(l) > 0)
    : [];
  const districtListings = district
    ? areaListings(listings, crop, district.name, district.bn)
    : [];

  const metrics = useMemo(
    () =>
      geography.districts.map((d) => {
        const posts = areaListings(listings, crop, d.name, d.bn);
        const totals = quantityTotals(posts, mode === "sales");
        return {
          ...d,
          value:
            mode === "history" ? demoYield(crop, d.name) : (totals["ton"] ?? 0),
          posts,
          totals,
        };
      }),
    [crop, mode, listings],
  );

  const max = Math.max(...metrics.map((m) => m.value));

  const localMetrics = locals.map((u) => {
    const totals = district
      ? quantityTotals(
          areaListings(listings, crop, district.name, district.bn, u.bn),
          mode === "sales",
        )
      : {};
    return {
      ...u,
      value:
        mode === "history"
          ? demoYield(crop, district?.name ?? "", u.code)
          : (totals["ton"] ?? 0),
    };
  });

  const localMax = Math.max(0, ...localMetrics.map((m) => m.value));
  const ranking = [...metrics].sort((a, b) => b.value - a.value).slice(0, 5);

  function chooseDistrict(id: string) {
    setDistrictId(id);
    setLocalId("");
    setUnionId("");
    setVillage("");
  }

  const total =
    mode === "history"
      ? null
      : quantityTotals(
          listings.filter((l) =>
            crops
              .find((c) => c.id === crop)
              ?.terms.some((term) => l.crop.toLowerCase().includes(term)),
          ),
          mode === "sales",
        );

  return (
    <div lang="bn" className="crop-analysis min-h-screen bg-background">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2 text-primary">
            <Sprout className="size-7" />
            <span className="font-display text-2xl font-bold">
              {t("Biponi.")}
            </span>
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <LanguageSelect />
            <Button variant="outline" asChild>
              <Link to="/">
                <ArrowLeft />
                {t("বাজারে ফিরুন")}
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-2 flex items-center gap-2 text-sm text-primary">
              {t("কৃষি বিশ্লেষণ / বাংলাদেশ")}
            </p>
            <h1 className="text-3xl font-bold sm:text-4xl">
              {t("ফসল মানচিত্র")}
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {t("৬৪ জেলা · ফসলের প্রাপ্যতা ও উৎপাদনশীলতা")}
            </p>
          </div>
          <span className="rounded border border-accent bg-accent/40 px-3 py-2 text-xs text-accent-foreground">
            {t("নমুনা তথ্য · বাস্তব কৃষি পরিসংখ্যান নয়")}
          </span>
        </div>

        <div className="mb-5 flex flex-wrap gap-2" aria-label={t("ফসল নির্বাচন")}>
          {crops.map((c) => (
            <Button
              key={c.id}
              size="sm"
              variant={crop === c.id ? "default" : "outline"}
              aria-pressed={crop === c.id}
              onClick={() => setCrop(c.id)}
            >
              {c.id === "rice" || c.id === "wheat" ? <Wheat /> : <Sprout />}
              {t(c.bn)}
            </Button>
          ))}
        </div>

        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-y py-3">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["history", "২০২৫ · নমুনা ফলন"],
                ["available", "বর্তমান প্রাপ্যতা"],
                ["sales", "নিশ্চিত লেনদেন"],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant={mode === value ? "secondary" : "ghost"}
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
              >
                {t(label)}
              </Button>
            ))}
          </div>
          <p className="text-sm font-medium">
            {t(
              mode === "history"
                ? "একক: টন / হেক্টর"
                : `সারা দেশ: ${amountText(total ?? {})}`,
            )}
          </p>
        </div>

        <TransformWrapper
          minScale={1}
          maxScale={12}
          limitToBounds
          centerOnInit
          wheel={{ step: 0.08 }}
          doubleClick={{ disabled: true }}
        >
          {({ zoomIn, zoomOut, resetTransform, zoomToElement }) => (
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
              <section className="min-w-0">
                <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      chooseDistrict("");
                      resetTransform();
                    }}
                  >
                    {t("বাংলাদেশ")}
                  </Button>
                  {district && (
                    <>
                      <ChevronRight className="size-4" />
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setLocalId("");
                          setUnionId("");
                          setVillage("");
                          zoomToElement(`district-${district.id}`, 3);
                        }}
                      >
                        {t(district.bn)}
                      </Button>
                    </>
                  )}
                  {local && (
                    <>
                      <ChevronRight className="size-4" />
                      <span>{t(local.bn)}</span>
                    </>
                  )}
                </div>

                <div className="map-surface relative overflow-hidden rounded-lg border bg-map-water">
                  <div className="absolute left-3 top-3 z-10 max-w-[65%] rounded bg-card/95 px-3 py-2 text-xs">
                    <b>{t(cropName)}</b>
                    <p className="mt-1 text-muted-foreground">
                      {t(
                        mode === "history"
                          ? "২০২৫ · নমুনা ফলন"
                          : mode === "sales"
                            ? "এই ডেমোর নিশ্চিত লেনদেন"
                            : "বর্তমান পোস্টের অবশিষ্ট পরিমাণ",
                      )}
                    </p>
                  </div>

                  <div className="absolute right-3 top-3 z-10 flex flex-col gap-1">
                    {[
                      { icon: Plus, label: "বড় করুন", action: () => zoomIn() },
                      {
                        icon: Minus,
                        label: "ছোট করুন",
                        action: () => zoomOut(),
                      },
                      {
                        icon: RotateCcw,
                        label: "পুরো বাংলাদেশ",
                        action: () => {
                          chooseDistrict("");
                          resetTransform();
                        },
                      },
                    ].map(({ icon: Icon, label, action }) => (
                      <Button
                        key={label}
                        size="icon"
                        variant="outline"
                        className="bg-card"
                        aria-label={t(label)}
                        title={t(label)}
                        onClick={action}
                      >
                        <Icon />
                      </Button>
                    ))}
                  </div>

                  <TransformComponent
                    wrapperClass="map-viewport"
                    contentClass="map-content"
                  >
                    <svg
                      viewBox="-15 -10 740 1000"
                      className="map-svg"
                      aria-label={t("বাংলাদেশের জেলা ও উপজেলার ফসল মানচিত্র")}
                    >
                      {metrics.map((d) => (
                        <path
                          id={`district-${d.id}`}
                          key={d.id}
                          d={d.path}
                          className={`map-region heat-${heatLevel(d.value, max)} ${districtId && districtId !== d.id ? "map-dimmed" : ""} ${districtId === d.id ? "map-selected" : ""}`}
                          role="button"
                          tabIndex={0}
                          aria-label={t(`${d.bn} জেলা`)}
                          onMouseEnter={() =>
                            setHover(
                              `${d.bn} · ${mode === "history" ? `${bnNumber(d.value)} টন/হেক্টর (নমুনা)` : amountText(d.totals)}`,
                            )
                          }
                          onMouseLeave={() => setHover("")}
                          onClick={() => {
                            chooseDistrict(d.id);
                            zoomToElement(`district-${d.id}`, 3);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              chooseDistrict(d.id);
                              zoomToElement(`district-${d.id}`, 3);
                            }
                          }}
                        >
                          <title>
                            {t(d.bn)}
                            {t(": ")}
                            {t(bnNumber(d.value))}{" "}
                            {t(
                              mode === "history" ? "টন/হেক্টর — নমুনা" : "টন",
                            )}
                          </title>
                        </path>
                      ))}

                      {district &&
                        localMetrics.map((u) => (
                          <path
                            id={`local-${u.id}`}
                            key={u.id}
                            d={u.path}
                            className={`map-region map-local heat-${heatLevel(u.value, localMax)} ${localId === u.id ? "map-selected" : ""}`}
                            role="button"
                            tabIndex={0}
                            aria-label={t(`${u.bn} উপজেলা`)}
                            onClick={() => {
                              setLocalId(u.id);
                              setUnionId("");
                              setVillage("");
                              zoomToElement(`local-${u.id}`, 6);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                setLocalId(u.id);
                                setUnionId("");
                                setVillage("");
                                zoomToElement(`local-${u.id}`, 6);
                              }
                            }}
                          >
                            <title>
                              {t(u.bn)}
                              {t("· ")}
                              {t(bnNumber(u.value))}{" "}
                              {t(
                                mode === "history" ? "টন/হেক্টর — নমুনা" : "টন",
                              )}
                            </title>
                          </path>
                        ))}

                      {(district ? localMetrics : metrics).map((d) => (
                        <text
                          key={d.id}
                          x={d.center[0]}
                          y={d.center[1]}
                          textAnchor="middle"
                          className={
                            district ? "map-label map-label-local" : "map-label"
                          }
                        >
                          {t(d.bn)}
                        </text>
                      ))}

                      <text x="280" y="915" className="map-sea-label" textAnchor="middle">
                        {t("বঙ্গোপসাগর")}
                      </text>
                    </svg>
                  </TransformComponent>

                  {hover && (
                    <p
                      className="pointer-events-none absolute bottom-3 left-3 right-3 rounded bg-card/95 p-2 text-center text-xs"
                      role="status"
                    >
                      {t(hover)}
                    </p>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
                  {[
                    "তথ্য নেই / শূন্য",
                    "অতি কম",
                    "কম",
                    "মাঝারি",
                    "বেশি",
                    "সর্বাধিক",
                  ].map((label, i) => (
                    <span key={label} className="flex items-center gap-1.5">
                      <i className={`heat-swatch heat-${i}`} />
                      {t(label)}
                    </span>
                  ))}
                </div>

                <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                  {t(
                    mode === "history"
                      ? "রং: নমুনা টন/হেক্টর; জেলা ও উপজেলা স্তরের তুলনা আলাদা।"
                      : "রং: অবশিষ্ট বা নিশ্চিত টন; টুকরা হিসেবে বিক্রি হওয়া ফসল আলাদা দেখানো হয়। সাদা মানে পোস্ট/তথ্য নেই, জমিতে ফসল নেই এমন নয়।",
                  )}
                </p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {t(
                    "সীমানা: geoBoundaries / BBS / OCHA, ২০২০ · CC BY 4.0; নাম: Bangladesh Geocode (MIT)। কিছু পৌর/শহর এলাকা উপজেলা সীমানার অন্তর্ভুক্ত।",
                  )}
                </p>
              </section>

              <aside className="min-w-0 space-y-6 lg:border-l lg:pl-6">
                <div className="space-y-3">
                  <h2 className="text-lg font-semibold">{t("এলাকা নির্বাচন")}</h2>
                  <label className="block text-xs">
                    {t("জেলা")}
                    <select
                      aria-label={t("জেলা নির্বাচন")}
                      className="map-select mt-1"
                      value={districtId}
                      onChange={(e) => {
                        chooseDistrict(e.target.value);
                        if (e.target.value)
                          zoomToElement(`district-${e.target.value}`, 3);
                        else resetTransform();
                      }}
                    >
                      <option value="">{t("সারা বাংলাদেশ")}</option>
                      {[...geography.districts]
                        .sort((a, b) => a.bn.localeCompare(b.bn, "bn"))
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            {t(d.bn)}
                          </option>
                        ))}
                    </select>
                  </label>

                  <label className="block text-xs">
                    {t("উপজেলা / থানা")}
                    <select
                      aria-label={t("উপজেলা নির্বাচন")}
                      disabled={!district}
                      className="map-select mt-1"
                      value={localId}
                      onChange={(e) => {
                        setLocalId(e.target.value);
                        setUnionId("");
                        setVillage("");
                        if (e.target.value)
                          zoomToElement(`local-${e.target.value}`, 6);
                        else if (district)
                          zoomToElement(`district-${district.id}`, 3);
                      }}
                    >
                      <option value="">{t("পুরো জেলা")}</option>
                      {locals.map((u) => (
                        <option key={u.id} value={u.id}>
                          {t(u.bn)}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block text-xs">
                    {t("ইউনিয়ন")}
                    <select
                      aria-label={t("ইউনিয়ন নির্বাচন")}
                      disabled={!local}
                      className="map-select mt-1"
                      value={unionId}
                      onChange={(e) => {
                        setUnionId(e.target.value);
                        setVillage("");
                      }}
                    >
                      <option value="">{t("সব ইউনিয়ন")}</option>
                      {unions.map((u) => (
                        <option key={u.id} value={u.id}>
                          {t(u.bn)}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block text-xs">
                    {t("গ্রাম")}
                    <input
                      aria-label={t("গ্রাম অনুসন্ধান")}
                      disabled={!local}
                      className="map-select mt-1"
                      value={village}
                      onChange={(e) => setVillage(e.target.value)}
                      placeholder={t("গ্রামের নাম")}
                    />
                  </label>

                  {local && (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {t(
                        "ইউনিয়ন ও গ্রামের নির্ভরযোগ্য সীমানা নেই; নাম অনুযায়ী পোস্ট ছাঁকা হয়। পুরোনো পোস্টে উপজেলা/গ্রাম লেখা না থাকলে শুধু জেলা স্তরে দেখা যায়।",
                      )}
                    </p>
                  )}
                </div>

                <div className="border-y py-5">
                  <p className="text-sm text-muted-foreground">
                    {t(
                      district
                        ? [district.bn, local?.bn, union?.bn, village]
                            .filter(Boolean)
                            .join(" / ")
                        : "সারা বাংলাদেশ",
                    )}
                  </p>
                  <h2 className="mt-2 text-2xl font-bold">{t(cropName)}</h2>

                  {district ? (
                    <>
                      <p className="mt-4 text-xs text-muted-foreground">
                        {t("বর্তমানে উপলব্ধ")}
                      </p>
                      <p
                        className="mt-1 text-2xl font-semibold text-primary"
                        data-testid="available-total"
                      >
                        {t(amountText(quantityTotals(selectedListings)))}
                      </p>
                      <p className="mt-2 text-xs text-muted-foreground">
                        {t(bnNumber(selectedListings.length))}
                        {t("টি বিক্রয় পোস্ট")}
                      </p>
                      <div className="mt-4 grid grid-cols-2 gap-4 border-t pt-4">
                        <div>
                          <p className="text-xs text-muted-foreground">
                            {t("২০২৫ ফলন · নমুনা")}
                          </p>
                          <p className="mt-1 font-semibold">
                            {t(
                              unionId || village
                                ? "তথ্য নেই"
                                : `${bnNumber(demoYield(crop, district.name, local?.code))} টন/হেক্টর`,
                            )}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">
                            {t("নিশ্চিত লেনদেন · ডেমো")}
                          </p>
                          <p className="mt-1 font-semibold">
                            {t(
                              amountText(
                                quantityTotals(
                                  areaListings(
                                    listings,
                                    crop,
                                    district.name,
                                    district.bn,
                                    local?.bn,
                                    union?.bn,
                                    village,
                                  ),
                                  true,
                                ),
                              ),
                            )}
                          </p>
                        </div>
                      </div>
                    </>
                  ) : (
                    <p className="mt-3 text-sm text-muted-foreground">
                      {t("জেলা অনুযায়ী ফলন ও প্রাপ্যতা")}
                    </p>
                  )}
                </div>

                <div>
                  <h3 className="mb-3 text-sm font-semibold">
                    {t(
                      mode === "history"
                        ? "নমুনা ফলনে এগিয়ে"
                        : "টন হিসেবে এগিয়ে",
                    )}
                  </h3>
                  {ranking
                    .filter((d) => d.value > 0)
                    .map((d, i) => (
                      <Button
                        key={d.id}
                        variant="ghost"
                        className="mb-1 h-auto w-full justify-between px-0 py-2 text-sm"
                        onClick={() => {
                          chooseDistrict(d.id);
                          zoomToElement(`district-${d.id}`, 3);
                        }}
                      >
                        <span className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground">
                            {t(bnNumber(i + 1))}
                          </span>
                          {t(d.bn)}
                        </span>
                        <span>
                          {t(bnNumber(d.value))}{" "}
                          <span className="text-xs text-muted-foreground">
                            {t(mode === "history" ? "টন/হে." : "টন")}
                          </span>
                        </span>
                      </Button>
                    ))}
                  {ranking.every((d) => d.value === 0) && (
                    <p className="text-sm text-muted-foreground">
                      {t("এই ফসলের টন হিসেবে তথ্য নেই।")}
                    </p>
                  )}
                </div>

                <div className="border-l-2 border-accent pl-3 text-xs leading-relaxed text-muted-foreground">
                  <h3 className="mb-2 font-semibold text-foreground">
                    {t("কৃষকের সিদ্ধান্ত")}
                  </h3>
                  {t(
                    "বিক্রির পরিমাণ জমির উৎপাদনশীলতা বা মাটির উপযোগিতা প্রমাণ করে না। বাস্তব ফলনের জন্য জমির আয়তন ও সম্পূর্ণ ফসলের হিসাব দরকার। ফসল বাছার আগে মাটি পরীক্ষা ও স্থানীয় কৃষি কর্মকর্তার পরামর্শ নিন।",
                  )}
                </div>
              </aside>
            </div>
          )}
        </TransformWrapper>

        {district && (
          <section className="mt-8 border-t pt-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-bold">
                {t(district.bn)}
                {t("· কৃষকের বিক্রয় পোস্ট")}
              </h2>
              <span className="text-xs text-muted-foreground">
                {t(bnNumber(selectedListings.length))}
                {t("টি পোস্ট · একই বাজারের তথ্য")}
              </span>
            </div>

            {selectedListings.length === 0 ? (
              <p className="py-6 text-sm text-muted-foreground">
                {t("নির্বাচিত এলাকায় এই ফসলের বিক্রয় পোস্ট নেই।")}
                {t(
                  local && districtListings.length > 0
                    ? " জেলা স্তরে পোস্ট আছে; সেগুলোর উপজেলা উল্লেখ করা হয়নি।"
                    : "",
                )}
              </p>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {selectedListings.map((l) => (
                  <article
                    key={l.id}
                    className="overflow-hidden rounded-lg border bg-card"
                  >
                    <img
                      src={l.image}
                      alt={t(l.crop)}
                      className="aspect-16/8 w-full object-cover"
                    />
                    <div className="space-y-3 p-4">
                      <h3 className="font-semibold">{t(l.crop)}</h3>
                      <p className="text-xs text-muted-foreground">
                        {t(personName(l.farmerId))}
                        {t("· ")}
                        {t(district.bn)}
                      </p>
                      <p className="flex flex-wrap justify-between gap-2 text-sm">
                        <b className="text-primary">
                          {t("৳")}
                          {t(bnNumber(l.price))}
                          {t("/ ")}
                          {t(
                            l.unit === "kg"
                              ? "কেজি"
                              : l.unit === "maund"
                                ? "মণ"
                                : l.unit,
                          )}
                        </b>
                        <span>
                          {t(bnNumber(availableQty(l)))}{" "}
                          {t(
                            l.unit === "kg"
                              ? "কেজি"
                              : l.unit === "maund"
                                ? "মণ"
                                : l.unit,
                          )}
                          {t("উপলব্ধ")}
                        </span>
                      </p>
                      <Button asChild className="w-full">
                        <Link to={`/?listing=${l.id}`}>
                          {t(
                            role === "buyer"
                              ? "পোস্ট দেখুন ও প্রস্তাব দিন"
                              : "বাজারে পোস্ট দেখুন",
                          )}
                          <ArrowUpRight />
                        </Link>
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}