// Partner services (BRAC) on the farmer and buyer dashboards. Each opens the partner's own site
// in a new tab; a service without a configured address is shown as "coming soon" (no link).
import { ExternalLink, HandCoins, PiggyBank, ShieldCheck, Sprout, type LucideIcon } from "lucide-react";
import { useLanguage } from "../language-context";
import { serviceLinks, type ServiceAudience, type ServiceEnv, type ServiceIcon } from "../../lib/external-services";
import { cn } from "../../lib/utils";

const ICONS: Record<ServiceIcon, LucideIcon> = {
  loan: HandCoins,
  savings: PiggyBank,
  seeds: Sprout,
  insurance: ShieldCheck,
};

export function ExternalServicesCard({
  audience,
  env,
  className,
}: {
  audience: ServiceAudience;
  /** Tests only: the build settings to read instead of the real ones. */
  env?: ServiceEnv;
  className?: string;
}) {
  const { t } = useLanguage();
  const links = serviceLinks(audience, env);
  if (links.length === 0) return null;

  return (
    <section aria-labelledby={`partner-services-${audience}`} className={cn("space-y-3 rounded-2xl border bg-card p-5 shadow-xs", className)}>
      <div>
        <h2 id={`partner-services-${audience}`} className="text-lg font-bold text-foreground">
          {t(audience === "farmer" ? "Farm finance and supplies" : "Business services")}
        </h2>
        <p className="text-xs text-muted-foreground">
          {t("Services from our partner BRAC. They open on the partner's own website.")}
        </p>
      </div>
      <ul className={cn("grid gap-3", links.length > 1 && "sm:grid-cols-2 lg:grid-cols-3")}>
        {links.map(({ service, url }) => {
          const Icon = ICONS[service.icon];
          const body = (
            <>
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
                <Icon className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1 font-semibold">
                  {t(service.title)}
                  {url && <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
                </span>
                <span className="block text-xs text-muted-foreground">{service.provider}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {url ? t(service.description) : t("Coming soon: this link is not set up yet.")}
                </span>
              </span>
            </>
          );
          const base = "flex h-full items-start gap-3 rounded-xl border p-3.5 text-left";
          return (
            <li key={service.id}>
              {url ? (
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  className={cn(
                    base,
                    "bg-background transition-[border-color,box-shadow] duration-150 hover:border-primary/40 hover:shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  )}
                >
                  {body}
                  <span className="sr-only"> {t("(opens in a new tab)")}</span>
                </a>
              ) : (
                <div aria-disabled="true" className={cn(base, "border-dashed bg-muted/30 opacity-80")}>
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
