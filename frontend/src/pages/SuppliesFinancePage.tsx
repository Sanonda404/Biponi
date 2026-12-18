// /supplies-finance — partner services for farmers: loans, savings, microfinance and insurance,
// and seeds, fertilisers and other inputs. BRAC is the first partner; more verified partners are
// one entry each in lib/external-services.ts. Every card opens the partner's official page in a
// new tab: Biponi is not integrated with these services and shares nothing about the farmer.
import { Info } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { ServiceLinkCard } from "../components/external/ExternalServicesCard";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { SECTION_TITLES, sectionLinks, type ServiceSection } from "../lib/external-services";

const SECTIONS: readonly ServiceSection[] = ["finance", "supplies"];

export function SuppliesFinancePage() {
  const { t } = useLanguage();
  return (
    <TradePageFrame
      title="Supplies & Finance"
      description="Loans, savings, insurance and farm supplies from Biponi's partners."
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
        const links = sectionLinks(section, "farmer");
        if (links.length === 0) return null;
        const heading = SECTION_TITLES[section];
        return (
          <section key={section} aria-labelledby={`services-${section}`} className="space-y-3">
            <div>
              <h2 id={`services-${section}`} className="font-display text-xl font-semibold">
                {t(heading.title)}
              </h2>
              <p className="text-sm text-muted-foreground">{t(heading.body)}</p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {links.map((link) => (
                <li key={link.service.id}>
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
