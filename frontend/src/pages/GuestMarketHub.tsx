import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  BadgeCheck,
  CalendarClock,
  CheckCircle2,
  Flame,
  Handshake,
  Layers,
  Leaf,
  MapPin,
  MessageSquarePlus,
  Monitor,
  Moon,
  Package,
  PlusCircle,
  ShieldCheck,
  ShoppingBasket,
  Sparkles,
  Sprout,
  Star,
  Sun,
  Truck,
  Users,
  Wheat,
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
} from "../types/publicHub";
import type { ListingCard } from "../lib/marketplace-types";
import type { BuyRequestItem } from "../types/buyRequests";
import { cn } from "../lib/utils";

type ThemeMode = "system" | "light" | "dark";

const THEME_STORAGE_KEY = "biponi:theme";
const THEME_CYCLE: ThemeMode[] = ["system", "light", "dark"];

const QUICK_CATEGORIES = [
  { key: "rice", en: "Rice & Grains", bn: "চাল ও শস্য", query: "Rice", icon: Wheat },
  { key: "veg", en: "Vegetables", bn: "শাকসবজি", query: "Potato", icon: Leaf },
  { key: "onion", en: "Onion & Garlic", bn: "পেঁয়াজ ও রসুন", query: "Onion", icon: Sprout },
  { key: "spice", en: "Spices", bn: "মসলা", query: "Chili", icon: Flame },
  { key: "fruit", en: "Fresh Fruits", bn: "তাজা ফল", query: "Mango", icon: Sparkles },
  { key: "all", en: "All Crops", bn: "সব ফসল", query: "", icon: ShoppingBasket },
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
  const [districts, setDistricts] = useState<GeoOption[]>([]);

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
    <div className="min-h-dvh bg-background text-foreground">
      {/* Slim Announcement Strip */}
      <div className="bg-emerald-900 px-3 py-1.5 text-center text-[11px] font-medium text-emerald-50 sm:text-xs">
        <span className="inline-flex items-center gap-1.5">
          <Sprout className="size-3.5 text-emerald-300" aria-hidden />
          {t("Direct farm trade across Bangladesh")} —{" "}
          <span className="font-bold text-amber-300">
            {t("Zero middlemen • Fair prices")}
          </span>
        </span>
      </div>

      {/* Storefront Sticky Header */}
      <header className="sticky top-0 z-30 border-b bg-background/95 pt-safe backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2.5 sm:px-6 sm:py-3 lg:px-8">
          <Link
            to="/?tab=marketplace"
            className="flex shrink-0 items-center gap-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex size-10 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-800 text-white shadow-sm">
              <Sprout className="size-5" aria-hidden />
            </span>
            <div className="leading-tight">
              <span className="block font-display text-lg font-extrabold tracking-tight sm:text-xl">
                {t("Biponi")}
              </span>
              <span className="hidden text-[10px] font-semibold uppercase tracking-wider text-muted-foreground sm:block">
                {isBn ? "কৃষি মার্কেটপ্লেস" : "Agri Marketplace"}
              </span>
            </div>
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={cycleTheme}
              aria-label={`${t("Theme")}: ${themeLabel}`}
              title={`${t("Theme")}: ${themeLabel}`}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-input bg-card px-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted sm:px-3 sm:text-sm"
            >
              {theme === "dark" ? (
                <Moon className="size-4 text-primary" aria-hidden />
              ) : theme === "light" ? (
                <Sun className="size-4 text-amber-500" aria-hidden />
              ) : (
                <Monitor className="size-4 text-muted-foreground" aria-hidden />
              )}
              <span className="hidden md:inline">{themeLabel}</span>
            </button>

            <LanguageSelect />

            <Button
              type="button"
              onClick={() => redirectToLogin("view_listing")}
              className="min-h-10 rounded-xl bg-emerald-700 px-3 text-xs font-bold text-white shadow-xs hover:bg-emerald-800 sm:px-4 sm:text-sm"
            >
              <span className="sm:hidden">{t("Sign In")}</span>
              <span className="hidden sm:inline">{t("Sign In / Register")}</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Lush Agricultural Storefront Hero */}
      <section className="relative overflow-hidden bg-gradient-to-br from-emerald-950 via-emerald-900 to-teal-900 text-white">
        {/* Subtle decorative glow */}
        <div
          aria-hidden
          className="pointer-events-none absolute -right-24 -top-24 size-96 rounded-full bg-emerald-400/15 blur-3xl"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-24 left-1/4 size-80 rounded-full bg-amber-300/10 blur-3xl"
        />

        <div className="relative mx-auto grid max-w-7xl gap-6 px-4 pb-12 pt-7 sm:px-6 sm:pb-14 sm:pt-10 lg:grid-cols-12 lg:items-center lg:gap-8 lg:px-8 lg:pb-16 lg:pt-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-400/15 px-3 py-1 text-xs font-semibold text-emerald-100 backdrop-blur-sm">
              <BadgeCheck className="size-3.5 text-amber-300" aria-hidden />
              {t("Direct farm trade across Bangladesh")}
            </div>

            <h1 className="font-display text-3xl font-extrabold leading-[1.1] tracking-tight sm:text-4xl lg:text-5xl">
              {t("Fair farm prices, zero middlemen")}
            </h1>

            <p className="max-w-xl text-sm leading-relaxed text-emerald-100/90 sm:text-base lg:text-lg">
              {t(
                "Browse fresh harvests from verified farmers or check bulk buyer demands before signing in.",
              )}
            </p>

            {/* Trust pills */}
            <div className="flex flex-wrap gap-2 pt-1 text-xs font-medium text-emerald-50">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 backdrop-blur-xs">
                <ShieldCheck className="size-3.5 text-amber-300" aria-hidden />
                {isBn ? "যাচাইকৃত কৃষক" : "Verified Farmers"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 backdrop-blur-xs">
                <Handshake className="size-3.5 text-amber-300" aria-hidden />
                {isBn ? "সরাসরি দরদাম" : "Direct Negotiation"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 backdrop-blur-xs">
                <Truck className="size-3.5 text-amber-300" aria-hidden />
                {isBn ? "সারা বাংলাদেশে" : "Nationwide Trade"}
              </span>
            </div>
          </div>

          {/* Right Quick-Action Storefront Card */}
          <div className="lg:col-span-5">
            <div className="rounded-3xl border border-white/15 bg-white/10 p-5 shadow-xl backdrop-blur-md">
              <div className="flex items-center justify-between border-b border-white/15 pb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-200">
                  {isBn ? "আজকের বাজার" : "Live Market Pulse"}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[11px] font-bold text-amber-200">
                  <span className="size-1.5 animate-pulse rounded-full bg-amber-300" />
                  {activeCountLabel}
                </span>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => updateQuery({ tab: "marketplace", page: 1 })}
                  className={cn(
                    "flex flex-col items-start gap-1 rounded-2xl border p-3.5 text-left transition-all",
                    tab === "marketplace"
                      ? "border-amber-300/60 bg-white text-emerald-950 shadow-sm"
                      : "border-white/15 bg-white/5 text-white hover:bg-white/15",
                  )}
                >
                  <ShoppingBasket className="size-5 text-emerald-600" aria-hidden />
                  <span className="text-sm font-bold">{t("Marketplace")}</span>
                  <span
                    className={cn(
                      "text-[11px]",
                      tab === "marketplace"
                        ? "text-emerald-800/80"
                        : "text-emerald-100/75",
                    )}
                  >
                    {isBn ? "তাজা ফসল কিনুন" : "Shop fresh harvests"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => updateQuery({ tab: "buy-requests", page: 1 })}
                  className={cn(
                    "flex flex-col items-start gap-1 rounded-2xl border p-3.5 text-left transition-all",
                    tab === "buy-requests"
                      ? "border-amber-300/60 bg-white text-emerald-950 shadow-sm"
                      : "border-white/15 bg-white/5 text-white hover:bg-white/15",
                  )}
                >
                  <Layers className="size-5 text-amber-500" aria-hidden />
                  <span className="text-sm font-bold">{t("Buy Requests")}</span>
                  <span
                    className={cn(
                      "text-[11px]",
                      tab === "buy-requests"
                        ? "text-emerald-800/80"
                        : "text-emerald-100/75",
                    )}
                  >
                    {isBn ? "পাইকারি চাহিদা দেখুন" : "Bid on bulk orders"}
                  </span>
                </button>
              </div>

              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <Button
                  type="button"
                  size="lg"
                  onClick={() => redirectToLogin("post_buy_request")}
                  className="min-h-11 flex-1 gap-2 rounded-xl bg-amber-400 font-bold text-emerald-950 hover:bg-amber-300"
                >
                  <PlusCircle className="size-4" aria-hidden />
                  {t("Post Buy Request")}
                </Button>
                <Button
                  type="button"
                  size="lg"
                  variant="outline"
                  onClick={() => redirectToLogin("view_listing")}
                  className="min-h-11 gap-2 rounded-xl border-white/30 bg-transparent font-semibold text-white hover:bg-white/15 hover:text-white"
                >
                  {t("Sign In")}
                  <ArrowRight className="size-4" aria-hidden />
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Shopping Area */}
      <main className="mx-auto max-w-7xl space-y-6 px-3 pb-12 sm:px-6 lg:px-8">
        {/* Overlapping Search & Location Bar */}
        <div className="-mt-7 relative z-10 rounded-3xl border bg-card p-3 shadow-lg shadow-emerald-950/5 sm:p-4">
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

          {/* Quick Category Pills */}
          <div className="mt-3 flex items-center gap-2 overflow-x-auto pb-1 pt-1">
            {QUICK_CATEGORIES.map((cat) => {
              const Icon = cat.icon;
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
                    "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors sm:text-sm",
                    isSelected
                      ? "border-emerald-700 bg-emerald-700 text-white"
                      : "border-border bg-background text-foreground hover:border-emerald-500/50 hover:bg-emerald-50 dark:hover:bg-emerald-950/40",
                  )}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden />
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
            className="grid w-full grid-cols-2 rounded-2xl border bg-card p-1 shadow-2xs sm:inline-flex sm:w-fit"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "marketplace"}
              onClick={() => updateQuery({ tab: "marketplace", page: 1 })}
              className={cn(
                "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition-all",
                tab === "marketplace"
                  ? "bg-emerald-700 text-white shadow-xs"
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
                "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition-all",
                tab === "buy-requests"
                  ? "bg-amber-500 text-emerald-950 shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Layers className="size-4 shrink-0" aria-hidden />
              {t("Buy Requests")}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground sm:justify-end">
            <p className="font-semibold text-foreground">{activeCountLabel}</p>
            {hasFilters && (
              <button
                type="button"
                onClick={() =>
                  updateQuery({ division: null, district: null, q: "", page: 1 })
                }
                className="font-bold text-emerald-700 underline-offset-4 hover:underline dark:text-emerald-400"
              >
                {t("Clear filters")}
              </button>
            )}
          </div>
        </div>

        {/* Listings / Buy Requests Grid */}
        {error ? (
          <div className="space-y-3 rounded-3xl border border-destructive/30 bg-destructive/10 p-8 text-center">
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
                className="h-[26rem] animate-pulse rounded-3xl border bg-card/70"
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
                      className="group flex flex-col overflow-hidden rounded-3xl border bg-card shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-500/40 hover:shadow-lg"
                    >
                      {/* Product Photo Banner */}
                      <Link
                        to={`/listings/${encodeURIComponent(item.listing_id)}`}
                        className="relative block h-52 w-full overflow-hidden bg-muted"
                      >
                        {photoUrl ? (
                          <img
                            src={photoUrl}
                            alt={cropTitle}
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                          />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-emerald-50 to-emerald-100/60 text-emerald-700/50 dark:from-emerald-950/50 dark:to-background">
                            <Package className="size-10" aria-hidden />
                          </div>
                        )}

                        {/* Gradient scrim for legible badges */}
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/60 to-transparent" />

                        {/* Floating Verified / Rating badges */}
                        <div className="absolute left-3 top-3 flex items-center gap-1.5">
                          {item.farmer.is_verified && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-700/95 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm backdrop-blur-xs">
                              <BadgeCheck className="size-3.5" aria-hidden />
                              {t("Verified")}
                            </span>
                          )}
                        </div>

                        {rating !== null && Number.isFinite(rating) && (
                          <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-black/65 px-2.5 py-1 text-xs font-bold text-white backdrop-blur-xs">
                            <Star
                              className="size-3.5 fill-amber-400 text-amber-400"
                              aria-hidden
                            />
                            {rating.toFixed(1)}
                          </span>
                        )}

                        {placeLine && (
                          <p className="absolute bottom-2.5 left-3 right-3 flex items-center gap-1 truncate text-xs font-medium text-white drop-shadow-xs">
                            <MapPin className="size-3.5 shrink-0 text-emerald-300" aria-hidden />
                            <span className="truncate">{placeLine}</span>
                          </p>
                        )}
                      </Link>

                      {/* Card Body */}
                      <div className="flex flex-1 flex-col justify-between gap-4 p-4 sm:p-5">
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <h2 className="truncate font-display text-xl font-extrabold leading-tight text-foreground">
                                {cropTitle}
                              </h2>
                              <p className="flex items-center gap-1.5 truncate text-xs font-medium text-muted-foreground sm:text-sm">
                                <Sprout
                                  className="size-3.5 shrink-0 text-emerald-600"
                                  aria-hidden
                                />
                                <span className="truncate">
                                  {item.farmer.full_name || t("Farmer")}
                                </span>
                              </p>
                            </div>

                            <div className="shrink-0 rounded-2xl bg-emerald-50 px-3 py-1.5 text-right dark:bg-emerald-950/60">
                              <p className="text-xl font-extrabold leading-none text-emerald-700 dark:text-emerald-400">
                                ৳
                                {Number(item.asking_price_per_kg).toLocaleString(
                                  isBn ? "bn-BD" : "en-BD",
                                )}
                              </p>
                              <p className="mt-0.5 text-[11px] font-semibold text-emerald-800/70 dark:text-emerald-300/70">
                                /{unitText}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center justify-between rounded-xl border border-emerald-500/20 bg-emerald-500/8 px-3 py-2 text-xs font-bold text-foreground sm:text-sm">
                            <span className="inline-flex items-center gap-1.5">
                              <CheckCircle2
                                className="size-4 text-emerald-600"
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
                            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3 text-sm font-bold text-white shadow-xs transition-colors hover:bg-emerald-800"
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
                              className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border bg-background px-2 text-xs font-bold text-foreground transition-colors hover:border-emerald-500/50 hover:bg-muted"
                            >
                              <MessageSquarePlus
                                className="size-3.5 shrink-0 text-emerald-600"
                                aria-hidden
                              />
                              <span className="truncate">{t("Negotiate")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                redirectToLogin("sample", String(item.listing_id))
                              }
                              className="inline-flex min-h-9 items-center justify-center rounded-xl border bg-background px-2 text-xs font-semibold text-foreground transition-colors hover:border-emerald-500/50 hover:bg-muted"
                            >
                              <span className="truncate">{t("Sample")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                redirectToLogin("group_buy", String(item.listing_id))
                              }
                              className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border bg-background px-2 text-xs font-semibold text-foreground transition-colors hover:border-emerald-500/50 hover:bg-muted"
                            >
                              <Users
                                className="size-3.5 shrink-0 text-emerald-600"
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
                  <span className="text-sm font-semibold">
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
                  className="flex flex-col justify-between gap-4 overflow-hidden rounded-3xl border border-amber-500/25 bg-card p-5 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-500/60 hover:shadow-lg"
                >
                  <div className="space-y-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                          <Layers className="size-3.5" aria-hidden />
                          {isBn ? "পাইকারি চাহিদা" : "Bulk Buy Request"}
                        </span>
                        <h2 className="truncate font-display text-xl font-extrabold text-foreground">
                          {cropTitle}
                        </h2>
                        <p className="truncate text-xs font-medium text-muted-foreground">
                          {req.buyer_company ||
                            req.buyer_name ||
                            t("Wholesale buyer")}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-amber-500/15 px-3 py-1 text-[11px] font-extrabold uppercase text-amber-700 dark:text-amber-300">
                        {t(req.status)}
                      </span>
                    </div>

                    <div className="rounded-2xl border border-amber-500/20 bg-amber-50/70 px-3.5 py-2.5 dark:bg-amber-950/30">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800/70 dark:text-amber-300/80">
                        {t("Target")}
                      </p>
                      <p className="text-lg font-extrabold text-emerald-950 dark:text-amber-100">
                        {req.quantity_kg} {unitText}
                      </p>
                    </div>

                    <div className="space-y-2 text-xs text-muted-foreground sm:text-sm">
                      {areaText && (
                        <p className="flex items-center gap-2">
                          <MapPin
                            className="size-4 shrink-0 text-amber-600"
                            aria-hidden
                          />
                          <span className="truncate">{areaText}</span>
                        </p>
                      )}

                      {deadline && (
                        <p className="flex items-center gap-2">
                          <CalendarClock
                            className="size-4 shrink-0 text-amber-600"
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
                      className="min-h-11 w-full rounded-xl bg-amber-500 text-sm font-bold text-emerald-950 shadow-xs hover:bg-amber-400"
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

        {/* Storefront "How It Works" Trust Strip */}
        <section className="mt-10 rounded-3xl border bg-muted/40 p-5 sm:p-8">
          <div className="mb-5 text-center">
            <h2 className="font-display text-xl font-extrabold text-foreground sm:text-2xl">
              {isBn ? "বিপনী কীভাবে কাজ করে" : "How Biponi Works"}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {isBn
                ? "কৃষক ও ক্রেতার মধ্যে সরাসরি, নিরাপদ ও ন্যায্য লেনদেন"
                : "Simple, transparent farm-to-buyer trading in three steps"}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border bg-card p-4 text-center shadow-2xs">
              <div className="mx-auto mb-2.5 flex size-10 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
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
            <div className="rounded-2xl border bg-card p-4 text-center shadow-2xs">
              <div className="mx-auto mb-2.5 flex size-10 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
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
            <div className="rounded-2xl border bg-card p-4 text-center shadow-2xs">
              <div className="mx-auto mb-2.5 flex size-10 items-center justify-center rounded-2xl bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300">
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
    <div className="flex flex-col items-center justify-center gap-3 rounded-3xl border border-dashed bg-card/60 px-6 py-12 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-700">
        <Sprout className="size-6" aria-hidden />
      </div>
      <p className="text-base font-bold text-foreground">{title}</p>
      <p className="max-w-md text-sm text-muted-foreground">{subtitle}</p>
      <Button
        type="button"
        onClick={onSignIn}
        className="mt-1 min-h-11 rounded-xl bg-emerald-700 px-5 font-bold text-white hover:bg-emerald-800"
      >
        {signInLabel}
      </Button>
    </div>
  );
}