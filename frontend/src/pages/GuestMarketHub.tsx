import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  BadgeCheck,
  CalendarClock,
  CheckCircle2,
  Handshake,
  Layers,
  MapPin,
  MessageSquarePlus,
  Monitor,
  Moon,
  Package,
  PlusCircle,
  ShieldCheck,
  ShoppingBasket,
  Sprout,
  Star,
  Sun,
  Truck,
  Users,
} from "lucide-react";
import { LanguageSelect, useLanguage } from "../components/language-context";
import { Button } from "../components/ui/button";
import { SearchForm } from "../components/buyer/MarketplaceFilters";
import { farmerApi } from "../api/farmer_api";
import { publicHubApi } from "../api/publicHubApi";
import { savePublicReturnTo } from "../lib/public-return";
import { formatLongDate } from "../lib/farmer-listings";
import type {
  PublicActionIntent,
  PublicHubTab,
  PublicReturnTo,
  GeoOption,
  GeoDistrict
} from "../types/publicHub";
import type { ListingCard } from "../lib/marketplace-types";
import type { BuyRequestItem } from "../types/buyRequests";
import { cn } from "../lib/utils";

type ThemeMode = "system" | "light" | "dark";

const THEME_STORAGE_KEY = "biponi:theme";
const THEME_CYCLE: ThemeMode[] = ["system", "light", "dark"];

const QUICK_CATEGORIES = [
  { key: "all", en: "All Crops", bn: "সব ফসল", query: "" },
  { key: "rice", en: "Rice & Grains", bn: "চাল ও শস্য", query: "Rice" },
  { key: "veg", en: "Vegetables", bn: "শাকসবজি", query: "Potato" },
  { key: "onion", en: "Onion & Garlic", bn: "পেঁয়াজ ও রসুন", query: "Onion" },
  { key: "spice", en: "Spices", bn: "মসলা", query: "Chili" },
  { key: "fruit", en: "Fresh Fruits", bn: "তাজা ফল", query: "Mango" },
] as const;

function parseTab(raw: string | null): PublicHubTab {
  return raw === "buy-requests" ? "buy-requests" : "marketplace";
}

function readStoredTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") return raw;
  } catch {
    /* ignore */
  }
  return "system";
}

function applyThemeMode(mode: ThemeMode): void {
  const root = document.documentElement;
  const prefersDark =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = mode === "dark" || (mode === "system" && prefersDark);

  root.classList.toggle("dark", isDark);
  root.style.colorScheme = isDark ? "dark" : "light";
}

function resolveListingPhoto(item: ListingCard): string | null {
  const rec = item as unknown as {
    photo_url?: string | null;
    thumbnail_url?: string | null;
    image_url?: string | null;
    photos?: Array<string | { url?: string | null }>;
  };
  if (rec.photo_url) return rec.photo_url;
  if (rec.thumbnail_url) return rec.thumbnail_url;
  if (rec.image_url) return rec.image_url;
  const first = rec.photos?.[0];
  if (!first) return null;
  return typeof first === "string" ? first : first.url ?? null;
}

export function GuestMarketHub() {
  const { t, language } = useLanguage();
  const isBn = language === "bn";
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();

  // Keep latest `t` in a ref so effects never re-fire when `t` changes identity
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const [theme, setTheme] = useState<ThemeMode>(() => readStoredTheme());

  useEffect(() => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      /* ignore */
    }
    applyThemeMode(theme);

    if (theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyThemeMode("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme]);

  const cycleTheme = useCallback(() => {
    setTheme((prev) => THEME_CYCLE[(THEME_CYCLE.indexOf(prev) + 1) % THEME_CYCLE.length]);
  }, []);

  const tab = parseTab(params.get("tab"));
  const divisionId = params.get("division") || null;
  const districtId = params.get("district") || null;
  const q = params.get("q") || "";
  const page = Math.max(1, Number(params.get("page") || "1") || 1);

  const [divisions, setDivisions] = useState<GeoOption[]>([]);
  const [districts, setDistricts] = useState<GeoDistrict[]>([]);

  const [listings, setListings] = useState<ListingCard[]>([]);
  const [listingsTotal, setListingsTotal] = useState(0);
  const [listingsPages, setListingsPages] = useState(1);

  const [buyRequests, setBuyRequests] = useState<BuyRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const updateQuery = useCallback(
    (
      patch: Partial<{
        tab: PublicHubTab;
        division: string | null;
        district: string | null;
        q: string;
        page: number;
      }>,
    ) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (patch.tab !== undefined) next.set("tab", patch.tab);
          if (patch.division !== undefined) {
            if (patch.division) next.set("division", patch.division);
            else next.delete("division");
            next.delete("district");
          }
          if (patch.district !== undefined) {
            if (patch.district) next.set("district", patch.district);
            else next.delete("district");
          }
          if (patch.q !== undefined) {
            const trimmed = patch.q.trim();
            if (trimmed) next.set("q", trimmed);
            else next.delete("q");
          }
          if (patch.page !== undefined) {
            if (patch.page > 1) next.set("page", String(patch.page));
            else next.delete("page");
          }
          if (next.toString() === prev.toString()) {
            return prev;
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const handleSearch = useCallback(
    (nextQ: string) => {
      const normalized = nextQ.trim();
      if (normalized === q.trim()) return;
      updateQuery({ q: normalized, page: 1 });
    },
    [q, updateQuery],
  );

  useEffect(() => {
    const controller = new AbortController();
    void publicHubApi
      .listDivisions(controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setDivisions(rows);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void publicHubApi
      .listDistricts(divisionId, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setDistricts(rows);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [divisionId]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");

    const run = async () => {
      try {
        if (tab === "marketplace") {
          const res = await publicHubApi.listPublicListings(
            { divisionId, districtId, q, page, pageSize: 12 },
            controller.signal,
          );
          if (controller.signal.aborted) return;
          setListings(res.items);
          setListingsTotal(res.total);
          setListingsPages(res.pages);
        } else {
          const res = await publicHubApi.listPublicBuyRequests(
            { divisionId, districtId, q },
            controller.signal,
          );
          if (controller.signal.aborted) return;
          setBuyRequests(res.items);
        }
      } catch {
        if (!controller.signal.aborted) {
          setError(
            tRef.current("Could not load this list right now. Please try again."),
          );
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    void run();
    return () => controller.abort();
  }, [tab, divisionId, districtId, q, page, reloadTick]);

  const redirectToLogin = useCallback(
    (action: PublicActionIntent, itemId?: string) => {
      const returnPath = `${location.pathname}${location.search || `?tab=${tab}`}`;
      const payload: PublicReturnTo = {
        tab,
        itemId,
        action,
        returnPath,
        divisionId,
        districtId,
      };
      savePublicReturnTo(payload);
      navigate("/login", { state: { returnTo: payload } });
    },
    [districtId, divisionId, location.pathname, location.search, navigate, tab],
  );

  const geoLabel = useCallback(
    (row: { en: string; bn: string }) =>
      isBn ? row.bn || row.en : row.en || row.bn,
    [isBn],
  );

  const hasFilters = Boolean(divisionId || districtId || q.trim());

  const activeCountLabel = useMemo(() => {
    const count = tab === "marketplace" ? listingsTotal : buyRequests.length;
    return `${count.toLocaleString(isBn ? "bn-BD" : "en-BD")} ${
      tab === "marketplace" ? t("active listings") : t("open demands")
    }`;
  }, [buyRequests.length, isBn, listingsTotal, t, tab]);

  const themeLabel =
    theme === "dark" ? t("Dark") : theme === "light" ? t("Light") : t("System");

  return (
    <div className="min-h-dvh bg-background text-foreground animate-page-in">
      {/* Top Bar: warm paper + hairline border */}
      <header className="sticky top-0 z-30 border-b bg-card/95 pt-safe backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2.5 sm:px-6 sm:py-3 lg:px-8">
          <Link
            to="/?tab=marketplace"
            className="flex shrink-0 items-center gap-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-soft">
              <Sprout className="size-5" aria-hidden />
            </span>
            <div className="leading-tight">
              <span className="block font-display text-lg font-bold tracking-tight text-foreground sm:text-xl">
                {t("Biponi")}
              </span>
              <span className="hidden text-[11px] font-medium text-muted-foreground sm:block">
                {isBn ? "সরাসরি কৃষি বাজার" : "Direct Farm Ledger"}
              </span>
            </div>
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={cycleTheme}
              aria-label={`${t("Theme")}: ${themeLabel}`}
              title={`${t("Theme")}: ${themeLabel}`}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-input bg-background px-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted sm:px-3 sm:text-sm"
            >
              {theme === "dark" ? (
                <Moon className="size-4 text-primary" aria-hidden />
              ) : theme === "light" ? (
                <Sun className="size-4 text-clay" aria-hidden />
              ) : (
                <Monitor className="size-4 text-muted-foreground" aria-hidden />
              )}
              <span className="hidden md:inline">{themeLabel}</span>
            </button>

            <LanguageSelect />

            <Button
              type="button"
              onClick={() => redirectToLogin("view_listing")}
              className="min-h-10 rounded-xl px-3 text-xs font-bold sm:px-4 sm:text-sm"
            >
              <span className="sm:hidden">{t("Sign In")}</span>
              <span className="hidden sm:inline">{t("Sign In / Register")}</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Editorial Harvest Hero */}
      <section className="border-b bg-secondary/45">
        <div className="mx-auto max-w-7xl px-4 pb-12 pt-7 sm:px-6 sm:pb-14 sm:pt-10 lg:px-8 lg:pb-16 lg:pt-12">
          <div className="max-w-3xl space-y-4">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-card px-3 py-1 text-xs font-semibold text-primary shadow-soft">
              <BadgeCheck className="size-3.5" aria-hidden />
              {t("Direct farm trade across Bangladesh")}
            </div>

            <div className="space-y-1.5">
              <h1 className="font-display text-4xl font-bold leading-[1.08] tracking-tight text-foreground sm:text-5xl lg:text-6xl">
                {t("Biponi")}
              </h1>
              <p className="font-display text-xl font-semibold text-primary sm:text-2xl lg:text-3xl">
                {t("Fair farm prices, zero middlemen")}
              </p>
            </div>

            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base lg:text-lg">
              {t(
                "Browse fresh harvests from verified farmers or check bulk buyer demands before signing in.",
              )}
            </p>

            <div className="flex flex-wrap gap-2 pt-1 text-xs font-medium text-secondary-foreground">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5">
                <ShieldCheck className="size-3.5 text-primary" aria-hidden />
                {isBn ? "যাচাইকৃত কৃষক" : "Verified Growers"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5">
                <Handshake className="size-3.5 text-clay" aria-hidden />
                {isBn ? "সরাসরি দরদাম" : "Direct Negotiation"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5">
                <Truck className="size-3.5 text-primary" aria-hidden />
                {isBn ? "সারা বাংলাদেশে" : "Nationwide Dispatch"}
              </span>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-2">
              <Button
                type="button"
                size="lg"
                onClick={() => redirectToLogin("post_buy_request")}
                className="min-h-11 gap-2 rounded-xl bg-clay px-5 font-bold text-clay-foreground hover:bg-clay/90"
              >
                <PlusCircle className="size-4" aria-hidden />
                {t("Post Buy Request")}
              </Button>
              <Button
                type="button"
                size="lg"
                variant="outline"
                onClick={() => redirectToLogin("view_listing")}
                className="min-h-11 gap-2 rounded-xl bg-card px-5 font-semibold"
              >
                {t("Sign In / Register")}
                <ArrowRight className="size-4" aria-hidden />
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl space-y-6 px-3 pb-14 sm:px-6 lg:px-8">
        {/* Overlapping Search, Location & Category Strip */}
        <div className="relative z-10 -mt-7 rounded-2xl border bg-card p-3 shadow-raised sm:p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="min-w-0 flex-1">
              <SearchForm
                key={q}
                value={q}
                category={null}
                listCrops={farmerApi.listCrops}
                onSearch={handleSearch}
              />
            </div>

            <div className="grid grid-cols-2 gap-2 lg:flex lg:shrink-0 lg:items-center">
              <select
                aria-label={t("Division")}
                value={divisionId ?? ""}
                onChange={(e) =>
                  updateQuery({
                    division: e.target.value || null,
                    district: null,
                    page: 1,
                  })
                }
                className="h-11 min-w-0 rounded-xl border border-input bg-background px-3 text-sm font-medium focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/30"
              >
                <option value="">{t("All divisions")}</option>
                {divisions.map((d) => (
                  <option key={String(d.id)} value={String(d.id)}>
                    {geoLabel(d)}
                  </option>
                ))}
              </select>

              <select
                aria-label={t("District")}
                value={districtId ?? ""}
                onChange={(e) =>
                  updateQuery({ district: e.target.value || null, page: 1 })
                }
                className="h-11 min-w-0 rounded-xl border border-input bg-background px-3 text-sm font-medium focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/30"
              >
                <option value="">{t("All districts")}</option>
                {districts.map((d) => (
                  <option key={String(d.id)} value={String(d.id)}>
                    {geoLabel(d)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="h-scroller no-scrollbar mt-3 gap-2 pt-1">
            {QUICK_CATEGORIES.map((cat) => {
              const isSelected =
                cat.query === ""
                  ? q.trim() === ""
                  : q.trim().toLowerCase() === cat.query.toLowerCase();
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => handleSearch(cat.query)}
                  className={cn(
                    "inline-flex items-center rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors sm:text-sm",
                    isSelected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-foreground hover:bg-secondary/60",
                  )}
                >
                  {isBn ? cat.bn : cat.en}
                </button>
              );
            })}
          </div>
        </div>

        {/* Section Tabs + Active Count */}
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div
            role="tablist"
            aria-label={t("Public trade sections")}
            className="grid w-full grid-cols-2 rounded-xl border bg-card p-1 shadow-soft sm:inline-flex sm:w-fit"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "marketplace"}
              onClick={() => updateQuery({ tab: "marketplace", page: 1 })}
              className={cn(
                "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-bold transition-colors",
                tab === "marketplace"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <ShoppingBasket className="size-4 shrink-0" aria-hidden />
              {t("Marketplace")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "buy-requests"}
              onClick={() => updateQuery({ tab: "buy-requests", page: 1 })}
              className={cn(
                "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-bold transition-colors",
                tab === "buy-requests"
                  ? "bg-clay text-clay-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Layers className="size-4 shrink-0" aria-hidden />
              {t("Buy Requests")}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground sm:justify-end">
            <p className="font-semibold text-foreground tabular">
              {activeCountLabel}
            </p>
            {hasFilters && (
              <button
                type="button"
                onClick={() =>
                  updateQuery({ division: null, district: null, q: "", page: 1 })
                }
                className="font-bold text-primary underline-offset-4 hover:underline"
              >
                {t("Clear filters")}
              </button>
            )}
          </div>
        </div>

        {/* Listings / Buy Requests */}
        {error ? (
          <div className="space-y-3 rounded-2xl border border-destructive/30 bg-destructive/10 p-8 text-center">
            <p className="text-sm font-semibold text-destructive">{error}</p>
            <Button
              type="button"
              variant="outline"
              onClick={() => setReloadTick((n) => n + 1)}
            >
              {t("Try again")}
            </Button>
          </div>
        ) : loading ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="skeleton h-[26rem] rounded-2xl border border-border"
              />
            ))}
          </div>
        ) : tab === "marketplace" ? (
          listings.length === 0 ? (
            <EmptyGuestState
              title={t("No active crop listings match right now.")}
              subtitle={t("Sign in to post or bid on crops across Bangladesh.")}
              onSignIn={() => redirectToLogin("view_listing")}
              signInLabel={t("Sign in to post or bid")}
            />
          ) : (
            <>
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
                {listings.map((item) => {
                  const photoUrl = resolveListingPhoto(item);
                  const cropEn = item.crop.name_en || "";
                  const cropBn = item.crop.name_bn || "";
                  const cropTitle = isBn ? cropBn || cropEn : cropEn || cropBn;
                  const unitText =
                    item.selling_unit === "piece" ? t("piece") : t("kg");
                  const districtName = isBn
                    ? item.location?.district?.name_bn ||
                      item.location?.district?.name_en
                    : item.location?.district?.name_en ||
                      item.location?.district?.name_bn;
                  const upazilaName = isBn
                    ? item.location?.upazila?.name_bn ||
                      item.location?.upazila?.name_en
                    : item.location?.upazila?.name_en ||
                      item.location?.upazila?.name_bn;
                  const placeLine = [upazilaName, districtName]
                    .filter(Boolean)
                    .join(", ");
                  const rating =
                    item.farmer.avg_rating !== null &&
                    item.farmer.avg_rating !== undefined
                      ? Number(item.farmer.avg_rating)
                      : null;

                  return (
                    <article
                      key={item.listing_id}
                      className="group flex flex-col overflow-hidden rounded-2xl border bg-card shadow-soft transition-shadow duration-200 hover:shadow-raised animate-rise-in"
                    >
                      <Link
                        to={`/listings/${encodeURIComponent(item.listing_id)}`}
                        className="relative block h-52 w-full overflow-hidden bg-muted"
                      >
                        {photoUrl ? (
                          <img
                            src={photoUrl}
                            alt={cropTitle}
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-secondary/40 text-muted-foreground">
                            <Package className="size-10 opacity-50" aria-hidden />
                          </div>
                        )}

                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/65 to-transparent" />

                        {item.farmer.is_verified && (
                          <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-[11px] font-bold text-primary-foreground shadow-soft">
                            <BadgeCheck className="size-3.5" aria-hidden />
                            {t("Verified")}
                          </span>
                        )}

                        {rating !== null && Number.isFinite(rating) && (
                          <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-card/90 px-2.5 py-1 text-xs font-bold text-foreground shadow-soft tabular">
                            <Star
                              className="size-3.5 fill-clay text-clay"
                              aria-hidden
                            />
                            {rating.toFixed(1)}
                          </span>
                        )}

                        {placeLine && (
                          <p className="absolute bottom-2.5 left-3 right-3 flex items-center gap-1 truncate text-xs font-medium text-white">
                            <MapPin className="size-3.5 shrink-0" aria-hidden />
                            <span className="truncate">{placeLine}</span>
                          </p>
                        )}
                      </Link>

                      <div className="flex flex-1 flex-col justify-between gap-4 p-4 sm:p-5">
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <h2 className="truncate font-display text-xl font-bold leading-tight text-foreground">
                                {cropTitle}
                              </h2>
                              <p className="flex items-center gap-1.5 truncate text-xs font-medium text-muted-foreground sm:text-sm">
                                <Sprout
                                  className="size-3.5 shrink-0 text-primary"
                                  aria-hidden
                                />
                                <span className="truncate">
                                  {item.farmer.full_name || t("Farmer")}
                                </span>
                              </p>
                            </div>

                            <div className="shrink-0 rounded-xl bg-secondary px-3 py-1.5 text-right tabular">
                              <p className="text-xl font-extrabold leading-none text-secondary-foreground">
                                ৳
                                {Number(item.asking_price_per_kg).toLocaleString(
                                  isBn ? "bn-BD" : "en-BD",
                                )}
                              </p>
                              <p className="mt-0.5 text-[11px] font-medium text-muted-foreground">
                                /{unitText}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center justify-between rounded-xl border bg-muted/60 px-3 py-2 text-xs font-bold text-foreground tabular sm:text-sm">
                            <span className="inline-flex items-center gap-1.5">
                              <CheckCircle2
                                className="size-4 text-success"
                                aria-hidden
                              />
                              {Number(item.available_qty_kg).toLocaleString(
                                isBn ? "bn-BD" : "en-BD",
                              )}{" "}
                              {unitText} {t("available")}
                            </span>
                          </div>
                        </div>

                        <div className="space-y-2 border-t pt-3">
                          <Link
                            to={`/listings/${encodeURIComponent(item.listing_id)}`}
                            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-primary px-3 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90"
                          >
                            {t("View & buy")}
                            <ArrowRight className="size-4" aria-hidden />
                          </Link>

                          <div className="grid grid-cols-3 gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                redirectToLogin("negotiate", String(item.listing_id))
                              }
                              className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border bg-background px-2 text-xs font-bold text-foreground transition-colors hover:bg-muted"
                            >
                              <MessageSquarePlus
                                className="size-3.5 shrink-0 text-primary"
                                aria-hidden
                              />
                              <span className="truncate">{t("Negotiate")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                redirectToLogin("sample", String(item.listing_id))
                              }
                              className="inline-flex min-h-9 items-center justify-center rounded-xl border bg-background px-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                            >
                              <span className="truncate">{t("Sample")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                redirectToLogin("group_buy", String(item.listing_id))
                              }
                              className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border bg-background px-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                            >
                              <Users
                                className="size-3.5 shrink-0 text-primary"
                                aria-hidden
                              />
                              <span className="truncate">{t("Group Buy")}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {listingsPages > 1 && (
                <div className="flex items-center justify-center gap-3 pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={page <= 1}
                    onClick={() => updateQuery({ page: page - 1 })}
                  >
                    {t("Previous")}
                  </Button>
                  <span className="text-sm font-semibold tabular">
                    {page} / {listingsPages}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={page >= listingsPages}
                    onClick={() => updateQuery({ page: page + 1 })}
                  >
                    {t("Next")}
                  </Button>
                </div>
              )}
            </>
          )
        ) : buyRequests.length === 0 ? (
          <EmptyGuestState
            title={t("No open buyer requests match right now.")}
            subtitle={t("Sign in to post or bid on bulk demands.")}
            onSignIn={() => redirectToLogin("post_buy_request")}
            signInLabel={t("Sign in to post or bid")}
          />
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {buyRequests.map((req) => {
              const cropTitle = isBn
                ? req.crop_name_bn || req.crop_name_en || ""
                : req.crop_name_en || req.crop_name_bn || "";
              const areaText = isBn
                ? req.catchment_label_bn ||
                  req.catchment_label_en ||
                  req.delivery_union_bn
                : req.catchment_label_en ||
                  req.catchment_label_bn ||
                  req.delivery_union_en;
              const unitText =
                req.selling_unit === "piece"
                  ? t("piece")
                  : req.selling_unit === "maund"
                    ? t("maund")
                    : t("kg");
              const deadline = formatLongDate(
                req.bids_close_at || req.needed_by,
                language,
              );

              return (
                <article
                  key={req.request_id}
                  className="flex flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-clay/30 bg-card p-5 shadow-soft transition-shadow duration-200 hover:shadow-raised animate-rise-in"
                >
                  <div className="space-y-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-clay">
                          <Layers className="size-3.5" aria-hidden />
                          {isBn ? "পাইকারি চাহিদা" : "Bulk Buy Request"}
                        </span>
                        <h2 className="truncate font-display text-xl font-bold text-foreground">
                          {cropTitle}
                        </h2>
                        <p className="truncate text-xs font-medium text-muted-foreground">
                          {req.buyer_company ||
                            req.buyer_name ||
                            t("Wholesale buyer")}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-accent px-3 py-1 text-[11px] font-bold uppercase text-accent-foreground">
                        {t(req.status)}
                      </span>
                    </div>

                    <div className="rounded-xl border bg-accent/55 px-3.5 py-2.5 tabular">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {t("Target")}
                      </p>
                      <p className="text-lg font-extrabold text-foreground">
                        {req.quantity_kg} {unitText}
                      </p>
                    </div>

                    <div className="space-y-2 text-xs text-muted-foreground sm:text-sm">
                      {areaText && (
                        <p className="flex items-center gap-2">
                          <MapPin
                            className="size-4 shrink-0 text-clay"
                            aria-hidden
                          />
                          <span className="truncate">{areaText}</span>
                        </p>
                      )}

                      {deadline && (
                        <p className="flex items-center gap-2">
                          <CalendarClock
                            className="size-4 shrink-0 text-clay"
                            aria-hidden
                          />
                          <span className="truncate font-medium text-foreground/90">
                            {t("Closes")}: {deadline}
                          </span>
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="border-t pt-3.5">
                    <Button
                      type="button"
                      onClick={() => redirectToLogin("submit_bid", req.request_id)}
                      className="min-h-11 w-full rounded-xl bg-clay text-sm font-bold text-clay-foreground hover:bg-clay/90"
                    >
                      {t("Submit Bid")}
                      <ArrowRight className="ml-1.5 size-4" aria-hidden />
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* How Biponi Works */}
        <section className="mt-10 rounded-2xl border bg-card p-5 shadow-soft sm:p-8">
          <div className="mb-5 text-center">
            <h2 className="font-display text-xl font-bold text-foreground sm:text-2xl">
              {isBn ? "বিপনী কীভাবে কাজ করে" : "How Biponi Works"}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {isBn
                ? "কৃষক ও ক্রেতার মধ্যে সরাসরি, নিরাপদ ও ন্যায্য লেনদেন"
                : "Simple, transparent farm-to-buyer trading in three steps"}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border bg-background p-4 text-center">
              <div className="mx-auto mb-2.5 flex size-10 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
                <ShoppingBasket className="size-5" aria-hidden />
              </div>
              <h3 className="font-bold text-foreground">
                {isBn ? "১. ফসল বা চাহিদা খুঁজুন" : "1. Browse Crops or Demands"}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {isBn
                  ? "এলাকা ও বিভাগ অনুযায়ী সরাসরি তাজা ফসল বা পাইকারি অর্ডার দেখুন।"
                  : "Filter verified harvests and open wholesale requests by division and district."}
              </p>
            </div>
            <div className="rounded-xl border bg-background p-4 text-center">
              <div className="mx-auto mb-2.5 flex size-10 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                <Handshake className="size-5" aria-hidden />
              </div>
              <h3 className="font-bold text-foreground">
                {isBn ? "২. দরদাম বা বিড করুন" : "2. Negotiate or Bid"}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {isBn
                  ? "নমুনা অর্ডার করুন, সরাসরি দরদাম করুন অথবা গ্রুপ বাই-এ যুক্ত হোন।"
                  : "Request samples, negotiate prices directly, join group buys, or submit bids."}
              </p>
            </div>
            <div className="rounded-xl border bg-background p-4 text-center">
              <div className="mx-auto mb-2.5 flex size-10 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
                <Truck className="size-5" aria-hidden />
              </div>
              <h3 className="font-bold text-foreground">
                {isBn ? "৩. সরাসরি লেনদেন" : "3. Direct Farm Trade"}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {isBn
                  ? "মধ্যস্বত্বভোগী ছাড়াই কৃষক ও ক্রেতা উভয়ই ন্যায্য মূল্য পান।"
                  : "Fair pricing for growers and fresher produce for buyers—zero middlemen."}
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

function EmptyGuestState({
  title,
  subtitle,
  onSignIn,
  signInLabel,
}: {
  title: string;
  subtitle: string;
  onSignIn: () => void;
  signInLabel: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed bg-card px-6 py-12 text-center shadow-soft">
      <div className="flex size-12 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
        <Sprout className="size-6" aria-hidden />
      </div>
      <p className="text-base font-bold text-foreground">{title}</p>
      <p className="max-w-md text-sm text-muted-foreground">{subtitle}</p>
      <Button
        type="button"
        onClick={onSignIn}
        className="mt-1 min-h-11 rounded-xl px-5 font-bold"
      >
        {signInLabel}
      </Button>
    </div>
  );
}