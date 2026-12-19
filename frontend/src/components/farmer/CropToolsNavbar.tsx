import { Link, useLocation } from "react-router-dom";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";

export const CROP_TOOLS_ITEMS = [
  {
    to: "/crops",
    label: "What I Produce",
  },
  {
    to: "/crop-reco",
    label: "Best Crops to Grow",
  },
  {
    to: "/price-advisor",
    label: "Future Market Prices",
  },
  {
    to: "/crop-map",
    label: "Market Map",
  },
] as const;

export function isCropToolsRoute(pathname: string): boolean {
  return CROP_TOOLS_ITEMS.some(
    (item) => pathname === item.to || pathname.startsWith(`${item.to}/`),
  );
}

export function CropToolsNavbar({ className }: { className?: string }) {
  const { t } = useLanguage();
  const { pathname } = useLocation();

  return (
    <nav
      aria-label={t("Crop tools navigation")}
      className={cn(
        "no-scrollbar flex items-center gap-1.5 overflow-x-auto",
        className,
      )}
    >
      {CROP_TOOLS_ITEMS.map((item) => {
        const active =
          pathname === item.to || pathname.startsWith(`${item.to}/`);

        return (
          <Link
            key={item.to}
            to={item.to}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl border px-3.5 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
              active
                ? "border-primary bg-primary text-primary-foreground shadow-xs"
                : "border-border bg-card text-foreground hover:border-primary/50 hover:bg-muted/60",
            )}
          >
            <span>{t(item.label)}</span>
          </Link>
        );
      })}
    </nav>
  );
}