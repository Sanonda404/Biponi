// Partner services (BRAC): a compact block on the farmer and buyer dashboards, and the cards of
// the Supplies & Finance page. Each opens the partner's own official page in a new tab; nothing
// about the person is sent (no query string, no referrer). These are links, not integrations.
import { Link } from "react-router-dom";
import { ArrowRight, Building2, ExternalLink, HandCoins, PiggyBank, ShieldCheck, Sprout, type LucideIcon } from "lucide-react";
import { useLanguage } from "../language-context";
import { serviceLinks, type ServiceAudience, type ServiceEnv, type ServiceIcon, type ServiceLink } from "../../lib/external-services";
import { cn } from "../../lib/utils";

const ICONS: Record<ServiceIcon, LucideIcon> = {
  microfinance: Building2,
  loan: HandCoins,
  savings: PiggyBank,
  seeds: Sprout,
  insurance: ShieldCheck,
};

/** One partner service: opens the official page in a new tab. */
export function ServiceLinkCard({ link, className }: { link: ServiceLink; className?: string }) {
  const { t } = useLanguage();
  const { service, url } = link;
  const Icon = ICONS[service.icon];
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      className={cn(
        "group flex h-full items-start gap-3 rounded-xl border bg-background p-3.5 text-left transition-[border-color,box-shadow] duration-150 hover:border-primary/40 hover:shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 font-semibold text-foreground">
          {t(service.title)}
          <ExternalLink className="size-3.5 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden />
        </span>
        <span className="block text-xs text-muted-foreground">
          {service.provider} · {t(service.pageKind)}
        </span>
        <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{t(service.description)}</span>
      </span>
      <span className="sr-only"> {t("(opens BRAC's website in a new tab)")}</span>
    </a>
  );
}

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
  // The dashboard shows the first three; the farmer's Supplies & Finance page has them all.
  const shown = audience === "farmer" ? links.slice(0, 3) : links;

  return (
    <section aria-labelledby={`partner-services-${audience}`} className={cn("space-y-3 rounded-2xl border bg-card p-5 shadow-xs", className)}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id={`partner-services-${audience}`} className="text-lg font-bold text-foreground">
            {t(audience === "farmer" ? "Supplies & Finance" : "Business services")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t("Information from our partner BRAC, on BRAC's own website. Biponi does not share your details.")}
          </p>
        </div>
        {audience === "farmer" && (
          <Link to="/supplies-finance" className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">
            {t("All partner services")}
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        )}
      </div>
      <ul className={cn("grid gap-3", shown.length > 1 && "sm:grid-cols-2 lg:grid-cols-3")}>
        {shown.map((link) => (
          <li key={link.service.id}>
            <ServiceLinkCard link={link} />
          </li>
        ))}
      </ul>
    </section>
  );
}
