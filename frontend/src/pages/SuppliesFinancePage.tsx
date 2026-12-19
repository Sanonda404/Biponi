// /supplies-finance — partner services for farmers: loans, savings, microfinance and insurance,
// and seeds, fertilisers and other inputs. BRAC is the first partner; more verified partners are
// one entry each in lib/external-services.ts. Every card opens the partner's official page in a
// new tab: Biponi is not integrated with these services and shares nothing about the farmer.
import { useEffect } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { Info } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { useMarket } from "../components/guard/market-context";
import { ServiceLinkCard } from "../components/external/ExternalServicesCard";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { SECTION_TITLES, sectionLinks, type ServiceSection } from "../lib/external-services";
import { cn } from "../lib/utils";

const SECTIONS: readonly ServiceSection[] = ["finance", "supplies"];

/** The sidebar's Finance & Supplies entries (?service=...) and the partner services they show. */
const FOCUS: Record<string, readonly string[]> = {
  loans: ["brac-microfinance", "brac-agri-loan"],
  savings: ["brac-savings"],
  seeds: ["brac-seeds"],
};

export function SuppliesFinancePage() {
  const { t } = useLanguage();
  const { account } = useMarket();
  // Farmers reach it from Wallet, buyers from Savings & Finance; nobody else has partner links.
  const audience = account.role === "buyer" ? "buyer" : account.role === "farmer" ? "farmer" : null;
  const [params] = useSearchParams();
  const focus = FOCUS[params.get("service") ?? ""] ?? [];
  const first = focus[0];
  useEffect(() => {
    if (first) document.getElementById(`service-${first}`)?.scrollIntoView({ block: "center" });
  }, [first]);
  if (!audience) return <Navigate to="/" replace />;
  return (
    <TradePageFrame
      title={audience === "buyer" ? "Financial Services" : "Finance & Agricultural Supplies"}
      description={
        audience === "buyer"
          ? "Savings, microfinance and other financial services from Biponi's partners."
          : "Loans, savings, insurance and farm supplies from Biponi's partners."
      }
    >
      <div
        role="note"
        className="flex items-start gap-3 rounded-xl border border-info/30 bg-info/5 p-4 text-sm text-foreground"
      >
        <Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
        <p>
          {t(
            "These are links to our partner's own website, not Biponi services. Applications, prices and terms are decided by the partner. Biponi does not send them any of your information.",
          )}
        </p>
      </div>
      {SECTIONS.map((section) => {
        const links = sectionLinks(section, audience);
        if (links.length === 0) return null;
        const heading = SECTION_TITLES[section];
        // With one section (buyers: financial services only) the page title already names it.
        const single = SECTIONS.filter((s) => sectionLinks(s, audience).length > 0).length === 1;
        return (
          <section key={section} aria-labelledby={`services-${section}`} className="space-y-3">
            <div className={cn(single && "sr-only")}>
              <h2 id={`services-${section}`} className="font-display text-xl font-semibold">
                {t(heading.title)}
              </h2>
              <p className="text-sm text-muted-foreground">{t(heading.body)}</p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {links.map((link) => (
                <li
                  key={link.service.id}
                  id={`service-${link.service.id}`}
                  className={cn("rounded-xl", focus.includes(link.service.id) && "ring-2 ring-primary ring-offset-2 ring-offset-background")}
                >
                  <ServiceLinkCard link={link} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <p className="text-xs text-muted-foreground">{t("Partner: BRAC (brac.net). Links checked on 18 December 2026.")}</p>
    </TradePageFrame>
  );
}
